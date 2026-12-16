import asyncio
import ssl
import time
from dataclasses import dataclass, field
from os import environ
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

import httpx
from dotenv import dotenv_values
from pydantic import BaseModel, Field, SecretStr, ValidationError

OAUTH_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
CHAT_URL = "https://api.giga.chat/v1/chat/completions"
RETRYABLE_STATUSES = {408, 429, 500, 502, 503, 504}
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class GigaChatError(RuntimeError):
    pass


class GigaChatUnavailable(GigaChatError):
    pass


class GigaChatConfig(BaseModel):
    credentials: SecretStr
    scope: Literal["GIGACHAT_API_PERS", "GIGACHAT_API_B2B", "GIGACHAT_API_CORP"] = "GIGACHAT_API_PERS"
    model: str = Field(default="GigaChat-2-Max", min_length=1)
    ca_bundle: Path | None = None
    timeout_seconds: float = Field(default=30, gt=0, le=60)
    retries: int = Field(default=1, ge=0, le=3)

    @classmethod
    def from_env(cls, env_file: Path = ENV_FILE) -> "GigaChatConfig | None":
        local = dotenv_values(env_file)
        settings = {}
        for name in cls.model_fields:
            key = f"GIGACHAT_{name.upper()}"
            value = environ.get(key, local.get(key))
            if value and value.strip():
                settings[name] = value.strip()
        if "credentials" not in settings:
            return None
        if "ca_bundle" in settings:
            settings["ca_bundle"] = env_file.parent / settings["ca_bundle"]
        try:
            return cls.model_validate(settings)
        except ValidationError:
            raise GigaChatError("invalid_config") from None


class OAuthResponse(BaseModel):
    access_token: str = Field(min_length=1, repr=False)
    expires_at: int = Field(gt=0, strict=True)


class CompletionMessage(BaseModel):
    role: Literal["assistant"]
    content: str = Field(min_length=1, max_length=40_000, repr=False)


class CompletionChoice(BaseModel):
    finish_reason: Literal["stop"]
    message: CompletionMessage


class CompletionResponse(BaseModel):
    choices: list[CompletionChoice] = Field(min_length=1, max_length=1)


@dataclass(frozen=True)
class AccessToken:
    value: str = field(repr=False)
    expires_at: float


class GigaChatClient:
    def __init__(self, config: GigaChatConfig, *, transport: httpx.AsyncBaseTransport | None = None):
        self._config = config
        context = ssl.create_default_context()
        if config.ca_bundle is not None:
            context.load_verify_locations(cafile=config.ca_bundle)
        self._http = httpx.AsyncClient(
            verify=context, timeout=config.timeout_seconds, transport=transport,
        )
        self._token: AccessToken | None = None
        self._token_lock = asyncio.Lock()
        self._chat_slots = asyncio.Semaphore(1 if config.scope == "GIGACHAT_API_PERS" else 10)

    async def __aenter__(self) -> "GigaChatClient":
        return self

    async def __aexit__(self, *_: Any) -> None:
        await self._http.aclose()

    async def _post(self, url: str, **kwargs: Any) -> httpx.Response:
        for attempt in range(self._config.retries + 1):
            delay = 0.25 * 2**attempt
            try:
                async with asyncio.timeout(self._config.timeout_seconds):
                    response = await self._http.post(url, **kwargs)
                if response.status_code not in RETRYABLE_STATUSES:
                    return response
                reason = f"http_{response.status_code}"
                if response.status_code == 429:
                    retry_after = response.headers.get("Retry-After", "")
                    if retry_after.isascii() and retry_after.isdigit():
                        if len(retry_after) > 6 or int(retry_after) > self._config.timeout_seconds:
                            raise GigaChatUnavailable(reason)
                        delay = max(delay, int(retry_after))
                    else:
                        delay = max(delay, 2)
            except (TimeoutError, httpx.TimeoutException):
                reason = "request_timeout"
            except httpx.TransportError as error:
                reason = "connection_error"
                cause: BaseException | None = error
                while cause is not None:
                    if isinstance(cause, ssl.SSLCertVerificationError):
                        raise GigaChatUnavailable("tls_certificate_error") from None
                    cause = cause.__cause__
            if attempt == self._config.retries:
                raise GigaChatUnavailable(reason)
            await asyncio.sleep(delay)
        raise AssertionError("Retry loop must return or raise")

    async def _get_token(self, rejected: AccessToken | None = None) -> AccessToken:
        async with self._token_lock:
            if self._token is not None and self._token is not rejected:
                if self._token.expires_at > time.time() + 30:
                    return self._token
            response = await self._post(
                OAUTH_URL,
                headers={
                    "Accept": "application/json",
                    "Authorization": f"Basic {self._config.credentials.get_secret_value()}",
                    "RqUID": str(uuid4()),
                },
                data={"scope": self._config.scope},
            )
            if not response.is_success:
                raise GigaChatError(f"oauth_{response.status_code}")
            try:
                token = OAuthResponse.model_validate_json(response.content)
            except ValidationError:
                raise GigaChatError("invalid_oauth_response") from None
            # The authorization reference also shows Unix seconds, unlike the quickstart.
            expires_at = token.expires_at / 1000 if token.expires_at >= 10**12 else token.expires_at
            if expires_at <= time.time():
                raise GigaChatError("expired_oauth_token")
            self._token = AccessToken(token.access_token, expires_at)
            return self._token

    async def complete(
        self, system: str, context: str, schema: dict[str, Any], *, max_tokens: int | None = None,
        temperature: float = 0.1,
    ) -> str:
        payload = {
            "model": self._config.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": context},
            ],
            "stream": False,
            "temperature": temperature,
            "response_format": {"type": "json_schema", "schema": schema, "strict": True},
        }
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        async with self._chat_slots:
            return await self._complete(payload)

    async def _complete(self, payload: dict[str, Any]) -> str:
        token = await self._get_token()
        for attempt in range(2):
            response = await self._post(
                CHAT_URL,
                headers={"Authorization": f"Bearer {token.value}", "Accept": "application/json"},
                json=payload,
            )
            if response.status_code == 401 and attempt == 0:
                token = await self._get_token(rejected=token)
                continue
            if not response.is_success:
                raise GigaChatError(f"chat_{response.status_code}")
            try:
                completion = CompletionResponse.model_validate_json(response.content)
            except ValidationError:
                raise GigaChatError("invalid_chat_response") from None
            return completion.choices[0].message.content
        raise AssertionError("Authorization retry must return or raise")
