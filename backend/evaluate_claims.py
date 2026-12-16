"""Evaluate synthetic cases against the existing claim endpoint."""
import argparse
import json
from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import TypeAdapter, model_validator

from app.ai.api import DemoClaimRequest
from app.ai.demo_policy import policy_for
from app.ai.schemas import Contract, Decision, Label, Product, Rubles
from app.main import app
from app.simulations import Event


class Expected(Contract):
    decision: Decision | None
    event: Event | None
    clauses: list[Label]
    payout_rub: Rubles | None


class Case(Contract):
    id: Label
    policy_version: Label
    request: DemoClaimRequest
    expected: Expected

    @model_validator(mode="after")
    def supported(self):
        x = self.expected
        policy = policy_for(Product(name=self.request.name, value_rub=self.request.value_rub))
        clauses = {c.id: c for c in policy.clauses}
        if self.policy_version != policy.version:
            raise ValueError("Unsupported policy version")
        if x.decision and (not x.event or not x.clauses):
            raise ValueError("Labelled decision requires an event and clauses")
        if any(key not in clauses or x.event not in clauses[key].events for key in x.clauses):
            raise ValueError("Unrecognised or inapplicable clause")
        if (x.decision == "approved") != (x.payout_rub is not None):
            raise ValueError("Only approvals need an expected payout")
        return self


def load_cases(path: Path, holdout: bool):
    cases = TypeAdapter(list[Case]).validate_json(path.read_bytes())
    if not cases or len({c.id for c in cases}) != len(cases):
        raise ValueError("Provide a nonempty dataset with unique IDs")
    if holdout and (len(cases) != 40 or len({c.request.model_dump_json() for c in cases}) != 40):
        raise ValueError("Holdout must contain exactly 40 distinct requests")
    return [c.model_dump(mode="json") for c in cases]


def evaluate(cases, client):
    results = []
    for case in cases:
        request = case["request"]
        policy = policy_for(Product(name=request["name"], value_rub=request["value_rub"]))
        expected = case["expected"]
        if case["policy_version"] != policy.version:
            raise ValueError(f"{case['id']}: unsupported policy version")
        try:
            response = client.post("/api/ai/claims", json=request)
            actual = response.json()
            error = response.status_code != 200
        except Exception as exc:
            actual, error = {"error": type(exc).__name__}, True
        decision = actual.get("decision")
        citations = actual.get("citations", [])
        clauses = {clause.id: clause for clause in policy.clauses}
        authentic = bool(citations) and all(
            item["clause_id"] in clauses and clauses[item["clause_id"]].text == item["quote"]
            for item in citations
        )
        applicable = authentic and {item["clause_id"] for item in citations} == set(expected["clauses"])
        results.append({
            "id": case["id"], "expected": expected, "actual": actual, "technical_error": error,
            "verdict_correct": not error and decision == expected["decision"],
            "event_correct": not error and actual.get("facts", {}).get("event") == expected["event"],
            "citations_authentic": not error and (authentic if expected["clauses"] else not citations),
            "citations_applicable": not error and (applicable if expected["clauses"] else not citations),
            "payout_correct": not error and actual.get("payout_rub") == expected["payout_rub"],
            "denial_without_authentic_quote": not error and decision == "denied" and not authentic,
        })
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--holdout", action="store_true", help="Require exactly 40 cases")
    args = parser.parse_args()
    try:
        cases = load_cases(args.dataset, args.holdout)
    except ValueError as exc:
        parser.error(str(exc))
    if args.dataset.resolve() == args.out.resolve():
        parser.error("Report must not overwrite the input")
    with TestClient(app) as client:
        results = evaluate(cases, client)
    metrics = {
        key: sum(row[key] for row in results)
        for key in ("verdict_correct", "event_correct", "citations_authentic", "citations_applicable",
                    "payout_correct", "technical_error", "denial_without_authentic_quote")
    }
    args.out.write_text(json.dumps({"total": len(results), "holdout": args.holdout,
                                    "metrics": metrics, "cases": results},
                                   ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
