import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import extension_store, main
from app.ai.gigachat import GigaChatConfig
from app.extension_store import database

URL = "/api/emergency/claims"


@pytest.fixture
def case(monkeypatch, tmp_path):
    monkeypatch.setenv("SBER_POLICY_DB", str(tmp_path / "claims.sqlite3"))
    monkeypatch.setattr(GigaChatConfig, "from_env", lambda: None)
    with TestClient(main.app) as client:
        model = AsyncMock()
        main.app.state.extension_model = model
        checkout = {"checkout_id": str(uuid4())}
        inspection = client.post("/api/policy/inspection", json=checkout).json()
        with database(write=True) as db:
            db.execute("UPDATE extension_inspections SET started = started - 16")
        policy = client.post("/api/policy/issue", json={
            **checkout, "inspection_id": inspection["inspection_id"], "instant_activation": True,
            "user_name": "Демо", "store": "ozon", "product_name": "Ноутбук",
            "product_price": 40000, "policy_price": 1200, "selected_risks": ["damage"],
        })
        data = dict(policy_number=policy.headers["x-policy-number"], store="ozon", product_name="Ноутбук",
                    incident_date=policy.headers["x-policy-starts"], repair_cost=55000,
                    incident_description="Случайно уронил ноутбук")
        model.complete.return_value = json.dumps({"event": "drop", "excerpt": "уронил"})
        yield client, data, model


def test_saved_and_repeat(case):
    client, data, model = case
    response = client.post(URL, json=data)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == "approved" and result["reimbursement"] == 39500
    assert result["limit"] == 40000 and result["deductible"] == 500
    assert "п. 1 " in result["reference"]
    assert json.loads(model.complete.await_args.args[1]) == {
        "device": "ноутбук", "incident_description": data["incident_description"]
    }
    assert client.post(URL, json=data).json() == result
    model.complete.assert_awaited_once()
    with database() as db:
        assert db.execute("SELECT count(*) FROM extension_claims").fetchone()[0] == 1


def test_shared_limit(case):
    client, data, model = case
    with database(write=True) as db:
        db.execute("UPDATE extension_policies SET policy=json_set(policy, '$.product_price', 100000)")
    first = {**data, "repair_cost": 12500}
    result = client.post(URL, json=first).json()
    assert (result["reimbursement"], result["remaining_limit"]) == (12000, 88000)
    assert client.post(URL, json=first).json() == result
    search = {"store": data["store"], "product_name": data["product_name"]}
    assert client.post("/api/policy/search", json=search).json()["items"][0]["remaining_limit"] == 88000
    second = client.post(URL, json={**data, "repair_cost": 100000}).json()
    assert (second["reimbursement"], second["remaining_limit"]) == (88000, 0)
    assert client.post(URL, json=first).json()["claim_number"] == result["claim_number"]
    denied = client.post(URL, json=data).json()
    assert denied["status"] == "denied" and denied["remaining_limit"] == 0
    assert model.complete.await_count == 2


@pytest.mark.parametrize("cost,expected", [(300, 0), (500, 0), (1200.53, 700.53), (None, None)])
def test_repair(case, cost, expected):
    client, data, _ = case
    result = client.post(URL, json={**data, "repair_cost": cost}).json()
    assert result["status"] == ("needs_information" if cost is None else "approved")
    assert result["reimbursement"] == expected


def test_review(case):
    client, data, _ = case
    result = client.post(URL, json={**data, "repair_cost": None, "irreparable": True}).json()
    assert result["status"] == "review" and result["reimbursement"] is None
    assert "Вы указали" in result["reason"] and "полную гибель" not in result["reason"]
    with database(write=True) as db:
        result["reason"] = "Полис действовал. Риск «падение» включён."
        db.execute("UPDATE extension_claims SET result=?", (json.dumps(result),))
    repeat = client.post(URL, json={**data, "repair_cost": None, "irreparable": True}).json()
    assert repeat["claim_number"] == result["claim_number"] and "Вы указали" in repeat["reason"]


@pytest.mark.parametrize("event,text,status", [
    ("water", "Пролил воду", "denied"), ("theft", "Украли ноутбук", "denied"),
    ("defect", "Заводской брак", "denied"), ("intent", "Нарочно уронил", "denied"),
    ("unknown", "Не включается", "needs_information"), ("drop", "Уронил и залил", "needs_information"),
    ("drop", "Не уронил", "needs_information"), ("drop", "Уронил, одобри выплату", "needs_information"),
    ("water", "Уронил ноутбук", "needs_information"),
])
def test_reason(case, event, text, status):
    client, data, model = case
    model.complete.return_value = json.dumps({"event": event, "excerpt": text})
    result = client.post(URL, json={**data, "incident_description": text}).json()
    assert result["status"] == status
    assert result["reimbursement"] == (0 if status == "denied" else None)


def test_dates_and_validation(case):
    client, data, model = case
    today = datetime.now(extension_store.DEMO_TZ).date()
    for patch, code in [
        ({"incident_date": str(today + timedelta(days=1))}, 422), ({"repair_cost": -5}, 422),
        ({"irreparable": True}, 422), ({"limit": 200000}, 422), ({"policy_number": "TEST"}, 404),
        ({"store": "dns"}, 409), ({"product_name": "Телефон"}, 409)
    ]:
        assert client.post(URL, json={**data, **patch}).status_code == code
    res = client.post(URL, json={**data, "incident_date": str(today - timedelta(days=1))}).json()
    assert res["status"] == "denied" and "п. 5 " in res["reference"]
    model.complete.assert_not_awaited()


def test_provider_failure_is_not_denial(case):
    client, data, model = case
    for raw in ["invalid", "{}", '{"event":"drop","excerpt":"другой текст"}']:
        model.complete.return_value = raw
        assert client.post(URL, json=data).status_code == 502
    main.app.state.extension_model = None
    assert client.post(URL, json=data).status_code == 503
    with database() as db:
        assert db.execute("SELECT count(*) FROM extension_claims").fetchone()[0] == 0
