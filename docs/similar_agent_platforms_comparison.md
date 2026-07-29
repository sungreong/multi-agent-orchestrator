# 유사 오픈소스 및 제품 비교

작성일: 2026-06-02

## 요약 결론

이 프로젝트는 단순 챗봇 UI나 범용 LLM 워크플로우 빌더보다는 **조직 내부에서 프롬프트 기반 에이전트를 만들고, 검토하고, 공식 카탈로그로 배포한 뒤, 여러 공식 에이전트를 선택해 실행하는 Agent Studio & Agent Hub 플랫폼**에 가깝다.

가장 가까운 비교군은 다음 세 갈래다.

1. **Dify, Flowise, Langflow, Open WebUI**
   - 비슷한 점: 에이전트/워크플로우/RAG/도구를 만들고, self-host 또는 팀 사용을 지원한다.
   - 다른 점: 이 프로젝트는 시각적 빌더보다 `개인 에이전트 -> 공개 요청 -> 관리자 검토 -> 공식 에이전트 게시 -> 실행 trace`라는 조직 운영 흐름에 더 집중한다.

2. **AutoGen Studio, CrewAI, LangGraph Platform/LangSmith**
   - 비슷한 점: 멀티에이전트 실행, 팀/그래프/플로우 오케스트레이션, trace/observability와 맞닿아 있다.
   - 다른 점: 이 프로젝트는 개발자용 프레임워크나 배포 인프라 자체가 아니라, 비개발자도 쓸 수 있는 사내 에이전트 제품 표면을 함께 제공한다.

3. **Microsoft Copilot Studio, IBM watsonx Orchestrate, Zapier Agents, n8n**
   - 비슷한 점: 조직 업무 자동화, 에이전트 빌더, 배포/거버넌스, 외부 앱 연결을 다룬다.
   - 다른 점: 상용 제품은 커넥터, 보안, 거버넌스, 운영 도구가 강하지만 특정 SaaS 생태계와 라이선스에 묶인다. 이 프로젝트는 작은 코드베이스로 폐쇄망/사내 정책에 맞게 바꾸기 쉽다.

MCP `research-agents`와 논의한 핵심도 같았다. 현재 프로젝트의 차별점은 **범용 노코드 빌더가 아니라 governed agent catalog**라는 점이다. 약점은 성숙한 경쟁 제품 대비 커넥터, 시각적 빌더, 고급 RAG, 보안/운영 자동화, 평가 체계가 아직 얕다는 점이다.

## 현재 프로젝트의 포지션

현재 README와 요구사항 기준으로 이 프로젝트는 다음 기능을 한 플랫폼에 묶는다.

- Agent Studio에서 개인 에이전트 생성, 시스템 프롬프트/모델 설정/도구/지식 문서 등록
- 공개 요청, guardrail 평가, 관리자 승인/반려, 공식 에이전트 게시/비활성화
- Agent Hub에서 공식 에이전트 탐색
- Chat에서 단일 또는 다중 공식 에이전트 선택 실행
- LangGraph 기반 planner, router, worker, synthesizer 런타임
- SSE 실행 이벤트 스트리밍, `AgentRun`, `AgentRunStep`, trace 저장
- FastAPI, React, PostgreSQL/pgvector, Docker Compose 기반 self-host 구조

따라서 제품 한 줄 정의는 다음이 가장 정확하다.

> 조직 내부의 프롬프트 기반 업무 에이전트를 만들고 승인하며, 공식 에이전트 카탈로그와 선택형 멀티에이전트 실행을 운영하는 self-host Agent Studio & Agent Hub.

## 비교 축

