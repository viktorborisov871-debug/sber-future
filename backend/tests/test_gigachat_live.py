import os

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_GIGACHAT_LIVE") != "1",
    reason="Integration tests send fictional cases to the real GigaChat API.",
)

@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("SBER_POLICY_DB", str(tmp_path / "policies.sqlite3"))
    with TestClient(app) as client:
        yield client


@pytest.mark.parametrize("description", [
    "Я случайно уронил смартфон на пол.",
    "Я случайно пролил чай на смартфон.",
    "Произошёл перепад напряжения.",
    "Не знаю, что случилось.",
])
def test_live_future_lab(client, description):
    response = client.post("/api/future-lab/analyze", json={
        "store": "dns", "product_name": "Смартфон", "product_price": 40000,
        "user_situation": description, "selected_risks": ["damage", "liquid", "voltage"],
    })
    assert response.status_code == 200
    assert response.headers["x-source"] == "gigachat_demo_terms"
    assert response.json()["comparison"]["sber_price"] == 2800
    assert response.json()["verdict"] in {"covered", "not_covered", "partial"}


@pytest.mark.parametrize("description", ["Я пролил чай на экран.", "Я уронил телефон на пол."])
def test_live_emergency(client, description):
    response = client.post("/api/emergency/help", json={
        "product_name": "Смартфон", "policy_number": "TEST-123",
        "incident_description": description,
    })
    assert response.status_code == 200
    assert len(response.json()["immediate_actions"]) == 3
    assert description in response.json()["ready_claim_text"]
