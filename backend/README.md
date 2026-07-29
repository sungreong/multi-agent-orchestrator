# Backend README

이 문서는 `backend` 패키지의 현재 멀티에이전트 런타임 구조, 주요 API, 실행 trace 저장 방식을 빠르게 이해하기 위한 개발/운영용 가이드입니다.

## Overview

Backend는 두 FastAPI 앱으로 나뉜다.

- `app.main:create_app`: 외부 API 서버. 인증, Agent/Hub/Chat/Admin API, run 생성, trace 조회를 담당한다.
- `app.runtime_main:create_runtime_app`: 내부 Agent Runtime 서버. `RuntimeRunRequest`를 받아 LangGraph runtime을 실행하고 SSE chunk를 반환한다.

일반 채팅 요청 흐름은 외부 API가 run과 snapshot을 만든 뒤 내부 runtime으로 stream 요청을 프록시하는 구조다.

```text
Frontend
  -> backend-api /api/chat/runs/stream
  -> RunService creates AgentRun + AgentRunAgent snapshots
  -> RuntimeClient calls agent-runtime /internal/runs/{run_id}/stream
  -> LangGraph emits SSE events and final answer
  -> backend-api persists steps/messages and streams events to frontend
```

## Key Modules

| Area | Files | Responsibility |
| --- | --- | --- |
| API app | `app/main.py` | Registers public routers and exception/CORS setup. |
| Runtime app | `app/runtime_main.py` | Internal runtime endpoints guarded by `X-Internal-Token`. |
| Runtime graph | `app/agent_runtime/graph.py` | LangGraph node/edge definition. |
| Planner/router | `app/agent_runtime/routing_nodes.py` | LLM planner, fallback planner, routing, parallel/sequential dispatch. |
| Worker/synthesizer | `app/agent_runtime/worker_nodes.py` | Worker execution, LangChain canary branch, final synthesis. |
| Tool IO | `app/agent_runtime/agent_io.py` | Tool selection, tool execution, LLM streaming, prompt/tool context. |
| LangChain agent loop | `app/agent_runtime/agent_loop.py` | Optional `create_agent` worker runner and platform tool adapter. |
| Runtime events | `app/agent_runtime/events.py` | SSE event generation, LangGraph stream merge, DB persistence. |
| Runtime state | `app/agent_runtime/state.py` | TypedDict contracts for graph state and worker results. |
| Run API/service | `app/api/routes/runs.py`, `app/services/run_service.py` | Run creation, runtime payload building, trace lifecycle. |
| Run storage | `app/models/run.py`, `app/repositories/run_repository.py` | `agent_runs`, `agent_run_agents`, `agent_run_steps`. |

## Runtime Workflow

The compiled graph is:

```text
START
  -> input_guardrail
  -> load_agents
  -> single_worker OR planner
  -> router
  -> parallel_dispatch -> worker(s) -> synthesizer
       OR sequential_worker loop -> synthesizer
  -> output_guardrail
  -> persist_result
  -> END
```

### 1. Input Guardrail

`input_guardrail` checks the user message with `GuardrailService`.

- Blocking input adds `input_blocked` to state errors.
- Non-blocking input continues to `load_agents`.
- SSE events include `guardrail.checked` and, when blocked, `guardrail.blocked`.

### 2. Load Agents

`load_agents` reads `selected_agent_versions` from the runtime payload.

- 0 agents: emits `no_agents_selected` error.
- 1 agent: switches to `single_agent` and runs `single_worker`.
- 2+ agents: switches to `all_selected_multi_agent` and runs planner.

### 3. LLM Planner

`planner` is not the old rule-only selector anymore. It calls a synthetic planner agent named `멀티에이전트 실행 플래너`.

Planner input contains:

- Current user message.
- Recent conversation context.
- Candidate Agent cards with `agent_name`, `short_description`, `long_description`, prompt excerpts, tool descriptions, `selection_hints`, `anti_triggers`.

Planner output is JSON:

- `strategy`: `parallel` or `sequential`.
- `tasks`: selected Agent version ids, task questions, order, reason, tool need metadata.
- `rejected_agents`: unselected Agent ids and reasons.

The runtime validates only the contract: JSON object, known Agent ids, duplicate removal, valid strategy. If the planner fails or returns no valid tasks, `_heuristic_tasks` is used as a safe fallback.

