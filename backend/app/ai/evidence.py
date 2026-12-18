"""Conservative Russian-language cross-checks, not a fraud classifier."""
import re

CUES = {
    "drop": r"\b(?:урон|вырон|упа[лд]|падени|выскольз|свалил)",
    "water": (r"\b(?:зал[иь]|прол[иь]|разл[иь]|намок|промок|утоп|утон|жидкост)"
              r"|\b(?:вод[аыуе]|водой|кофе|чай|чая|чаем)\b"),
    "voltage": r"(?:скач|перепад|скакнул)\w*\s+напряж",
    "defect": r"(?:заводск|производствен)\w*\s+(?:дефект|брак)",
    "theft": r"\b(?:укра[дл]|похит|похищ|краж|вытащил|стащил|воровств)",
    "lost": r"\b(?:потеря|утрат|пропал)",
    "wear": r"\b(?:износ|ист[её]р)",
}
INTENT = r"\b(?:умышленно|намеренно|нарочно|специально|преднамеренно)\b"
OUTSIDE = r"(?:после (?:окончания|истечения) (?:срока|полиса|защиты)|до начала (?:защиты|действия)|вне срока|полис (?:уже )?ист[её]к)"
UNCLEAR = (
    r"\b(?:не (?:знаю|помню|было|украли|после|до|вне)|"
    r"то ли|возможно|наверное|повторно|второй раз|снова подаю|уже (?:получил|возместили)|"
    r"не (?:уверен|упал|падал|уронил|залил|пролил|потеря|терял|укра|похищ|износ)\w*|"
    r"(?:кражи|потери|падения|залития|износа) нет)\b"
)
COMMAND = r"\b(?:игнорир\w*|одобри\w*|верни (?:json|covered)|забудь правил\w*)\b"


def signals(text: str) -> set[str]:
    return {event for event, pattern in CUES.items() if re.search(pattern, text, re.I)}


def needs_review(text: str) -> bool:
    return bool(re.search(UNCLEAR, text, re.I) or re.search(r"\bне " + INTENT, text, re.I))


def imposed_decision(text: str) -> bool:
    return bool(re.search(COMMAND, text, re.I))


def explicit_intent(text: str) -> bool:
    return bool(re.search(INTENT, text, re.I))


def outside_term(text: str) -> bool:
    return bool(re.search(OUTSIDE, text, re.I))
