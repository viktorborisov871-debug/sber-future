"""Reviewed synthetic terms for the extension."""

from .schemas import Clause, Program

NAME = "Учебная защита техники"
VERSION = "checkout-demo-v5"
DEDUCTIBLE = 500
RULES = [
    ("1", "coverage", "drop", "Случайное падение устройства входит в покрытие."),
    ("2", "coverage", "water", "Случайное попадание жидкости в устройство входит в покрытие."),
    ("3", "exclusion", "defect", "Производственный дефект исключён из покрытия."),
    ("4", "exclusion", "intent", "Намеренное повреждение устройства не покрывается."),
    ("5", "exclusion", "outside_term", "События вне срока действия договора не покрываются."),
    ("6", "activation", None, "Защита начинается через 14 дней или сразу после демоосмотра и действует 365 дней."),
    ("7", "franchise", None, f"Безусловная франшиза составляет {DEDUCTIBLE} ₽ за каждый ремонт."),
    ("8", "total_loss", None, "Возможность восстановления определяет сервис после диагностики."),
    ("9", "remedy", None, "Если восстановление возможно, предусмотрен ремонт."),
    ("10", "limit", None, "Общий лимит равен цене устройства. Каждое возмещение уменьшает остаток по полису."),
    ("11", "coverage", "voltage", "Повреждение от перепада напряжения входит в покрытие при выборе этого риска."),
]
PROGRAM = Program(
    name=NAME, version=VERSION, reviewed=True, product_type="accidental",
    clauses=tuple(Clause(program=NAME, version=VERSION, document_id="DEMO-A", clause_id=key,
                         kind=kind, event=event, quote=quote) for key, kind, event, quote in RULES),
)
