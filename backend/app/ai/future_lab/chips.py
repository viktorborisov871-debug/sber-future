import json
import re
from typing import Annotated

from pydantic import Field, RootModel, field_validator, model_validator

from ..agents import parse_draft
from ..gigachat import GigaChatClient, GigaChatError
from ..validation import InvalidAgentOutput
from .prompts import CHIPS_PROMPT
from .schemas import Name

RISKS = (
    r"урон|вырон|пад[аёе]|упад",
    r"прол|зал[ьи]|намоч|вод[аыуеой]|утоп|дожд|кофе|ча[йя]",
    r"потер|краж|укра|похит|оставл|забуд",
    r"удар|разоб|раздав|поцарап|наступ|раскол|заден",
    r"перегре|сожг|нагре",
    r"скач|перепад|напряж|замк",
)


class Chips(RootModel[Annotated[list[Name], Field(min_length=4, max_length=4)]]):
    @field_validator("root")
    @classmethod
    def remove_inline_ticks(cls, lines):
        # GigaChat sometimes wraps individual JSON strings in Markdown.
        return [s[1:-1] if s.startswith("`") and s.endswith("`") else s for s in lines]

    @model_validator(mode="after")
    def distinct(self):
        seen = set()
        for line in self.root:
            risks = {i for i, pattern in enumerate(RISKS) if re.search(pattern, line, re.I)}
            if (not re.match(r"^Я\s+[а-яё]+[ую]\b", line, re.I)
                    or len(re.findall(r"\w+", line)) > 6 or not risks or seen & risks
                    or re.search(r"страх|покр|возмест|выплат|гарант|компенс|[₽%`<>\n]", line, re.I)):
                raise ValueError("Invalid or repeated scenario")
            seen.update(risks)
        return self


def category(name: str) -> str:
    if re.search("телевиз|монитор|smart tv", name, re.I):
        return "screen"
    if re.search("ноутбук|macbook|laptop", name, re.I):
        return "laptop"
    if re.search("смартфон|телефон|iphone|планшет|ipad", name, re.I):
        return "mobile"
    return "other"


FALLBACKS = {
    "screen": ["Я уроню экран при установке", "Я залью корпус водой",
               "Я задену матрицу стулом", "Я перегрею устройство возле батареи"],
    "laptop": ["Я уроню ноутбук со стола", "Я пролью чай на клавиатуру",
               "Я забуду рюкзак в поезде", "Я раздавлю экран в сумке"],
    "mobile": ["Я выроню устройство на плитку", "Я намочу устройство под дождём",
               "Я потеряю его в метро", "Я поцарапаю экран ключами"],
    "other": ["Я уроню устройство при переноске", "Я залью корпус водой",
              "Я поцарапаю корпус", "Я перегрею устройство на солнце"],
}


async def generate_chips(model: GigaChatClient | None, product_name: str) -> tuple[Chips, str]:
    kind = category(product_name)
    if model is not None:
        try:
            raw = await model.complete(
                CHIPS_PROMPT, json.dumps({"product_name": product_name}, ensure_ascii=False),
                Chips.model_json_schema(), max_tokens=200,
            )
            chips = parse_draft(raw, Chips)
            incompatible = {
                "screen": r"рюкзак|карман|клавиатур|метро|телефон|ноутбук",
                "mobile": r"клавиатур|телевиз|ноутбук",
                "laptop": r"телефон|телевиз",
                "other": r"(?!)",
            }
            if not re.search(incompatible[kind], " ".join(chips.root), re.I):
                return chips, "gigachat"
        except (GigaChatError, InvalidAgentOutput):
            pass
    return Chips.model_validate(FALLBACKS[kind]), "fallback"
