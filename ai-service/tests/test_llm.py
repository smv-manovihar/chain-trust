import asyncio
from types import SimpleNamespace

import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGenerationChunk

import agent
import llm
import service
from service import ChatService


def names(monkeypatch, **keys):
    settings = SimpleNamespace(
        GEMINI_API_KEY="", OPENROUTER_API_KEY="", GEMINI_MODEL="g", OPENROUTER_MODEL="o"
    )
    vars(settings).update(keys)
    monkeypatch.setattr(llm, "get_settings", lambda: settings)
    return [type(model).__name__ for model in llm.get_chat_models()]


def test_google_is_tried_first_and_only_configured_providers_are_used(monkeypatch):
    google, openrouter = "ChatGoogleGenerativeAI", "ChatOpenAI"
    assert names(monkeypatch, GEMINI_API_KEY="k", OPENROUTER_API_KEY="k") == [google, openrouter]
    assert names(monkeypatch, GEMINI_API_KEY="k") == [google]
    assert names(monkeypatch, OPENROUTER_API_KEY="k") == [openrouter]


class Broken(GenericFakeChatModel):
    error: str = "Error code: 429 - Rate limit exceeded: free-models-per-day"

    def _generate(self, *args, **kwargs):
        raise RuntimeError(self.error)

    def _stream(self, *args, **kwargs):
        raise RuntimeError(self.error)

    def bind_tools(self, tools, **kwargs):
        return self


class Working(GenericFakeChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


class Store:
    def __init__(self):
        self.saved = {}

    async def list_messages(self, *args, **kwargs):
        return [{"id": "u", "role": "user", "content": "Hi"}]

    async def get_session(self, session_id):
        return {"name": "x", "name_updated": True}

    async def update_message(self, message_id, updates):
        self.saved.update(updates)


def chat(monkeypatch, *models):
    monkeypatch.setattr(agent, "get_chat_models", lambda *args: list(models))
    store = Store()
    context = {"route": "/customer"}
    chat_service = ChatService("6" * 24, store, "customer", context)
    asyncio.run(chat_service.process_chat("s", {"context": context}, "a"))
    return store.saved


def answer(content):
    return Working(messages=iter([AIMessage(content=content)]))


def test_the_next_provider_answers_when_the_first_is_at_its_limit(monkeypatch):
    saved = chat(monkeypatch, Broken(messages=iter([])), answer("Hello there"))
    assert (saved["status"], saved["content"]) == ("completed", "Hello there")


def test_text_sent_in_blocks_is_read(monkeypatch):
    # Newer Gemini models answer with a list of blocks
    class InBlocks(Working):
        def _stream(self, *args, **kwargs):
            for word in ("Hel", "lo"):
                block = {"type": "text", "text": word, "index": 0}
                yield ChatGenerationChunk(message=AIMessageChunk(content=[block]))

    saved = chat(monkeypatch, InBlocks(messages=iter([])))
    assert (saved["status"], saved["content"]) == ("completed", "Hello")


def test_a_used_up_limit_is_explained_without_provider_details(monkeypatch):
    saved = chat(monkeypatch, Broken(messages=iter([])))
    assert (saved["status"], saved["content"]) == ("error", llm.LIMIT_MESSAGE)


@pytest.mark.parametrize(
    "error, message",
    [
        ("429 RESOURCE_EXHAUSTED. You exceeded your current quota", llm.LIMIT_MESSAGE),
        ("400 INVALID_ARGUMENT. API key not valid. Please pass a valid API key.", llm.KEY_MESSAGE),
        ("Connection reset by peer at 10.0.0.1", llm.FAILED_MESSAGE),
    ],
)
def test_errors_are_explained(error, message):
    assert llm.explain_error(RuntimeError(error)) == message
