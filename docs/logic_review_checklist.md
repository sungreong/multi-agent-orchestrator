# 채팅 실행과 복원 로직 검토 · 2026-12-20

**구현 결과** · Claude Code가 런타임 중단 처리와 회귀 테스트를 작성했다. Codex가 이미 완료된 하위 에이전트의 상태 보존, 실행 중인 행만 갱신하는 조건, 클라이언트 연결 복구 및 정렬 수정을 맡았다. 아래 재현 기록은 수정 전 동작이다.

## 1. 실행이 끝나지 않은 상태로 남는 문제 · 높음

`backend/app/agent_runtime/events.py:268–273,385–406`은 running을 커밋한 후 첫 이벤트를 보낸다. 그 직후 생성기를 닫으면 일반 예외 처리로 진입하지 않는다. 인메모리 SQLite에서 첫 이벤트를 받은 뒤 `aclose()`하고 ORM 캐시를 비운 결과는 **running, completed_at=None**이었다.

`frontend/src/pages/ChatPage.tsx:144`는 화면 이탈 시 요청을 취소한다. `backend/app/api/routes/runs.py:153–155`는 연결이 끊어지면 중계를 중단한다. 현재는 탭 이동 시 채팅을 유지하며 새 대화나 다른 대화로 전환할 때 중단 여부를 확인한다. 런타임 생성기가 종료되면 running 실행만 failed로 변경한다.

- [x] 실행을 계속할 경우 재접속 시 같은 run_id로 결과를 복구한다. 중단할 경우 실행과 하위 에이전트 상태, 종료 시각, 감사 기록을 함께 확정한다.
- [ ] 첫 이벤트 직후, 토큰 수신 도중, 완료 커밋 직후에 연결을 끊는다. 이미 완료된 실행이 실패로 바뀌지 않고 종료 처리가 한 번만 수행돼야 한다.
- [ ] API와 런타임 사이의 실제 스트림을 끊고 새 DB 세션에서 상태를 재조회한다. 연결만 끊겼다는 이유로 작업을 자동 재실행하지 않는다.

## 2. 종료 이벤트 누락을 감지하지 못하는 문제 · 높음

`frontend/src/api/client.ts:131–139`는 스트림이 닫히면 남은 데이터를 파싱하고 반환한다. `pages/ChatPage.tsx:211–215,235–284`는 빈 응답을 먼저 추가하고 종료 이벤트 수신 여부를 검사하지 않는다. 임시 Vitest에서 run.started 하나만 보냈을 때 **오류 없이 반환했고 종료 이벤트가 없었다**. 수정 후에는 기존 실행의 trace를 한 번 조회한다. 완료 전이거나 조회에 실패하면 부분 답변과 안내를 남긴다.

- [x] 채팅 호출부에서 종료 이벤트 없이 끝난 응답을 ‘연결 끊김’으로 구분한다. 부분 답변은 보존하고 사용자가 직접 취소한 경우와 구별한다.
- [x] run_id가 있으면 서버 상태를 먼저 확인한다. 기존 실행이 완료됐다면 결과만 복구하고 같은 요청을 다시 보내지 않는다.
- [ ] 정상 완료, 실패, 정책 차단, 빈 스트림, 토큰 중단, 사용자 취소를 각각 검증한다. 공통 streamPost를 바꾼다면 `AdminPublishRequestsPage.tsx:687`, `useToolAuthoringAssist.ts:98`의 생성 흐름도 함께 테스트한다.

## 3. 동일 시각의 대화 순서 · 낮음

`backend/app/api/routes/chats.py:72–76`은 시각이 같으면 역할과 ID 순서로 정렬한다. 두 문답에 같은 created_at을 지정하고 ID 0·1·2·3을 차례로 저장했다. 실제 list_chat_messages 결과는 **0·2·1·3**이었다. 두 질문이 두 답변보다 먼저 나온다. 기본 시각은 마이크로초 단위여서 평소 발생 빈도는 낮을 수 있다.

