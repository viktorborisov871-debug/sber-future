import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


@pytest.mark.parametrize(
    ("event", "damage", "expected_payout"),
    [("drop", 18_000, 18_000), ("water", 55_000, 40_000), ("lost", 40_000, 0)],
)
def test_simulation(event, damage, expected_payout):
    response = client.post(
        "/api/simulations", json={"value": 40_000, "damage": damage, "event": event}
    )
    assert response.status_code == 200
    result = response.json()
    assert result["payout"] == expected_payout
    assert result["without_policy"] == damage
    assert result["with_policy"] == damage - expected_payout + 2_000
    assert result["rule"]


def test_rejects_invalid_input():
    response = client.post(
        "/api/simulations", json={"value": 40_000, "damage": -1, "event": "drop"}
    )
    assert response.status_code == 422


@pytest.mark.parametrize(
    ("limit", "payout", "decision"),
    [(10_000, 10_000, "covered"), (0, 0, "limit_exhausted")],
)
def test_remaining_limit(limit, payout, decision):
    response = client.post(
        "/api/simulations",
        json={"value": 40_000, "damage": 18_000, "event": "drop", "remaining_limit": limit},
    )
    assert response.status_code == 200
    result = response.json()
    assert result["payout"] == payout
    assert result["effective_limit"] == limit
    assert result["decision"] == decision
    assert result["with_policy"] == 18_000 - payout + 2_000
    assert result["rule"]


def test_rejects_limit_above_value():
    response = client.post(
        "/api/simulations",
        json={"value": 40_000, "damage": 18_000, "event": "drop", "remaining_limit": 40_001},
    )
    assert response.status_code == 422


@pytest.mark.parametrize(
    ("event_date", "deductible", "payout", "decision"),
    [
        ("2026-12-01", 4_000, 14_000, "covered"),
        ("2026-12-31", 18_000, 0, "within_deductible"),
        ("2027-01-01", 0, 0, "outside_term"),
    ],
)
def test_policy_term_and_deductible(event_date, deductible, payout, decision):
    response = client.post(
        "/api/simulations",
        json={
            "value": 40_000,
            "damage": 18_000,
            "event": "drop",
            "policy_start": "2026-12-01",
            "policy_end": "2026-12-31",
            "event_date": event_date,
            "deductible": deductible,
        },
    )
    assert response.status_code == 200
    assert response.json()["payout"] == payout
    assert response.json()["decision"] == decision
