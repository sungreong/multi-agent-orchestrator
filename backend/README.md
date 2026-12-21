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

The two public chat stream endpoints run current Hub releases. A draft ID
returns `draft_in_chat`. Use `POST /api/studio/runs/stream` to test a saved
draft you own or compare it with a released version. Studio accepts the
same payload without a session ID. In `compare_mode` every version receives
the same input. Studio does not read chat history or personal memory,
create chat sessions, or contribute to Hub usage counts. Runs, traces and
audit records persist. Configured tools can still have real side effects.

For manual delegation, send 2–5 distinct `selected_agent_version_ids` and
`agent_assignments`, an ordered array with one `{version_id, task}` per selected version.
Tasks are user input (up to 400 characters). Blank tasks use the original question.
Manual delegation skips the planner. Use `sequential` to pass supported prior answers
in array order, or `parallel`, `compare_mode`, `debate`, or `synthesize` for independent
first-round work. The three decision modes below also support manual tasks.
Omit the array for automatic planning. The UI clears manual
delegation when team membership changes.

Decision modes run all selected agents independently on the original question,
without an LLM planner. Manual tasks provide additional perspectives.

- `majority_vote` counts one exact final line per version (e.g. `최종 선택: B`).
  More than half of all selected versions must agree. Missing, failed and
  unsupported answers do not lower the threshold. No extra model calls.
- `judge` uses the first usable candidate's model to rank answers without
  agent labels in forward and reverse order. Only a consistent winner is shown.
- `refine` uses the first agent as author, the first valid peer as reviewer
  and all usable peer findings as references. The author revises at most once.
  A revision is not independently rechecked.

The last two modes use up to two extra model calls within the run budget.
Invalid evaluations fall back to individual answers. A budget overrun stops
the run. With one selected agent, all modes use the regular single-agent path.

Ordinary multi-agent chat sends `auto_graph` without `agent_assignments`.
The internal manager uses one budgeted planning call with the request, recent
context, participant descriptions and tool names. It can reorder the selected
team and choose one of the three staged graphs below, `compare_mode`, or one
of the three decision modes above. Missing, duplicate or unknown participants
and unsupported graphs trigger rule-based routing in the original order.
The effective mode and team_management decision are recorded in the trace.
Explicit manual assignments in chat retain sequential execution. Existing
API clients that omit execution_mode keep their previous behavior.

For staged graphs, each agent runs once and can choose
only its own active tools. A stage waits for all siblings before passing
supported answers (up to 2,000 characters each) to the next stage.

- `research_write` runs all but the last agent in parallel, then the last writes.
- `draft_review` sends the first draft to the remaining reviewers in parallel
  and returns the draft and individual reviews.
- `review_write` sends the first draft to parallel reviewers and then the last
  editor. With two agents the editor handles review and revision together.

The older `auto` planner can select a subset of participants.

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
| `agent_loop_recursion_limit` | `12` | Allows five sequential searches and a final answer. Stored administrator overrides take precedence. |
| `agent_loop_max_tool_calls` | `5` | Max tool calls per LangChain worker. |

## Model profile management

Use `/admin/models` as an admin. New profiles are saved separately from default selection. Copies start inactive and omit direct API keys. Check environment variable names before using a copy. Chat tests may incur provider charges. Fake responses run locally. Embedding tests validate configuration only because the current RAG service computes vectors locally.

Before disabling or deleting a default profile, select another default of the same type. A pinned release must be reassigned or unpinned before its profile can be deleted, disabled or moved to another provider or model ID. Editing other runtime settings can affect the next run.

For `POST /api/admin/model-profiles/test`, omitting `api_key_value` with the same provider and URL and no environment variable reuses a saved direct key. Sending an empty value explicitly avoids that fallback. To change the provider or URL, supply fresh credentials or explicitly switch to environment authentication.

## User, operator and admin

The role is stored in the existing user role string. Only admins can assign `operator` in account management or signup review. Development seed data includes `operator@example.com`. Mock login is for development only and does not verify identity. Use authenticated access before deploying.

`require_operator` allows active operators and admins to review deployments, manage requests and incidents, publish notices and view usage. Operators receive aggregate monitoring data, assigned staff names and submitted versions plus the current release for comparison. Admins retain account, official agent, model, tool, runtime, audit and raw run access. A reviewer cannot approve or reject their own submission.

## Operational incidents

Apply `0010_operational_incidents` after `0009_board_sorting` with `alembic upgrade head` on a compatible database. Verify the current revision first.

- `POST /api/incidents` accepts a current Hub release or a participating agent from the reporter's own chat run. Only the reporter, agent owner, operators and admins can read the record. Attaching the question, full answer and step summary requires explicit consent.
- `PATCH /api/incidents/{id}` requires the latest revision. Operators and admins can assign work, change P1–P4 with a reason and add team notes. Admin-only notes remain private to admins. Resolution requires a cause, action, verification and either a newer approval for the same agent's current release or an explicit no-release decision. The reporter can confirm or reopen.
- `/api/service-notices` is a separate channel. Operators and admins publish notices manually for signed-in users. Do not include private report contents.

## Studio development requests

Run `alembic upgrade head` on a database following this repository's migration chain before enabling the UI. Revision `0007_development_requests` adds the ticket table and its indexes. Revision `0008_request_board` adds opt-in public summaries, progress, private Hub inquiries, reactions and comments. Existing submissions stay private. Revision `0009_board_sorting` adds category, priority and a per-account public view flag. Existing inquiries become `question`, other existing tickets become `other` and priority defaults to `normal`. Historical views are unavailable. Verify the target database and current Alembic revision first. Do not stamp an unrelated legacy database.