- [x] 여러 턴의 시각이 같아도 순서를 보존할 기준을 정한다. 무작위 UUID의 사전순은 생성 순서를 보장하지 않는다.
- [x] 이력 API와 `backend/app/services/run_service.py:480–484`의 최근 대화 추출에 동일한 순서 규칙을 적용하고 마지막 한 턴의 질문·답변이 짝을 이루는지 검사한다. 두 경로 모두 test_message_order.py로 확인했다.

## 수정 후 확인

- [x] test_runtime_cancellation.py에서 첫 이벤트 직후 종료, asyncio 및 AnyIO 취소, 완료 후 종료를 검증했다. 실행과 하위 에이전트 상태, 중복 감사 기록을 확인했다.
- [x] 임시 Uvicorn 서버와 인메모리 SQLite에서 HTTP로 /internal/runs/http-case/stream에 연결했다. run.started 수신 직후 닫고 새 DB 세션에서 failed와 종료 시각을 확인했다. 런타임 그래프는 지연을 모의했다. 공개 API 프록시까지 포함한 검사는 남았다.
- [x] Chromium과 모의 API에서 토큰 도중 연결을 끊고 완료된 실행의 답변 복구와 미완료 시 부분 답변 보존을 각각 확인했다. 두 시나리오 모두 실행 POST는 1회였다.
- [x] test_message_order.py에서 created_at이 같은 두 턴을 실행 생성 시각 순으로 정렬하고 최근 한 턴도 같은 기준으로 가져왔다. 실행 시각까지 동일한 경우 run_id로 문답끼리 묶지만 원래 작성 순서를 보장할 수는 없다.

## 수정 전 재현 방법

기존 테스트와 분리해 실행한 진단이다. 다음 예시는 `backend/tests/test_runtime_events.py`의 session 픽스처와 헬퍼를 사용하는 비동기 테스트 본문이다. 각 사례에 새 세션을 사용한다.

```python
user = await create_run(session, "probe")
payload = RuntimeRunRequest(
    run_id="probe", user_id=user.id, input_message="ping",
    execution_mode="all_selected_multi_agent",
    selected_agent_versions=[runtime_agent("a", "v", "test")],
)
stream = stream_runtime_events(session, payload)
assert parse_sse(await anext(stream))[0] == "run.started"
await stream.aclose()
session.expire_all()
row = await session.get(AgentRun, "probe")
print(row.status, row.completed_at)
```

```python
from datetime import UTC, datetime
from app.api.routes.chats import list_chat_messages

user, chat = await create_session_run(session, "probe")
stamp = datetime.now(UTC)
for i, role in enumerate(["user", "assistant", "user", "assistant"]):
    session.add(ChatMessage(id=str(i), session_id=chat.id, role=role,
                            content=str(i), run_id=str(i // 2), created_at=stamp))
await session.commit()
print([m.content for m in await list_chat_messages(chat.id, session, user)])
```

다음은 `frontend/src/api/`에서 실행한 Vitest 진단이다. 마지막 단언이 실패했다. 수정 후에는 호출부의 끊김 안내 또는 예외 처리까지 검사해야 한다.

```ts
import {it,expect,vi} from "vitest";
import {streamPost} from "./client";
it("detects an incomplete chat response", async () => {
  vi.stubGlobal("fetch", async () => new Response('event: run.started\ndata: {"run_id":"r"}\n\n'));
  try {
    const events:string[]=[];
    await streamPost("/api/chat/runs/stream",{},event=>events.push(event));
    expect(events).toEqual(["run.started"]);
    expect(events.some(e=>["run.completed","run.failed","guardrail.blocked"].includes(e))).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
```

## 최종 검사 결과

| 검사 | 결과 |
|---|---|
| frontend · npm test / npm run build | 70건 통과, 빌드 성공. client.test.ts에서 빈 스트림과 시작 후 조기 종료, 정상 완료·실패·정책 차단을 검증했다. |
| backend · python -m pytest -q --tb=short | 167건 통과. 사용자가 승인한 .claude/skills 바로 아래의 .wincmux-skill.json 보유 폴더만 추가로 길이 검사에서 제외했다. |
| backend · uvx ruff check app tests | 253건 남음. 신규 테스트 파일 2개의 Ruff 검사는 통과했다. |

[UI 구조 체크리스트](ui_structure_checklist.md)에서 화면 전환과 접근성을 별도로 다룬다.