Planner exact cache key includes normalized input, recent routing text, and candidate Agent cards.

### 4. Router And Dispatch

`router` applies the planner result to the selected Agent set.

- If no routed Agent exists, runtime goes directly to `synthesizer`.
- `parallel` strategy uses LangGraph `Send` to dispatch workers concurrently.
- `sequential` strategy uses `sequential_worker` repeatedly; each later worker receives prior worker outputs.

### 5. Worker Execution

Every worker receives a `CentralTask`.

Legacy worker path:

1. Select required tools with `select_agent_tools`.
2. Execute only selected tools.
3. Build prompt from Agent system prompt, task question, recent conversation, prior worker results, prompt assets, and selected tool results.
4. Stream answer via `generate_agent_output`.

LangChain canary path:

1. `should_use_agent_loop` checks `agent_loop_mode` and canary Agent version ids.
2. `WorkerAgentRunner` creates a LangChain `create_agent(model, tools, system_prompt, response_format=WorkerAnswer)`.
3. Platform tools are wrapped as LangChain structured tools, but execution still goes through `execute_agent_tool`.
4. If provider is unsupported or initialization fails, that worker falls back to legacy execution and records `agent_loop_fallback_reason`.

Supported canary providers in v1:

- `fake`
- `openai`
- `openai-compatible`
- `vllm`

Unsupported providers such as Anthropic/Gemini stay on legacy until provider packages and adapters are added.

### 6. Worker Tool Selection

For legacy workers, connected tools are not executed by default. `select_agent_tools` asks an LLM tool selector to choose zero or more tools from the Agent's allowlist.

Selector rules:

- Use no tools when prompt assets/instructions/prior context are enough.
- Use calculator tools only for explicit arithmetic, formula verification, or direct calculation requests.
- Use checklist/table/markdown tools only when the user explicitly asks for that output format.
- Use RAG/Grep/document tools only when evidence, retrieval, keyword search, or citations are needed.
- Never invent tool ids.
- Include `rejected_tools` reasons for skipped tools.

If selector parsing/model call fails, fallback is a conservative heuristic. It never falls back to running all tools.

`tool_selection` is included in each worker result and persisted in run step metadata. Selected tools still emit the existing `tool.started` and `tool.completed` SSE events.

### 7. Synthesizer

`synthesizer` merges worker outputs and tool evidence.

- If no worker result exists: returns "선택된 에이전트에서 생성된 답변이 없습니다."
- If all workers report `insufficient_evidence`: returns "선택된 에이전트/문서/툴 범위 안에서는 답변할 근거가 없습니다."
- If only some workers lack evidence: synthesizes supported results and appends a note naming missing areas.

### 8. Output Guardrail And Persistence

`output_guardrail` checks the final answer. `persist_result` emits graph completion; DB persistence is handled in `events.persist_run_result`.

## Public APIs

### Chat Run Streaming

`POST /api/chat/runs/stream`

Creates or reuses a chat session, creates an `AgentRun`, snapshots selected Agent versions/tools/model config, then streams runtime SSE events.

Request model: `UnifiedRunStreamRequest`

```json
{
  "input_message": "목요일 배포인데 수요일이 휴일이야. 언제까지 사전 검토를 마쳐야 해?",
  "session_id": "optional-chat-session-id",
  "selected_agent_ids": ["published-agent-id"],
  "selected_agent_version_ids": [],
  "execution_mode": "all_selected_multi_agent"
}
```

`POST /api/chat-sessions/{session_id}/runs/stream`

Older session-scoped stream endpoint. It is converted internally into the unified request shape.

### Run Trace

`GET /api/runs/{run_id}/trace`

Returns:

- `run`: row from `agent_runs`.
- `agents`: selected/routed Agent snapshots from `agent_run_agents`.
- `steps`: planner/router/worker/tool/synthesizer/guardrail steps from `agent_run_steps`.

Trace access is user-scoped. A user can only read runs whose `user_id` matches the authenticated user.

### Runtime Internal API

`POST /internal/runs/{run_id}/stream`

Internal endpoint used by `RuntimeClient`. Requires `X-Internal-Token`.

Request model: `RuntimeRunRequest`

```json
{
  "run_id": "run-id",
  "user_id": "user-id",
  "input_message": "사용자 질문",
  "execution_mode": "all_selected_multi_agent",
  "selected_agent_versions": [],
  "conversation_history": [],
  "runtime_settings": {}
}
```

