import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app import extension_store, main
from app.ai.gigachat import GigaChatConfig
from app.extension_api import DEMO_PROGRAM
from app.extension_store import database


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("SBER_POLICY_DB", str(tmp_path / "policies.sqlite3"))
    monkeypatch.setattr(GigaChatConfig, "from_env", lambda: None)
    with TestClient(main.app) as client:
        yield client


def test_extension_routes_with_model_adapter(client):
    payload = {
        "store": "ozon", "product_name": "Ноутбук ASUS", "product_price": 85000,
        "user_situation": "Пролью кофе", "user_lifestyle": ["daily"],
        "category": None, "store_insurance_price": 9350,
        "selected_risks": ["damage", "liquid", "voltage"],
    }
    assert client.post("/api/future-lab/analyze", json=payload).status_code == 503
    model = AsyncMock()
    main.app.state.extension_model = model
    clause = DEMO_PROGRAM.clauses[1]
    model.complete.return_value = json.dumps({
        "event": "water", "excerpt": payload["user_situation"], "verdict": "covered",
        "need_level": "high", "clause_id": clause.clause_id,
        "document_id": clause.document_id, "quote": clause.quote,
    })
    result = client.post("/api/future-lab/analyze", json=payload)
    assert result.status_code == 200, result.text
    assert result.headers["x-source"] == "gigachat_demo_terms"
    assert result.json()["need_score"]["need_level"] == "high"
    assert result.json()["comparison"]["savings"] == 3400
    assert len(result.json()["pitfalls"]) == 4

    model.complete.return_value = json.dumps({
        "event": "drop", "excerpt": "Уроню монитор", "verdict": "covered",
        "need_level": "medium", "clause_id": "1", "document_id": "DEMO-A",
        "quote": DEMO_PROGRAM.clauses[0].quote,
    })
    stationary = client.post("/api/future-lab/analyze", json={
        "store": "dns", "product_name": "Монитор", "product_price": 18000,
        "user_situation": "Уроню монитор", "user_lifestyle": ["stationary"],
    })
    assert stationary.status_code == 200, stationary.text
    assert stationary.json()["need_score"]["need_level"] == "low"
    assert stationary.json()["comparison"]["store_price"] is None

    model.complete.return_value = json.dumps({"kind": "liquid", "excerpt": "пролил чай"})
    sos = client.post("/api/emergency/help", json={
        "product_name": "Ноутбук ASUS", "policy_number": "SBER-PRIVATE",
        "incident_description": "Только что пролил чай",
    })
    assert sos.status_code == 200, sos.text
    assert len(sos.json()["immediate_actions"]) == 3
    assert "SBER-PRIVATE" in sos.json()["ready_claim_text"]
    assert "SBER-PRIVATE" not in str(model.complete.await_args)


