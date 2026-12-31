"""The language models the assistant can use, in the order they are tried."""

from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_openai import ChatOpenAI

from config import get_settings

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

LIMIT_MESSAGE = (
    "The AI assistant has reached its usage limit for now. Please try again later."
)
KEY_MESSAGE = (
    "The AI assistant could not sign in to its AI provider. "
    "The API key in the AI service settings needs to be checked."
)
FAILED_MESSAGE = "The AI assistant could not answer. Please try again."


def get_chat_models(
    temperature: float = 0.3, max_tokens: int | None = None
) -> list[BaseChatModel]:
    """Every configured provider. When one fails, the next one takes over.

    To add a provider, add its key to the settings and one entry here.
    """
    settings = get_settings()
    # The next provider is a better answer to a used-up limit than long retries
    common = {"max_tokens": max_tokens, "max_retries": 1}
    models: list[BaseChatModel] = []

    if settings.GEMINI_API_KEY:
        # Current Gemini models set their own temperature and ignore ours
        models.append(
            ChatGoogleGenerativeAI(
                model=settings.GEMINI_MODEL, api_key=settings.GEMINI_API_KEY, **common
            )
        )
    if settings.OPENROUTER_API_KEY:
        models.append(
            ChatOpenAI(
                model=settings.OPENROUTER_MODEL,
                api_key=settings.OPENROUTER_API_KEY,
                base_url=OPENROUTER_BASE_URL,
                temperature=temperature,
                **common,
            )
        )
    return models


def explain_error(error: Exception) -> str:
    """What the user sees when every provider failed."""
    text = str(error).lower()
    status = getattr(error, "status_code", None) or getattr(error, "code", None)
    if status == 429 or any(
        sign in text for sign in ("429", "rate limit", "resource_exhausted", "quota")
    ):
        return LIMIT_MESSAGE
    if status in (401, 403) or "api key not valid" in text or "api_key_invalid" in text:
        return KEY_MESSAGE
    return FAILED_MESSAGE
