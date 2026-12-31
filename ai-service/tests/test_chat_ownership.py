from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

import main
from test_auth_and_config import add_user, bearer, token

client = TestClient(main.app)


@pytest.mark.parametrize("action", ["edit", "delete", "retry"])
def test_message_of_another_session_cannot_be_changed(db, action):
    attacker = add_user(db)
    mine = str(db.chat_sessions.add(user_id=str(attacker))["_id"])
    victim_message = db.chat_messages.add(
        session_id="victim-session",
        role="user",
        content="private",
        created_at=datetime.now(timezone.utc),
    )
    headers = bearer(token(attacker))
    url = f"/api/ai/{mine}/messages/{victim_message['_id']}"

    if action == "edit":
        response = client.put(url, json={"message": "changed"}, headers=headers)
    elif action == "delete":
        response = client.delete(url, headers=headers)
    else:
        response = client.post(
            f"/api/ai/{mine}/retry/{victim_message['_id']}", json={}, headers=headers
        )

    assert response.status_code in (400, 404)
    assert db.chat_messages.docs == [victim_message]
    assert victim_message["content"] == "private"
