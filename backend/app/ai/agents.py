import json
from typing import Any, Protocol, TypeVar

from pydantic import BaseModel, ValidationError

from .prompts import CLAIM_SYSTEM_PROMPT, OFFER_SYSTEM_PROMPT
from .schemas import ClaimDraft, ClaimInput, OfferDraft, OfferInput, OfferResult
from .validation import InvalidAgentOutput, validate_offer


class ChatModel(Protocol):
    async def complete(self, system: str, context: str, schema: dict[str, Any]) -> str: ...


Draft = TypeVar("Draft", bound=BaseModel)


def parse_draft(raw: str, schema: type[Draft]) -> Draft:
    try:
        return schema.model_validate_json(raw)
    except ValidationError:
        raise InvalidAgentOutput("invalid_model_json") from None


class OfferAgent:
    def __init__(self, model: ChatModel):
        self._model = model

    async def run(self, data: OfferInput) -> OfferResult:
        context = data.model_dump_json(exclude={
            "product": {"value_rub"},
            "policy": {"premium_rub", "limit_rub"},
        })
        raw = await self._model.complete(
            OFFER_SYSTEM_PROMPT, context, OfferDraft.model_json_schema(),
        )
        draft = parse_draft(raw, OfferDraft)
        validate_offer(draft)
        try:
            return OfferResult(
                sentences=(
                    f"Страховка стоит {data.policy.premium_rub} ₽.",
                    f"{draft.coverage_sentence[:-1]}, лимит — {data.policy.limit_rub} ₽.",
                    draft.exclusions_sentence,
                ),
                policy_version=data.policy.version,
                premium_rub=data.policy.premium_rub,
            )
        except ValidationError:
            raise InvalidAgentOutput("invalid_offer_result") from None


class ClaimAgent:
    def __init__(self, model: ChatModel):
        self._model = model

    async def analyze(self, data: ClaimInput) -> str:
        context = data.model_dump(mode="json", exclude={"verified_damage_rub", "terms"})
        context["policy"]["clauses"] = [
            clause for clause in context["policy"]["clauses"] if clause["kind"] != "condition"
        ]
        return await self._model.complete(
            CLAIM_SYSTEM_PROMPT,
            json.dumps(context, ensure_ascii=False),
            ClaimDraft.model_json_schema(),
        )
