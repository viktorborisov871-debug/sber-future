import re

from .schemas import ClaimDraft, ClaimInput, OfferDraft


class InvalidAgentOutput(ValueError):
    pass


def validate_offer(draft: OfferDraft) -> None:
    if re.search(r"₽|\bрубл\w*\b", draft.coverage_sentence, flags=re.IGNORECASE):
        raise InvalidAgentOutput("model_generated_offer_amount")


def validate_claim(draft: ClaimDraft, data: ClaimInput) -> None:
    event = draft.facts.event
    clauses_by_id = {clause.id: clause for clause in data.policy.clauses}
    if event is not None and not any(event in clause.events for clause in data.policy.clauses):
        raise InvalidAgentOutput("unknown_event")

    excerpts = draft.facts.details
    if draft.facts.event_excerpt is not None:
        excerpts = (*excerpts, draft.facts.event_excerpt)
    if any(not excerpt.strip() or excerpt not in data.description for excerpt in excerpts):
        raise InvalidAgentOutput("invalid_event_excerpt")

    cited_ids = set()
    cited_kinds = set()
    for citation in draft.citations:
        clause = clauses_by_id.get(citation.clause_id)
        if clause is None or citation.quote != clause.text or clause.id in cited_ids:
            raise InvalidAgentOutput("invalid_policy_quote")
        if clause.kind == "condition":
            raise InvalidAgentOutput("server_only_policy_clause")
        if event is not None and event not in clause.events:
            raise InvalidAgentOutput("irrelevant_policy_clause")
        cited_ids.add(clause.id)
        cited_kinds.add(clause.kind)

    if draft.decision == "denied" and "exclusion" not in cited_kinds:
        raise InvalidAgentOutput("missing_exclusion")
    if draft.decision == "approved":
        if "coverage" not in cited_kinds:
            raise InvalidAgentOutput("missing_coverage")
        if any(clause.kind == "exclusion" and event in clause.events for clause in data.policy.clauses):
            raise InvalidAgentOutput("approval_conflicts_with_exclusion")
