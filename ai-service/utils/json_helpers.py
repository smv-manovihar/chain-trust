from datetime import datetime, timezone
from typing import Any
import json

from models import PyObjectId


def serialize_datetime(dt: Any) -> str:
    """
    Serialize a datetime object into an ISO 8601 string.
    - Naive datetimes: Assumed UTC, returned with 'Z'.
    - Aware UTC datetimes: Returned with 'Z'.
    - Other aware datetimes: Returned with ISO offset (e.g., +05:30) to preserve localization for the agent.
    """
    if isinstance(dt, str):
        try:
            # Handle string input, converting to datetime first
            dt_str = dt.replace("Z", "+00:00")
            parsed_dt = datetime.fromisoformat(dt_str)
            return serialize_datetime(parsed_dt)
        except ValueError:
            return dt

    if not isinstance(dt, datetime):
        return str(dt)

    # If naive (no tzinfo), assume UTC and return with 'Z'
    if dt.tzinfo is None:
        return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"

    # If already UTC aware, return with 'Z' for frontend/storage compatibility
    if dt.tzinfo == timezone.utc:
        return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"

    # For other localized zones, use isoformat to preserve the offset
    # This ensures the AI agent sees the user's "wall clock" time correctly.
    return dt.isoformat(timespec="milliseconds")


class CustomJSONEncoder(json.JSONEncoder):
    """
    Custom JSON encoder that handles datetime and PyObjectId.
    """

    def default(self, obj: Any) -> Any:
        if isinstance(obj, datetime):
            return serialize_datetime(obj)
        if isinstance(obj, PyObjectId):
            return str(obj)
        return super().default(obj)


def json_dumps(obj: Any, **kwargs) -> str:
    """
    Helper function to dump an object to JSON using the CustomJSONEncoder.
    """
    if "cls" not in kwargs:
        kwargs["cls"] = CustomJSONEncoder
    return json.dumps(obj, **kwargs)


