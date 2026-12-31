import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Environment variables win over .env, so tests never pick up real credentials.
os.environ.update(
    JWT_SECRET="test-jwt-secret-that-is-long-enough-for-hs256",
    INTERNAL_API_KEY="test-internal-key",
    OPENROUTER_API_KEY="test-openrouter-key",
    S3_ACCESS_KEY="test-access",
    S3_SECRET_KEY="test-secret",
    S3_BUCKET="chaintrust",
    S3_ENDPOINT="http://127.0.0.1:1",
    MONGO_URI="mongodb://127.0.0.1:1",
)

import pytest

import database
from fake_db import FakeDB

# Installed before any module builds its store, so no Mongo client is created.
database._db_cache = FakeDB()


@pytest.fixture
def db():
    database._db_cache.clear()
    return database._db_cache
