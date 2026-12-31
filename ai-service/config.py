from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    PROJECT_NAME: str = "ChainTrust AI Service"
    # Language models: at least one key is needed. Google is tried first.
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-flash-lite-latest"
    OPENROUTER_API_KEY: str = ""
    OPENROUTER_MODEL: str = "openrouter/free"
    MONGO_URI: str = "mongodb://localhost:27017"
    MONGO_DB_NAME: str = "chaintrust_ai"
    JWT_SECRET: str = ""

    # S3 Settings
    S3_ENDPOINT: str = "http://localhost:9000"
    S3_ACCESS_KEY: str = ""
    S3_SECRET_KEY: str = ""
    S3_REGION: str = "us-east-1"
    S3_BUCKET: str = "chaintrust"

    # OCR Settings
    TESSERACT_CMD: str | None = None
    INTERNAL_API_KEY: str = ""
    BACKEND_URL: str = "http://localhost:5000"
    FRONTEND_URL: str = "http://localhost:3000"

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )


REQUIRED_SECRETS = (
    "JWT_SECRET",
    "INTERNAL_API_KEY",
    "S3_ACCESS_KEY",
    "S3_SECRET_KEY",
)


def load_settings(**overrides) -> Settings:
    loaded = Settings(**overrides)
    missing = [name for name in REQUIRED_SECRETS if not getattr(loaded, name).strip()]
    if not (loaded.GEMINI_API_KEY.strip() or loaded.OPENROUTER_API_KEY.strip()):
        missing.append("GEMINI_API_KEY or OPENROUTER_API_KEY")
    if missing:
        raise RuntimeError(
            f"Missing required environment variables: {', '.join(missing)}. "
            "Set them in ai-service/.env or in the environment."
        )
    return loaded


settings = load_settings()


def get_settings() -> Settings:
    return settings