`GET /internal/health`

Runtime health endpoint.

## SSE Events

Common events:

- `run.started`
- `step.started`
- `step.completed`
- `step.failed`
- `planner.task.created`
- `llm.started`
- `llm.completed`
- `cache.hit`
- `tool.started`
- `tool.completed`
- `agent.token.delta`
- `token.delta`
- `guardrail.checked`
- `guardrail.blocked`
- `run.completed`
- `run.failed`
- `heartbeat`

Public streaming preserves the runtime SSE contract. Tool events are emitted while tools run. Final worker/synthesizer text is streamed as token delta events.

## Trace Storage And Retention

Trace data is persisted in three tables:

- `agent_runs`: run status, input, final answer, execution mode, timestamps.
- `agent_run_agents`: Agent version snapshots, tool snapshots, model snapshot, routing/order/status.
- `agent_run_steps`: guardrail/planner/router/llm/tool/worker/synthesizer step output and metadata.

Important metadata:

- `planner_fallback_reason`
- `execution_strategy`
- `execution_engine`
- `tool_selection`
- `insufficient_evidence`
- `evidence`
- `agent_loop_fallback_reason`
- `rag_references`

There is no independent TTL cleanup job. When a user deletes chat sessions through the chat cleanup flow, owned session messages and associated run trace rows are deleted together. Runs not tied to a deleted chat session remain available until explicitly removed by future retention tooling or manual DB maintenance.

## Runtime Settings

Relevant settings live in `app/core/config.py` and can be overridden through runtime settings/admin settings where supported.

| Setting | Default | Meaning |
| --- | --- | --- |
| `runtime_base_url` | `http://agent-runtime:8100` | Internal runtime service URL. |
| `internal_service_token` | `change-me-internal` | Token required by runtime internal endpoints. |
| `max_selected_agents` | `5` | Max selected agents per run. |
| `chat_history_turns` | `5` | Recent turns passed into runtime. |
| `max_tools_per_agent` | `5` | Max tools assignable per Agent. |
| `max_tool_output_chars` | `4000` | Tool output preview/limit. |
| `agent_loop_mode` | `all` | `legacy`, `canary`, or `all`. Use `all` for schema-based LangChain tool calling. |
| `agent_loop_canary_agent_version_ids` | empty | Comma-separated canary version ids. |
| `agent_loop_recursion_limit` | `5` | LangChain agent loop recursion limit. |
| `agent_loop_max_tool_calls` | `5` | Max tool calls per LangChain worker. |

## Caching

`app/agent_runtime/cache.py` provides an in-process TTL exact cache.

Current cache users:

- Planner output.
- Worker tool selector output.
- Contextual RAG/Grep tool results.

Script tools are not cached by default.

## Tool Execution

Tool types:

- `python`: executed by `ScriptToolRunner`.
- Built-in contextual tools such as RAG/Grep: executed through `run_contextual_tool`.

Payload construction:

- Contextual tools use `contextual_tool_payload`.
- Script tools use `build_tool_payload` and optional JSON schema defaults.
- LangChain canary tool calls use model-provided kwargs, then merge through the same platform payload/execution path.

## Test Commands

Run from `backend`:

```powershell
python -m pytest -q
```

Run targeted runtime tests from repo root:

```powershell
python -m pytest backend/tests/test_runtime_graph.py backend/tests/test_runtime_tool_selection.py backend/tests/test_runtime_events.py -q
```

Run file length guard:

```powershell
python -m pytest backend/tests/test_file_lengths.py -q
```

## Local Services

Typical Docker Compose deployment from repo root:

```powershell
docker compose up -d --build backend-api agent-runtime
```

Health checks:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8000/health
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:15173/
```

The internal runtime health endpoint is available inside the Docker network at:

```text
http://agent-runtime:8100/internal/health
```

## Development Notes

- Keep top-level orchestration in LangGraph. Use LangChain `create_agent` only as a worker execution engine unless the architecture is intentionally changed.
- Planner selects Agent workers. Worker selects tools. Tool execution emits trace events only for actually selected/called tools.
- Do not hide irrelevant tool calls after execution. Prevent them before execution through planner/tool selection.
- Keep run trace transparent: if a selector rejects an Agent or Tool, preserve the reason in metadata.
- When modifying runtime behavior, update tests and add an entry to root `history.md`.