def get_pdf_text(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    with pymupdf.open(stream=response.content, filetype="pdf") as pdf:
        return pdf[0].get_text()


def test_issue_policy_waiting_and_immediate_with_server_time_and_idempotency(client):
    quote = client.post("/api/policy/calculate", json={
        "product_price": 85000, "selected_risks": ["damage", "liquid"],
    }).json()
    assert quote == {"base_price": 5950, "sber_price": 4675, "discount_amount": 1275}
    payload = dict(checkout_id=str(uuid4()), user_name="Иванов И. И.", product_name="Ноутбук ASUS",
                   product_price=85000, policy_price=4675, selected_risks=["damage", "liquid"], store="dns")
    assert client.post("/api/policy/issue", json={**payload, "policy_price": 1}).status_code == 409
    assert client.post("/api/policy/issue", json={**payload, "instant_activation": True}).status_code == 409
    response = client.post("/api/policy/issue", json=payload)
    today = datetime.now(extension_store.DEMO_TZ).date()
    assert response.headers["x-policy-starts"] == (today + timedelta(days=14)).isoformat()
    assert "Стандартная активация" in get_pdf_text(response)
    repeat = client.post("/api/policy/issue", json=payload)
    assert repeat.headers["x-policy-number"] == response.headers["x-policy-number"]
    assert client.post("/api/policy/issue", json={**payload, "product_name": "Другой ноутбук"}).status_code == 409

    payload["checkout_id"] = str(uuid4())
    inspection = client.post("/api/policy/inspection", json={"checkout_id": payload["checkout_id"]}).json()
    assert inspection["duration_seconds"] == 15
    payload.update(inspection_id=inspection["inspection_id"], instant_activation=True)
    assert client.post("/api/policy/issue", json=payload).status_code == 409
    with database(write=True) as connection:
        connection.execute("UPDATE extension_inspections SET started = started - 16")
    assert client.post("/api/policy/issue", json={**payload, "checkout_id": str(uuid4())}).status_code == 409
    instant = client.post("/api/policy/issue", json=payload)
    assert instant.headers["x-policy-starts"] == today.isoformat()
    text = get_pdf_text(instant)
    assert "Активировано СЕГОДНЯ" in text and "Ноутбук ASUS" in text
@pytest.mark.parametrize("changes", [
    {"user_lifestyle": ["daily", "daily"]},
    {"selected_risks": ["damage", "damage"]},
    {"product_price": 0},
    {"program": {}},
    {"rag_context": []},
    {"sber_price": 0},
    {"store_insurance_price": -1},
    {"user_situation": " "},
])
def test_invalid_analysis_rejected_before_provider(client, changes):
    payload = {"store": "dns", "product_name": "Монитор", "product_price": 18000,
               "user_situation": "Уронил монитор", **changes}
    assert client.post("/api/future-lab/analyze", json=payload).status_code == 422



def test_extension_routes_and_storage(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    assert set(client.get("/openapi.json").json()["paths"]) == {
        "/api/health", "/api/policy/calculate", "/api/policy/inspection", "/api/emergency/claims",
        "/api/policy/issue", "/api/future-lab/analyze", "/api/emergency/help", "/api/policy/search",
    }
    with database() as connection:
        tables = connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
        assert {row["name"] for row in tables} == {
            "extension_inspections", "extension_policies", "extension_claims"
        }


def test_existing_database_is_preserved(client):
    with database(write=True) as connection:
        connection.execute("CREATE TABLE unrelated (id INTEGER)")
        connection.execute("INSERT INTO unrelated VALUES (42)")
    extension_store.initialize()
    with database() as connection:
        assert connection.execute("SELECT id FROM unrelated").fetchone()[0] == 42


def test_policy_search(client):
    url = "/api/policy/search"
    query = {"store": "ozon", "product_name": "Планшет"}
    assert client.post(url, json=query).json()["total"] == 0
    today = datetime.now(extension_store.DEMO_TZ).date()
    with database(write=True) as db:
        for i, offset in enumerate([0, 14, -400, 0, 0, 0, 0]):
            start = today + timedelta(days=offset)
            policy = dict(number=f"SBER-DEMO-{i}", product_price=100000, starts=str(start), ends=str(start + timedelta(days=365)),
                          user_name="private", store="ozon" if i < 3 else "dns",
                          product_name="Планшет" if i < 3 else "Ноутбук")
            db.execute("INSERT INTO extension_policies VALUES (?, ?, ?)", (str(i), "{}", json.dumps(policy)))
    first = client.post(url, json=query)
    assert first.headers["cache-control"] == "no-store" and "private" not in first.text
    assert [item["status"] for item in first.json()["items"]] == ["active", "pending", "expired"]
    assert len(client.post(url, json={**query, "page": 3}).json()["items"]) == 1
    filtered = client.post(url, json={**query, "query": "DNS ноут -6"}).json()
    assert filtered["total"] == 1 and filtered["items"][0]["number"] == "SBER-DEMO-6"