- `GET /api/request-board` returns the public projection only. `POST /api/request-board/questions/{agent_id}` validates the current Hub version and routes private inquiries to the owner. Use `/received` for the creator inbox and `/notifications` for unread changes under the same prefix.
- `POST /api/development-requests` accepts a title, body and an owned draft version ID. GET returns the signed-in user's submissions.
- `GET /api/admin/development-requests` lists tickets. The `/count` endpoint counts unassigned open tickets. PATCH on `/{ticket_id}` requires the latest revision and an action. A stale edit returns 409.
- Docker development defaults to host port 8000 for the API. If occupied, map a free host port to backend-api container port 8000 and set frontend `VITE_API_BASE_URL` to that API origin before starting Vite. Verify `/openapi.json` lists the development request routes.

## Studio document revisions

Apply `alembic upgrade head` before running this version. Migration
`0005_document_revisions` adds the append-only `document_revisions` table.
Migration `0006_document_metadata` adds `document_meta` to assets and revisions.
Studio accepts a version tag (50 characters) and up to 20 comma-separated keywords
(40 characters each). JSON uses `labels: {version_tag, keywords}`. Multipart uploads
use `version_tag` and repeated `keywords` fields. The server records registration
and modification times. Pre-migration rows retain empty metadata until edited.
Edits and publish manifests can send `expected_revision` with the last seen
`modified_at` (empty string for legacy documents) to detect stale metadata.
Keywords support Studio filtering and `find_related`. They are not source evidence.

Back up the database and file storage together. Retain referenced files when
cleaning up storage, including files removed from a draft. The migration does
not reconstruct earlier edits. An existing document gets a baseline on its
first edit, or a restorable record when removed.

Document numbers count recorded changes per agent and normalized filename,
including usage changes, deletion and restoration. Agent versions still track
settings saves and review snapshots. A document change updates only the draft.
The current system instruction is protected from direct replacement or removal.

- `GET /api/prompt-assets/agents/{agent_id}/history` returns metadata for owners and admins.
  The optional `note` (what changed) and `reason` (why) are each limited to 500 characters on revision saves.
  `parent_id` identifies the actual pre-edit snapshot and `restored_from` identifies a restoration source.
  Both refer to document revision IDs within the agent. Missing links on legacy records are not inferred.
  The change record lives in the revision only and is excluded from document search metadata.
- `GET /api/prompt-assets/agents/{agent_id}/content` takes an asset ID or revision ID and checks the original file checksum.
- `POST /api/prompt-assets/agents/{agent_id}/revisions` accepts a draft version ID and either new text or a revision ID. Replacing an existing asset also requires its ID, checksum and current usage. Restoring a former instruction uses prompt context and does not change the system prompt.
- The Studio publish request includes filenames, checksums and usage modes. A mismatch returns HTTP 409. Older clients can omit the manifest. Approval still applies to a frozen copy.
- `tested_documents` records the document set available at test time. A matching set does not establish answer quality or coverage.

## Document research

Set `search_mode` on agent creation or draft update. Each version keeps it in
`runtime_config_json`. Existing agents default to `auto`. The LangChain worker
selects tools for both Studio tests with connected tools and chat.

| Mode | Document behavior |
| --- | --- |
| `auto` | The model chooses the search steps. |
| `quick` | RAG handles ordinary questions. Explicit history questions can also use Grep. Other connected tools remain available. |
| `exact` | The model is asked to inspect matching terms and original lines. |
| `deep` | The model can follow references, compare documents and verify quotes. Missing or failed quote checks trigger a warning for document results. |

The existing Grep tool exposes these operations in the worker, without extra tool slots.

- `search` uses short keywords, round-robin ordering by document, and a zero-based `offset`. The Studio endpoint `POST /api/agents/{agent_id}/grep/search` accepts the same offset.
- `list_documents` gives IDs scoped to the selected version's searchable Markdown/text attachments. Use `prompt_asset_id` for `list_headings`, `read_document`, or `read_lines` with inclusive one-based `start_line` and `end_line`.
- `find_related` checks file references and shared keywords. `compare_documents` uses `other_asset_id` and compares corresponding lines.
- `verify_evidence` checks the literal `quote` against the requested range. A match only confirms the text occurs there. It does not validate the interpretation.
- Repeat the same arguments with `offset` set to `next_offset` until it is null. A text page contains at most 6,000 characters. Each page consumes one tool call.

### Document versions in chat

Grep also exposes `list_document_versions`, `read_document_version` (integer `version`),
`compare_document_versions` (`from_version` to `version`, defaulting to the previous
available and latest versions), `search_document_history` (`history_query`) and
`get_document_at_date` (`as_of`, YYYY-MM-DD, end of day in Korea). Comparisons
also accept `as_of` as the starting point. Supply a current searchable
`prompt_asset_id` when more than one document is connected. Read subsequent
pages using `next_offset`.

Published runs use approved snapshots through the selected release. Draft
runs for owners and administrators also include saved revisions, notes and
reasons. Dates use recorded publication events, not document modification dates.
Missing historical snapshots cannot be reconstructed. The history path checks
the actor from the run and bypasses the shared tool cache.

The default five calls require twelve graph steps including the final response.
Administrator overrides still apply. Legacy selection and unsupported model providers
do not provide the multi-turn loop. Chat references contain retrieved excerpts.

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
