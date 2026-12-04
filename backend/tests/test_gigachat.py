import asyncio
import json
import time
from uuid import UUID

import httpx
import pytest

from app.ai.gigachat import (
    CHAT_URL,
    OAUTH_URL,
    GigaChatClient,
    GigaChatConfig,
    GigaChatError,
    GigaChatUnavailable,
)

SCHEMA = {"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]}


def completion():
    return httpx.Response(200, json={
        "choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": '{"ok": true}'}}],
    })


def oauth_token(token="fake-token", epoch_multiplier=1000):
    return httpx.Response(200, json={
        "access_token": token,
        "expires_at": int((time.time() + 1800) * epoch_multiplier),
    })


@pytest.mark.parametrize("epoch_multiplier", [1, 1000])
def test_oauth_contract_and_token_reuse(epoch_multiplier):
    seen_urls = []

    def handler(request):
        seen_urls.append(str(request.url))
        if str(request.url) == OAUTH_URL:
            assert request.headers["Authorization"] == "Basic test-key"
            assert UUID(request.headers["RqUID"]).version == 4
            assert request.content == b"scope=GIGACHAT_API_PERS"
            return oauth_token(epoch_multiplier=epoch_multiplier)
        assert request.headers["Authorization"] == "Bearer fake-token"
        payload = json.loads(request.content)
        assert payload["messages"] == [{"role": "system", "content": "system"}, {"role": "user", "content": "{}"}]
        assert payload["response_format"] == {"type": "json_schema", "schema": SCHEMA, "strict": True}
        return completion()

    async def run():
        config = GigaChatConfig(credentials="test-key")
        async with GigaChatClient(config, transport=httpx.MockTransport(handler)) as client:
            responses = await asyncio.gather(*[client.complete("system", "{}", SCHEMA) for _ in range(2)])
        assert responses == ['{"ok": true}', '{"ok": true}']

    asyncio.run(run())
    assert seen_urls == [OAUTH_URL, CHAT_URL, CHAT_URL]


def test_expired_cached_token_refreshes_on_unauthorized():
    oauth_calls = 0

    def handler(request):
        nonlocal oauth_calls
        if str(request.url) == OAUTH_URL:
            oauth_calls += 1
            return oauth_token(str(oauth_calls))
        if request.headers["Authorization"] == "Bearer 1":
            return httpx.Response(401)
        return completion()

    async def run():
        config = GigaChatConfig(credentials="test-key")
        async with GigaChatClient(config, transport=httpx.MockTransport(handler)) as client:
            assert await client.complete("system", "{}", SCHEMA) == '{"ok": true}'

    asyncio.run(run())
    assert oauth_calls == 2


@pytest.mark.parametrize("failure", [503, "timeout"])
def test_retries_are_bounded(failure):
    attempts = 0

    async def handler(request):
        nonlocal attempts
        attempts += 1
        if failure == "timeout":
            await asyncio.sleep(10)
        return httpx.Response(failure)

    async def run():
        config = GigaChatConfig(credentials="test-key", timeout_seconds=0.01, retries=1)
        async with GigaChatClient(config, transport=httpx.MockTransport(handler)) as client:
            with pytest.raises(GigaChatUnavailable):
                await client.complete("system", "{}", SCHEMA)

    asyncio.run(run())
    assert attempts == 2


def test_malformed_provider_data_only_reports_error_code():
    def handler(request):
        if str(request.url) == OAUTH_URL:
            return oauth_token()
        return httpx.Response(200, json={"data": "private text"})

    async def run():
        config = GigaChatConfig(credentials="test-key")
        async with GigaChatClient(config, transport=httpx.MockTransport(handler)) as client:
            with pytest.raises(GigaChatError, match="^invalid_chat_response$"):
                await client.complete("system", "{}", SCHEMA)

    asyncio.run(run())


def test_does_not_retry_before_provider_retry_after():
    attempts = 0

    def handler(request):
        nonlocal attempts
        attempts += 1
        return httpx.Response(429, headers={"Retry-After": "120"})

    async def run():
        config = GigaChatConfig(credentials="test-key", timeout_seconds=30, retries=1)
        async with GigaChatClient(config, transport=httpx.MockTransport(handler)) as client:
            with pytest.raises(GigaChatUnavailable, match="^http_429$"):
                await client.complete("system", "{}", SCHEMA)

    asyncio.run(run())
    assert attempts == 1


def test_env_has_priority_over_dotenv(monkeypatch, tmp_path):
    dotenv = tmp_path / ".env"
    dotenv.write_text("GIGACHAT_CREDENTIALS=file-key\nGIGACHAT_CA_BUNDLE=ca.pem\n")
    monkeypatch.setenv("GIGACHAT_CREDENTIALS", "env-key")
    monkeypatch.delenv("GIGACHAT_CA_BUNDLE", raising=False)
    config = GigaChatConfig.from_env(dotenv)
    assert config.credentials.get_secret_value() == "env-key"
    assert config.ca_bundle == tmp_path / "ca.pem"
    assert "env-key" not in repr(config)
