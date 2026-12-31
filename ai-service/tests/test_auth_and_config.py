import time

import jwt
import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

import main
from config import REQUIRED_SECRETS, get_settings, load_settings

client = TestClient(main.app)


def token(user_id, **claims):
    payload = {"id": str(user_id), "type": "access", "exp": time.time() + 60}
    payload.update(claims)
    payload = {k: v for k, v in payload.items() if v is not None}
    return jwt.encode(payload, get_settings().JWT_SECRET, algorithm="HS256")


def bearer(value):
    return {"Authorization": f"Bearer {value}"}


def add_user(db, **fields):
    return db.users.add(**{"isActive": True, "role": "customer", **fields})["_id"]


def status(value):
    return client.get("/api/ai/sessions", headers=bearer(value)).status_code


def test_active_user_with_access_token_is_accepted(db):
    assert status(token(add_user(db))) == 200


@pytest.mark.parametrize("token_type", ["refresh", None])
def test_only_access_tokens_are_accepted(db, token_type):
    assert status(token(add_user(db), type=token_type)) == 401


def test_revoked_token_is_rejected(db):
    value = token(add_user(db))
    db.revoked_tokens.add(token=value)
    assert status(value) == 401


def test_inactive_or_missing_user_is_rejected(db):
    assert status(token(add_user(db, isActive=False))) == 401
    assert status(token(ObjectId())) == 401


def test_role_comes_from_the_database(db, monkeypatch):
    seen = []

    async def fake_run(session_id, req, message_id, user_id, role):
        seen.append(role)

    monkeypatch.setattr(main, "run_chat_service", fake_run)
    value = token(add_user(db), role="manufacturer")

    client.post("/api/ai/session", json={"message": "hi"}, headers=bearer(value))

    assert seen == ["customer"]


def test_internal_endpoint_rejects_a_wrong_secret(db):
    body = {"url": "x", "display_name": "x", "prescription_id": str(ObjectId())}
    wrong = client.post(
        "/api/ai/parse", json=body, headers={"X-Internal-Secret": "nope"}
    )
    right = client.post(
        "/api/ai/parse",
        json=body,
        headers={"X-Internal-Secret": get_settings().INTERNAL_API_KEY},
    )
    assert (wrong.status_code, right.status_code) == (403, 200)


def test_startup_fails_and_names_missing_secrets(monkeypatch):
    for name in REQUIRED_SECRETS:
        monkeypatch.delenv(name)
    with pytest.raises(RuntimeError) as error:
        load_settings(_env_file=None)
    assert all(name in str(error.value) for name in REQUIRED_SECRETS)


@pytest.mark.parametrize("key", ["GEMINI_API_KEY", "OPENROUTER_API_KEY"])
def test_one_ai_key_is_enough_but_none_is_not(monkeypatch, key):
    monkeypatch.delenv("OPENROUTER_API_KEY")
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY or OPENROUTER_API_KEY"):
        load_settings(_env_file=None)
    assert getattr(load_settings(_env_file=None, **{key: "a-key"}), key) == "a-key"
