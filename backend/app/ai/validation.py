from typing import TypeVar

from pydantic import BaseModel, ValidationError


class InvalidAgentOutput(ValueError):
    pass


Draft = TypeVar("Draft", bound=BaseModel)


def parse_draft(raw: str, schema: type[Draft]) -> Draft:
    try:
        return schema.model_validate_json(raw)
    except ValidationError:
        raise InvalidAgentOutput("invalid_model_json") from None
