import asyncio
import time
from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.ai.gigachat import CHAT_URL, OAUTH_URL, GigaChatClient
from app.ai.schemas import ClaimDraft
from app.policy_api import COOKIE
from app.simulations import COVERAGE_TEXT


@pytest.fixture
def isolated_database(monkeypatch, tmp_path):
    monkeypatch.setenv("SBER_POLICY_DB", str(tmp_path / "policies.sqlite3"))
    monkeypatch.setenv("GIGACHAT_CREDENTIALS", "")


def buy(client):
    session = client.get("/api/policies")
    assert session.json() == {"policies": [], "claims": []}
    assert "HttpOnly" in session.headers["set-cookie"]
    order = {"id": str(uuid4()), "lines": [
        {"product_id": "phone", "quantity": 2, "insured": True},
        {"product_id": "watch", "quantity": 1, "insured": False},
    ]}
    response = client.post("/api/orders", json=order)
    assert response.status_code == 200
    receipt = response.json()
    assert receipt["total"] == 2 * (74_990 + 3_750) + 19_990
    assert len(set(receipt["policies"])) == 2
    assert client.post("/api/orders", json=order).json() == receipt
    return receipt["policies"]


def claim(**fields):
    return {"id": str(uuid4()), "date": datetime.now(UTC).date().isoformat(),
            "description": "Я уронил телефон.", "damage": 18_000,
            "source": "demo", "event": "drop", **fields}


def test_purchased_policies_and_claims_belong_to_one_session(isolated_database):
    with TestClient(main.app) as owner, TestClient(main.app) as other:
        first_policy, selected_policy = buy(owner)
        url = f"/api/policies/{selected_policy}/claims"
        request = claim()
        assert other.post(url, json=request).status_code == 401
        assert other.get("/api/policies").json() == {"policies": [], "claims": []}
        assert other.post(url, json=request).status_code == 404
        assert other.post(url, json=claim(source="ai", event=None)).status_code == 404
        assert owner.post(url, json={**request, "remaining_limit": 1}).status_code == 422
        assert owner.post(url, json=claim(date="2099-01-01")).status_code == 422

        response = owner.post(url, json=request)
        assert response.status_code == 200, response.text
        result = response.json()
        assert (result["id"], result["status"], result["payout"]) == (selected_policy, "approved", 18_000)
        assert result["citations"] == [{"clause_id": "§ 1", "quote": COVERAGE_TEXT}]
        assert owner.post(url, json=request).json() == result
        assert owner.post(url, json={**request, "damage": 30_000}).status_code == 409
        denied = owner.post(url, json=claim(event="theft")).json()
        assert (denied["status"], denied["payout"], denied["citations"][0]["clause_id"]) == ("denied", 0, "§ 2")
        # A fresh client with the original session still sees history and the updated limit.
        with TestClient(main.app, cookies={COOKIE: owner.cookies[COOKIE]}) as reopened:
            cabinet = reopened.get("/api/policies").json()
        assert [p["id"] for p in cabinet["policies"]] == [first_policy, selected_policy]
        assert [p["remaining"] for p in cabinet["policies"]] == [74_990, 56_990]
        assert cabinet["claims"] == [result, denied]
        assert other.get("/api/policies").json() == {"policies": [], "claims": []}


@pytest.mark.parametrize("slow_url", [OAUTH_URL, CHAT_URL], ids=["oauth", "completion"])
def test_provider_timeout_leaves_no_claim_and_retry_saves_once(isolated_database, monkeypatch, slow_url):
    canceled = []
    slow = True

    async def upstream(request):
        url = str(request.url)
        if slow and url == slow_url:
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                canceled.append(url)
                raise
        if url == OAUTH_URL:
            return httpx.Response(200, json={"access_token": "fixture", "expires_at": int(time.time()) + 600})
        draft = ClaimDraft(
            decision=None, explanation="Нужно уточнить обстоятельства.", citations=(),
            facts={"event": None, "event_excerpt": None, "details": ()},
            missing_information=("Что случилось с телефоном?",),
        ).model_dump_json()
        return httpx.Response(200, json={"choices": [{
            "finish_reason": "stop", "message": {"role": "assistant", "content": draft},
        }]})

    monkeypatch.setenv("GIGACHAT_CREDENTIALS", "fixture")
    monkeypatch.setenv("GIGACHAT_TIMEOUT_SECONDS", "0.1")
    monkeypatch.setenv("GIGACHAT_RETRIES", "0")
    monkeypatch.setattr(main, "GigaChatClient", lambda config: GigaChatClient(
        config, transport=httpx.MockTransport(upstream),
    ))
    with TestClient(main.app) as client:
        policy_id, _ = buy(client)
        url = f"/api/policies/{policy_id}/claims"
        request = claim(source="ai", event=None)
        response = client.post(url, json=request)
        assert (response.status_code, response.json()) == (503, {"detail": {
            "code": "gigachat_unavailable", "reason": "request_timeout",
        }})
        assert canceled == [slow_url]
        assert client.get("/api/policies").json()["claims"] == []
        slow = False
        retried = client.post(url, json=request)
        assert retried.status_code == 200, retried.text
        result = retried.json()
        assert result["status"] == "needs_information"
        assert client.post(url, json=request).json() == result
        assert client.get("/api/policies").json()["claims"] == [result]
