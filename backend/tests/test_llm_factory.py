from __future__ import annotations

import pytest

from app.agent_runtime.agent_io import model_config
from app.agent_runtime.llm.fake import FakeLLMClient
from app.agent_runtime.llm.factory import get_llm_client
from app.agent_runtime.llm.model_policy import resolve_model_config
from app.agent_runtime.llm.openai import OpenAILLMClient
from app.core.config import get_settings


def teardown_function() -> None:
    get_settings.cache_clear()


def make_agent(model_provider: str = "fake") -> dict:
    return {
        "agent_id": "agent-1",
        "version_id": "version-1",
        "name": "Factory Agent",
        "system_prompt": "Answer clearly.",
        "prompt_assets": [],
        "model_provider": model_provider,
        "model_name": "fake-deterministic",
        "temperature": 0.2,
        "max_output_tokens": 800,
    }


def test_fake_provider_returns_fake_client(monkeypatch) -> None:
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    get_settings.cache_clear()

    assert isinstance(get_llm_client(make_agent()), FakeLLMClient)


def test_openai_provider_can_override_fake_agent_default(monkeypatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    get_settings.cache_clear()

    client = get_llm_client(make_agent())

    assert isinstance(client, OpenAILLMClient)
    assert client.model == "gpt-4o-mini"


def test_active_runtime_profile_overrides_deployed_model(monkeypatch) -> None:
    monkeypatch.setenv("GLOBAL_OPENAI_KEY", "test-key")
    get_settings.cache_clear()
    agent = make_agent("anthropic")
    agent.update(
        {
            "model_name": "claude-a",
            "effective_model_provider": "openai",
            "effective_model_name": "gpt-b",
            "effective_temperature": 0.1,
            "effective_max_output_tokens": 512,
            "effective_base_url": "https://api.openai.com/v1",
            "effective_api_key_env_name": "GLOBAL_OPENAI_KEY",
            "runtime_model_profile_id": "profile-1",
            "runtime_model_profile_name": "Global GPT",
            "model_override_applied": True,
            "model_override_reason": "active_global_model_profile",
        }
    )

    client = get_llm_client(agent)
    config = resolve_model_config(agent)

    assert isinstance(client, OpenAILLMClient)
    assert client.model == "gpt-b"
    assert client.temperature == 0.1
    assert config["declared_model_provider"] == "anthropic"
    assert config["declared_model_name"] == "claude-a"
    assert config["model_provider"] == "openai"
    assert config["model_override_applied"] is True


def test_direct_api_key_takes_precedence_and_is_hidden_from_agent_output(monkeypatch) -> None:
    monkeypatch.setenv("GLOBAL_OPENAI_KEY", "env-key")
    get_settings.cache_clear()
    agent = make_agent("fake")
    agent.update(
        {
            "effective_model_provider": "openai",
            "effective_model_name": "gpt-direct",
            "effective_base_url": "https://api.openai.com/v1",
            "effective_api_key_env_name": "GLOBAL_OPENAI_KEY",
            "effective_api_key_value": "test-openai-direct-runtime",
            "model_override_applied": True,
        }
    )

    client = get_llm_client(agent)
    visible_config = model_config(agent)

    assert isinstance(client, OpenAILLMClient)
    assert client.api_key == "test-openai-direct-runtime"
    assert "api_key_value" not in visible_config
    assert "api_key_env_name" not in visible_config


def test_vllm_profile_uses_openai_compatible_client(monkeypatch) -> None:
    monkeypatch.setenv("OPENAI_COMPATIBLE_API_KEY", "test-key")
    get_settings.cache_clear()
    agent = make_agent("fake")
    agent.update(
        {
            "effective_model_provider": "vllm",
            "effective_model_name": "llama-3.1-8b-instruct",
            "effective_temperature": 0.3,
            "effective_max_output_tokens": 2048,
            "effective_base_url": "http://vllm:8000/v1",
            "effective_api_key_env_name": "OPENAI_COMPATIBLE_API_KEY",
            "model_override_applied": True,
        }
    )

    client = get_llm_client(agent)
    config = resolve_model_config(agent)

    assert isinstance(client, OpenAILLMClient)
    assert client.model == "llama-3.1-8b-instruct"
    assert client.temperature == 0.3
    assert config["model_provider"] == "vllm"


@pytest.mark.asyncio
async def test_fake_tool_authoring_agent_returns_applyable_code() -> None:
    client = FakeLLMClient()
    answer = await client.generate(
        system_prompt="You are the Tool Authoring Agent.",
        agent_name="툴 작성 도우미",
        user_input="""# Tool draft JSON
```json
{"package_names": []}
```
# Current Python script
```python
from langchain.tools import tool

@tool("structured_input", description="Structure user input.")
def structured_input(input: str, metadata: dict = None) -> dict:
    metadata = metadata or {}
    return {"content": input, "metadata": metadata}
```
""",
    )

    assert "```python" in answer
    assert "metadata: dict | None = None" in answer
    assert '"tool_ai_suggestion": {' in answer
    assert '"target": "code"' in answer
    assert '"script_code":' in answer


@pytest.mark.asyncio
async def test_fake_tool_authoring_agent_returns_schema_suggestion() -> None:
    client = FakeLLMClient()
    answer = await client.generate(
        system_prompt="You are the Tool Authoring Agent.",
        agent_name="툴 작성 도우미",
        user_input="""# Improvement target JSON
```json
{"improvement_target": "schema"}
```
# Tool draft JSON
```json
{
  "input_schema_json": {
    "type": "object",
    "properties": {
      "input": {"type": "string"},
      "metadata": {"type": "object"}
    }
  }
}
```
# Current Python script
```python
from langchain.tools import tool

@tool("structured_input")
def structured_input(input: str, metadata: dict | None = None) -> dict:
    return {"content": input, "metadata": metadata or {}}
```
""",
    )

    assert "```python" not in answer
    assert '"tool_ai_suggestion": {' in answer
    assert '"target": "schema"' in answer
    assert '"input_schema_json": {' in answer
    assert '"description":' in answer


@pytest.mark.asyncio
async def test_fake_tool_schema_agent_returns_applyable_schema() -> None:
    client = FakeLLMClient()
    answer = await client.generate(
        system_prompt="You are the Tool Schema Generation Agent.",
        agent_name="툴 스키마 생성 에이전트",
        user_input="""# Improvement target JSON
```json
{"improvement_target": "schema"}
```
# Tool draft JSON
```json
{
  "input_schema_json": {
    "type": "object",
    "properties": {
      "input": {"type": "string"}
    }
  }
}
```
""",
    )

    assert '"tool_ai_suggestion": {' in answer
    assert '"target": "schema"' in answer
    assert '"input_schema_json": {' in answer
    assert '"description":' in answer


@pytest.mark.asyncio
async def test_fake_langchain_tool_code_agent_returns_applyable_code() -> None:
    client = FakeLLMClient()
    answer = await client.generate(
        system_prompt="You are the LangChain Tool Code Authoring Agent.",
        agent_name="LangChain 툴 코드 작성 에이전트",
        user_input="""# Improvement target JSON
```json
{"improvement_target": "code", "user_instruction": "metadata 기본값을 타입 힌트와 맞춰줘."}
```
# Current Python script
```python
@tool("structured_input")
def structured_input(input: str, metadata: dict = None) -> dict:
    return {"content": input, "metadata": metadata or {}}
```
""",
    )

    assert "```python" in answer
    assert "from langchain.tools import tool" in answer
    assert "metadata: dict | None = None" in answer
    assert "사용자 지시 반영" in answer
    assert '"tool_ai_suggestion": {' in answer
    assert '"target": "code"' in answer
    assert '"script_code":' in answer


@pytest.mark.asyncio
async def test_fake_synthesizer_preserves_tool_ai_suggestion_json() -> None:
    client = FakeLLMClient()
    final = await client.generate(
        system_prompt="""# Worker Evidence
## 툴 스키마 생성 에이전트
진단:
- 코드 개선 요청이므로 스키마 객체는 변경하지 않았습니다.

적용 메타:
```json
{"tool_ai_suggestion":{"target":"code","notes":["schema checked"]}}
```
## LangChain 툴 코드 작성 에이전트
진단:
- import를 보정했습니다.

적용 메타:
```json
{"tool_ai_suggestion":{"target":"code","script_code":"from langchain.tools import tool\\n","notes":["code fixed"]}}
```
""",
        agent_name="멀티에이전트 종합 답변 에이전트",
        user_input="Tool 코드 수정안을 만들어줘",
    )

    assert "툴 스키마 생성 에이전트" in final
    assert "LangChain 툴 코드 작성 에이전트" in final
    assert '"tool_ai_suggestion"' in final
    assert '"script_code"' in final
