import jwt
from bson import ObjectId
from fastapi import HTTPException

from config import get_settings


async def authenticate_access_token(token: str, db) -> dict:
    """
    Apply the backend's session rules: a valid access token that was not revoked,
    for a user that still exists and is active. The returned role comes from the
    database, not from the token.
    """
    try:
        payload = jwt.decode(token, get_settings().JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid token type")

    user_id = payload.get("id")
    if not isinstance(user_id, str) or not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=401, detail="Invalid token: user_id missing")

    if await db.revoked_tokens.find_one({"token": token}):
        raise HTTPException(status_code=401, detail="Session has been revoked")

    user = await db.users.find_one(
        {"_id": ObjectId(user_id)}, {"isActive": 1, "role": 1}
    )
    # Defaults match the backend's user schema.
    if not user or not user.get("isActive", True):
        raise HTTPException(status_code=401, detail="User not found or inactive")

    return {"id": user_id, "role": user.get("role", "customer")}