| 비교 축 | 이 프로젝트에서 중요한 이유 |
| --- | --- |
| 에이전트 저작 UX | 사용자가 직접 업무용 에이전트를 만들 수 있어야 한다. |
| 공식화/거버넌스 | 아무 에이전트나 조직 전체에 노출되면 안 된다. |
| 멀티에이전트 오케스트레이션 | 사용자가 선택한 여러 에이전트를 planner/router/worker/synthesizer로 실행한다. |
| RAG/도구/MCP/커넥터 | 업무 지식과 외부 작업 실행 역량을 결정한다. |
| Observability/trace/eval | 실행 품질, 비용, 실패 원인, 승인 품질을 운영자가 추적해야 한다. |
| 배포/보안/엔터프라이즈 준비도 | 사내망, 권한, secret, 감사, 백업, 확장성이 중요하다. |

## 제품별 비교

| 제품/프로젝트 | 분류 | 비슷한 점 | 이 프로젝트가 더 나은 지점 | 상대적으로 약한 지점 |
| --- | --- | --- | --- | --- |
| [Dify](https://docs.dify.ai/en/use-dify/getting-started/introduction) | 오픈소스 agentic workflow/LLMOps 플랫폼 | 시각적 앱/에이전트 빌더, 도구, 지식 베이스, self-host, workspace/role 기반 팀 운영 | 공식 에이전트 승인/반려/게시 흐름과 사용자가 선택한 다중 공식 에이전트 실행이 더 명시적 | Dify는 시각적 workflow, 앱 배포, RAG/knowledge pipeline, 플러그인, 팀 기능이 훨씬 성숙 |
| [Flowise](https://docs.flowiseai.com/) | 오픈소스 low-code AI agent/workflow 빌더 | Assistant, Chatflow, Agentflow로 단일/멀티에이전트와 복잡한 workflow를 만들 수 있음. tracing, evaluation, HITL, MCP도 지원 | 코드 구조가 작고, 사내 공식 Agent Hub/승인 워크플로우에 초점이 선명함 | Flowise는 시각적 빌더, branching/looping/routing, 100개 이상 integration, air-gapped 옵션, visual debugging이 강함 |
| [Langflow](https://docs.langflow.org/) | 오픈소스 Python 기반 시각적 AI 앱 프레임워크 | 컴포넌트 기반 flow, agent, MCP client/server, API 서빙, custom component | Agent Catalog, publish review, audit trail, 선택형 멀티에이전트 chat UI가 제품 요구사항에 직접 들어 있음 | Langflow는 프로토타이핑과 컴포넌트 조립 속도가 빠르고, MCP/flow 배포 경험이 더 성숙 |
| [Open WebUI](https://docs.openwebui.com/features/) | 오픈소스 팀용 AI 인터페이스 | 모델에 시스템 프롬프트, 지식, 도구를 묶어 특화 agent처럼 사용. RAG, RBAC, knowledge, tool 지원 | 단순 모델 wrapper가 아니라 공식 에이전트 생명주기와 LangGraph 다중 에이전트 합성을 내장 | Open WebUI는 범용 채팅 표면, 모델/지식/도구 관리, 권한 관리, 사용자 친화성이 매우 강함 |
| [AutoGen Studio](https://microsoft.github.io/autogen/0.5.4/user-guide/autogenstudio-user-guide/index.html) | 오픈소스/연구 기반 low-code 멀티에이전트 프로토타이핑 UI | agent team, tools, model, termination condition을 조합해 멀티에이전트 workflow를 빠르게 실험 | 프로덕션형 사내 승인/게시/권한/trace 저장 제품으로 이어지는 구조가 더 직접적 | AutoGen Studio는 멀티에이전트 team builder와 debugging/profiling 실험에 강함. 단, 공식 문서상 production-ready 앱은 아님 |
| [CrewAI](https://docs.crewai.com/en/introduction) | 오픈소스 멀티에이전트 프레임워크/엔터프라이즈 제품 | Crews와 Flows로 자율 agent 협업과 상태 있는 workflow를 구성 | 비개발자용 Agent Studio/Hub와 관리자 공개 프로세스가 기본 제품 흐름에 포함됨 | CrewAI는 개발자 중심의 production-ready multi-agent SDK, flows, memory, knowledge, guardrails, observability가 더 깊음 |
| [LangGraph Platform / LangSmith](https://docs.langchain.com/langsmith/deployments) | agent 배포/관측/평가 플랫폼 | LangGraph agent server, deployment, observability, evaluation과 직접 관련 | 특정 조직의 agent authoring, catalog, approval UI를 직접 구현해 커스터마이징 가능 | LangSmith/LangGraph Platform은 trace/evaluation/deployment 운영 성숙도가 높고, self-host enterprise 옵션도 제공 |
| [n8n](https://docs.n8n.io/) | fair-code workflow automation + AI | API/앱 연결, 자동화, AI Agent node, self-host, business process automation | 자연어 질문에 여러 공식 agent를 배정하고 synthesize하는 제품 경험이 더 agent-centric | n8n은 수많은 앱/API 커넥터와 결정론적 workflow 자동화가 강함. 반복 업무 자동화에는 n8n이 더 적합 |
| [Microsoft Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/sec-gov-phase2) | 상용 enterprise agent builder/governance | agent 생성, 환경 분리, IT 승인, ALM, DLP/connector 정책, 모니터링 | Microsoft 생태계 밖에서 사내 정책에 맞춘 self-host 코드 자산으로 운영 가능 | Copilot Studio는 M365/Power Platform 보안, 커넥터, 관리 센터, governance, publishing 통제가 압도적으로 강함 |
| [Zapier Agents](https://help.zapier.com/hc/en-us/articles/24393442652557-Build-an-agent-in-Zapier-Agents) | 상용 AI automation agent | Zapier의 수천 개 앱을 이용해 업무 자동화 agent를 만들 수 있음 | 폐쇄망/self-host와 내부 승인형 official agent catalog에 유리 | Zapier는 앱 생태계와 빠른 자동화가 강함. 코드/데이터/런타임 통제권은 제한적 |
| [IBM watsonx Orchestrate](https://www.ibm.com/docs/en/watsonx/watson-orchestrate/base?topic=getting-started-watson-orchestrate) | 상용 enterprise agent orchestration | no-code agent builder, agent catalog, collaborative agents/tools, production deployment | 작은 팀이 직접 통제 가능한 오픈 코드베이스로 빠르게 내부 정책화 가능 | IBM은 엔터프라이즈 보안, 통합, 카탈로그, 운영, multi-agent control plane이 강함 |

## 현재 프로젝트의 장점

### 1. 공식 에이전트 운영 흐름이 선명하다

대부분의 오픈소스 AI 빌더는 "만들고 실행하기"에 강하지만, "조직에 공식 배포하기"는 약하거나 유료/엔터프라이즈 기능으로 간다. 이 프로젝트는 처음부터 개인 에이전트, 공개 요청, guardrail, 관리자 승인, 공식 게시, 비활성화, 버전 관리를 핵심 도메인으로 둔다.

이 점은 사내 AI 도입에서 중요하다. 실제 조직에서는 좋은 프롬프트보다 "누가 만들었는가", "누가 승인했는가", "어떤 버전이 배포되었는가", "문제 발생 시 즉시 내릴 수 있는가"가 운영 리스크를 좌우한다.

### 2. 선택형 멀티에이전트 실행이 제품 경험에 녹아 있다

LangGraph나 CrewAI처럼 개발자가 agent graph를 만드는 방식이 아니라, 사용자가 Agent Hub/Chat에서 공식 에이전트를 고르고, 런타임이 선택된 에이전트 범위 안에서 planner/router/worker/synthesizer를 실행한다.

이 구조의 장점은 다음과 같다.

- 사용자가 실행 후보를 명시하므로 통제 가능성이 높다.
- Router가 선택 범위 밖의 에이전트를 호출하지 못하게 만들 수 있다.
- 에이전트별 결과와 최종 합성 결과를 trace로 남기기 좋다.
- 단일 에이전트 실행과 멀티에이전트 실행을 같은 API 흐름에서 다룰 수 있다.

### 3. 작은 self-host 스택이라 커스터마이징이 쉽다

FastAPI, React, PostgreSQL/pgvector, Docker Compose 중심이라 Dify나 대형 상용 플랫폼보다 제품 내부를 바꾸기 쉽다. 사내 정책, 한국어 UI, 승인 기준, 감사 로그 포맷, 로컬 LLM, OpenAI-compatible endpoint 같은 요구에 맞춰 수정하기 좋다.

### 4. trace 중심 운영 관점이 초기에 들어가 있다

`AgentRun`, `AgentRunStep`, SSE 이벤트, guardrail 결과, tool selection, runtime setting을 저장하는 방향은 MVP치고 좋은 출발점이다. 단순 "답변 UI"를 넘어 운영자가 실패 원인과 비용, latency, 에이전트별 품질을 볼 수 있는 기반이 된다.

### 5. FakeLLM 기반 로컬 검증이 가능하다

실제 API key 없이 agent 생성, 승인, 실행, trace 흐름을 검증할 수 있는 것은 개발/데모/테스트 측면에서 큰 장점이다. 외부 SaaS 의존 없이 기능 수용 기준을 반복 검증할 수 있다.

## 현재 프로젝트의 단점과 리스크

### 1. 경쟁 제품 대비 빌더 UX가 단순하다

Dify, Flowise, Langflow는 시각적 workflow, 노드 기반 편집, 다양한 템플릿과 컴포넌트가 강하다. 이 프로젝트의 Agent Studio는 사내 프롬프트/문서/도구 등록에는 적합하지만, 복잡한 분기/루프/조건/외부 API 연결을 직접 구성하려는 사용자는 답답할 수 있다.

권장 방향:

- 범용 노코드 workflow builder로 경쟁하려 하지 않는다.
- "승인형 사내 agent catalog"와 "선택형 멀티에이전트 실행"을 차별점으로 유지한다.
- 복잡한 결정론적 workflow는 n8n 같은 외부 도구를 tool로 연결하는 방향이 더 현실적이다.

### 2. RAG와 문서 처리 깊이가 아직 얕다

현재는 md/txt와 pgvector 기반 검색이 중심이다. 실제 업무 문서는 PDF, 표, 이미지, 엑셀, 권한이 섞인 문서, 오래된 문서, 중복 문서가 많다. Dify, Open WebUI, Langflow 계열은 knowledge/RAG 경험이 더 성숙하다.

권장 방향:

- PDF/Office 파싱은 후속 phase로 분리한다.
- chunk preview, 검색 테스트, citation, 원문 근거 표시를 우선 강화한다.
- vector search만 고집하지 말고 BM25/grep/metadata filter와 hybrid retrieval을 검토한다.

### 3. 멀티에이전트는 비용과 지연시간이 늘기 쉽다

Planner, router, 여러 worker, synthesizer를 거치면 단일 agent보다 토큰과 latency가 늘어난다. 질문이 단순할 때도 여러 agent를 실행하면 UX가 나빠질 수 있다.

권장 방향:

- 선택 agent가 1개면 single_worker로 빠르게 처리한다.
- planner 결과에 `rejected_agents`와 이유를 저장해 오라우팅을 운영자가 볼 수 있게 한다.
- agent card에 `selection_hints`, `anti_triggers`를 두고 라우팅 품질을 개선한다.
- 에이전트 수, 토큰, 실행시간 limit을 운영 정책으로 노출한다.

### 4. 승인 품질이 관리자 역량에 의존한다

승인 workflow가 있어도 관리자가 프롬프트, 도구, 문서, 모델 설정을 충분히 검토하지 않으면 위험한 에이전트가 공식화될 수 있다. Copilot Studio나 IBM 같은 상용 제품은 DLP, connector policy, environment policy, admin center가 강하다.

권장 방향:

- publish request 화면에 자동 체크리스트를 둔다.
- prompt/description mismatch, tool risk, private data exposure, document scope, model setting risk를 점수화한다.
- 승인 전/후 회귀 테스트 질문 세트를 실행해 guardrail 결과와 함께 저장한다.

### 5. 도구 실행과 MCP 확장은 보안 비용이 크다

관리자 등록 Python script tool은 강력하지만, 잘못 설계하면 서버 권한, secret, 파일 접근, 네트워크 접근 리스크가 생긴다. Flowise, Langflow, Open WebUI도 custom code와 MCP를 다루지만, 그만큼 운영 보안이 중요해진다.

권장 방향:

- tool 실행 sandbox, timeout, allowlist, secret masking, per-tool audit log를 명확히 한다.
- MCP server 관리는 MVP 후속으로 두되, 도입 시 server별 권한/승인/토큰 정책을 별도 도메인으로 둔다.
- 사용자가 직접 임의 코드를 등록하는 기능은 관리형 검토 없이 열지 않는다.

### 6. Observability가 아직 자체 구현 수준이다

LangSmith/LangGraph Platform, Flowise, CrewAI Enterprise 같은 도구는 trace, eval, deployment, monitoring이 성숙하다. 이 프로젝트는 DB에 trace를 저장하는 기반은 좋지만, 평가/비교/알림/비용 분석/분산 tracing은 더 필요하다.

권장 방향:

- run_id, user_id, agent_id, agent_version_id, model, token, latency, tool_call, guardrail 결과를 표준 trace schema로 유지한다.
- LangSmith, OpenTelemetry, Langfuse 같은 외부 observability 연동 가능성을 열어 둔다.
- "에이전트별 품질 회귀 테스트"를 Agent Studio 테스트 패널과 연결한다.

### 7. self-host는 통제권과 운영 부담을 함께 가져온다

상용 제품을 쓰면 인증, RBAC, SSO, DLP, backup, HA, secret 관리, 감사 연동을 상당 부분 맡길 수 있다. 이 프로젝트는 그 대신 코드를 직접 소유하지만, 운영 환경에 올릴수록 직접 책임져야 할 것이 많다.

권장 방향:

- MVP 공개 데모와 운영 배포 기준을 분리한다.
- 운영 배포 전에는 SSO/OAuth, RBAC, DB backup, secret manager, rate limit, queue, worker isolation, log retention 정책을 별도 체크리스트로 둔다.

## 어떤 상황에서 이 프로젝트가 더 적합한가

- 조직 내부에서 "공식 에이전트"와 "개인 에이전트"를 명확히 나눠야 한다.
- 사용자가 직접 만든 에이전트를 관리자 승인 후 전사에 배포해야 한다.
- 한국어 UI와 사내 업무 정책에 맞춘 커스터마이징이 중요하다.
- 특정 SaaS나 Microsoft/IBM/Zapier 생태계에 묶이고 싶지 않다.
- 여러 전문 에이전트를 사용자가 선택하고, 그 결과를 비교/통합해야 한다.
- LangGraph 기반 런타임을 직접 제어하고 trace를 내부 DB에 남기고 싶다.

## 경쟁 제품이 더 적합한 상황

- 빠르게 RAG 앱, 챗봇, workflow 앱을 만들어 배포해야 한다: Dify
- 복잡한 노드 기반 workflow와 다양한 AI 컴포넌트를 시각적으로 구성해야 한다: Flowise, Langflow
- 범용 사내 AI 채팅 포털과 모델/지식/도구 관리가 우선이다: Open WebUI
- 개발자가 production-grade 멀티에이전트 workflow를 코드로 깊게 제어해야 한다: CrewAI, LangGraph, AutoGen
- M365/Power Platform 안에서 보안, DLP, connector, admin approval, ALM을 써야 한다: Microsoft Copilot Studio
- 수많은 SaaS 앱 자동화와 이벤트 기반 업무 흐름이 핵심이다: Zapier Agents, n8n
- 대기업형 agent control plane, governance, catalog, 운영 지원이 필요하다: IBM watsonx Orchestrate

## 추천 전략

### 1. 포지셔닝을 좁게 잡는다

이 프로젝트는 "Dify 대체제"나 "Flowise 대체제"로 소개하면 불리하다. 더 정확한 메시지는 다음이다.

> 사내 사용자가 만든 업무 에이전트를 검토, 승인, 공식화하고, 선택된 공식 에이전트들을 LangGraph로 실행/추적하는 governed multi-agent catalog.

### 2. 시각적 빌더보다 승인/운영 품질을 먼저 강화한다

경쟁 제품의 visual builder를 따라가려면 비용이 크다. 현재 차별점은 운영 흐름이므로 다음 기능이 더 우선이다.

- publish request diff
- agent version 비교
- guardrail report
- approval checklist
- regression test questions
- run trace quality dashboard
- official agent kill switch

### 3. 도구와 workflow 자동화는 외부 제품과 연결한다

n8n, Zapier, 사내 API, MCP server는 경쟁자가 아니라 도구 공급원이 될 수 있다. 이 프로젝트는 "어떤 공식 agent가 어떤 tool을 써도 되는가"를 승인하고 추적하는 상위 거버넌스 레이어가 되는 편이 낫다.

### 4. RAG는 "정확한 근거 확인"부터 강화한다

고급 문서 파서보다 먼저 필요한 것은 운영자가 답변 근거를 검토할 수 있는 기능이다.

- 검색어/rewritten query
- 검색된 chunk
- similarity score
- 원문 파일/문단 링크
- 답변에 사용된 근거 여부
- 검색 실패 이유

### 5. 멀티에이전트 품질을 운영 지표로 관리한다

멀티에이전트가 항상 좋은 답을 보장하지 않는다. 따라서 아래 지표를 에이전트별/실행별로 남기는 것이 중요하다.

- planner가 선택/제외한 agent와 이유
- worker별 latency/token/cost
- synthesizer가 충돌을 발견했는지
- 단일 agent 대비 멀티 agent의 품질 차이
- 사용자 재시도율, 중단율, thumbs up/down

## 참고한 주요 자료

- 현재 프로젝트: [README.md](../README.md), [backend/README.md](../backend/README.md), [multi_agent_platform_requirements_professional_kr.txt](../multi_agent_platform_requirements_professional_kr.txt)
- Dify: [Introduction](https://docs.dify.ai/en/use-dify/getting-started/introduction), [Agent](https://docs.dify.ai/en/use-dify/build/agent), [Workspace overview](https://docs.dify.ai/en/use-dify/workspace/readme)
- Flowise: [Introduction](https://docs.flowiseai.com/)
- Langflow: [What is Langflow?](https://docs.langflow.org/)
- Open WebUI: [Features](https://docs.openwebui.com/features/), [Models](https://docs.openwebui.com/features/workspace/models/), [Permissions](https://docs.openwebui.com/features/rbac/permissions)
- AutoGen Studio: [AutoGen Studio docs](https://microsoft.github.io/autogen/0.5.4/user-guide/autogenstudio-user-guide/index.html)
- CrewAI: [Introduction](https://docs.crewai.com/en/introduction)
- LangGraph/LangSmith: [LangSmith Deployment](https://docs.langchain.com/langsmith/deployments), [Self-hosted LangSmith](https://docs.langchain.com/langgraph-platform/self-hosted)
- n8n: [n8n Docs](https://docs.n8n.io/), [Understand AI agents](https://docs.n8n.io/advanced-ai/examples/understand-agents/)
- Microsoft Copilot Studio: [Zoned governance strategy](https://learn.microsoft.com/en-us/microsoft-copilot-studio/guidance/sec-gov-phase2), [Security and governance](https://learn.microsoft.com/en-gb/microsoft-copilot-studio/security-and-governance)
- Zapier Agents: [Build an agent in Zapier Agents](https://help.zapier.com/hc/en-us/articles/24393442652557-Build-an-agent-in-Zapier-Agents)
- IBM watsonx Orchestrate: [Getting started](https://www.ibm.com/docs/en/watsonx/watson-orchestrate/base?topic=getting-started-watson-orchestrate)
