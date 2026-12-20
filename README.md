# Multi-Agent Orchestrator

![Multi-Agent Orchestrator — 문서, 채팅, 도구와 검토를 연결하는 에이전트 허브](docs/multi-agent-orchestrator.png)

여러 AI 에이전트를 만들고, 검토하고, 공개하고, 실행 결과를 추적하기 위한 멀티 에이전트 운영 플랫폼입니다.

이 프로젝트의 목적은 단순한 챗봇 데모를 넘어서, 팀이나 조직 안에서 사용할 수 있는 에이전트 운영 흐름을 MVP 수준으로 검증하는 것입니다. 사용자는 업무 목적에 맞는 에이전트를 직접 만들 수 있고, 운영자와 관리자는 에이전트의 프롬프트, 도구, 지식 문서, 실행 설정을 검토한 뒤 공식 에이전트로 공개할 수 있습니다. 공개된 에이전트는 채팅 화면에서 하나 또는 여러 개를 선택해 실행할 수 있으며, LangGraph 기반 런타임이 요청을 분석하고 필요한 에이전트에게 작업을 나눈 뒤 최종 답변을 합성합니다.

기본 설정은 `FakeLLM`으로 동작합니다. 실제 API Key 없이도 에이전트 생성, 승인, 실행, 추적 흐름을 끝까지 확인할 수 있도록 구성되어 있습니다.

## 화면 미리보기

공개 README에 들어가는 이미지는 깨끗한 임시 DB에서 다시 캡처했습니다. 기본/샘플 에이전트나 로컬 개발용 에이전트 데이터는 포함하지 않습니다.

### Agent Hub

공식 에이전트를 탐색하고 선택하는 화면입니다. 새 환경에서는 공식 에이전트가 자동 생성되지 않습니다.

![Agent Hub](docs/screenshots/01-hub.png)

### Agent Studio

에이전트 초안, 배포 예정, 운영 중, 비활성 항목을 분리해서 관리하는 화면입니다.

![Agent Studio](docs/screenshots/02-studio.png)

### Multi-Agent Chat

사용자가 공식 에이전트를 선택한 뒤 단일 또는 멀티 에이전트 실행을 시작하는 화면입니다.

![Multi-Agent Chat](docs/screenshots/03-chat.png)

### Admin Governance

운영 상태, 사용자, 도구, 모델, 공식 에이전트, 배포 검토를 관리하는 콘솔입니다.

![Admin Governance](docs/screenshots/04-admin-user-management.png)

### Admin Tools

관리자가 에이전트에 연결할 Python script tool을 등록하고 관리하는 화면입니다.

![Admin Tools](docs/screenshots/05-admin-tools.png)

## 왜 만들었나

AI 에이전트를 실제 업무에 쓰려면 "잘 답하는 프롬프트"만으로는 부족합니다. 누가 에이전트를 만들었는지, 어떤 버전이 배포되었는지, 어떤 도구와 문서를 사용할 수 있는지, 실행 결과를 어떻게 추적할 수 있는지가 함께 관리되어야 합니다.

이 프로젝트는 그 흐름을 하나의 플랫폼으로 묶어 검증합니다.

- 개인이 에이전트를 만들고 테스트한다.
- 관리자가 검토 후 공식 에이전트로 공개한다.
- 사용자는 승인된 에이전트만 선택해 실행한다.
- 하나의 질문을 여러 에이전트가 나누어 처리할 수 있다.
- 실행 과정과 결과를 trace로 남겨 운영자가 확인할 수 있다.
- 실제 LLM Key 없이도 로컬에서 전체 흐름을 재현할 수 있다.

## 주요 기능

- Agent Studio에서 개인 에이전트 생성 및 초안 관리
- 시스템 프롬프트, 설명, 모델 설정, 도구, 지식 문서 등록
- 에이전트 초안 테스트 및 공개 요청
- 관리자 검토, 승인, 반려, 게시, 비활성화
- Agent Hub에서 공식 에이전트 탐색
- Chat에서 단일 에이전트 또는 여러 에이전트 선택 실행
- LangGraph 기반 planner, worker, synthesizer 실행 흐름
- 관리자 등록 Python script tool 연결
- 에이전트별 `md`, `txt`, 직접 입력 지식 문서 관리
- PostgreSQL + pgvector 기반 에이전트 범위 RAG 검색
- SSE 기반 실행 이벤트 스트리밍
- 실행 trace, 세션 기록, 런타임 설정 관리
- 사용자, 모델 프로필, 도구, 도움말 가이드 관리

## 기본 흐름

1. 사용자가 Agent Studio에서 에이전트 초안을 만듭니다.
2. 프롬프트, 설명, 모델, 도구, 지식 문서를 설정합니다.
3. 초안을 테스트한 뒤 운영 버전과의 차이를 확인하고 변경 사유와 함께 배포를 요청합니다. 요청자는 Agent Studio의 배포 예정 항목에서 제출 당시의 변경점을 다시 확인할 수 있습니다.
4. 요청자와 다른 활성 관리자가 관리자 화면에서 변경점과 guardrail 결과를 검토하고 승인하거나 반려합니다. 검토 중 운영 버전이 바뀌면 기존 요청을 정리하고 다시 요청해야 합니다.
5. 승인된 에이전트는 Agent Hub에 공식 에이전트로 노출됩니다.
6. 사용자는 Chat에서 하나 이상의 공식 에이전트를 선택합니다.
7. 백엔드는 공개 버전, 프롬프트 자산, 도구, 모델 설정을 해석합니다.
8. 런타임은 단일 에이전트 또는 멀티 에이전트 모드로 실행합니다.
9. UI는 진행 이벤트를 스트리밍하고 실행 결과와 trace를 저장합니다.
10. 채팅에서 선택한 에이전트의 배포 상태를 30초마다 확인합니다. 업데이트는 다음 질문부터 적용합니다. 운영이 중단되면 기존 대화를 유지한 채 다른 에이전트를 선택하거나 작성 중인 질문으로 새 대화를 시작할 수 있습니다.

관리자의 신규 등록, 기본 데이터의 에이전트 생성, 비활성 에이전트의 운영 재개도 승인 대상입니다. 기본 관리자 계정이 요청한 건은 두 번째 활성 관리자가 있어야 승인할 수 있습니다.

## 구조

```txt
frontend/          React + Vite 프론트엔드
backend/           FastAPI API 서버, SQLAlchemy 모델, Alembic 마이그레이션
backend/app/
  agent_runtime/   LangGraph 런타임, planner, worker, synthesizer, tool 실행
  api/             HTTP API route
  services/        Agent, Run, Tool, RAG, User, Setting 도메인 서비스
  models/          데이터베이스 모델
gateway/           production-style compose용 Nginx gateway
docs/              공개 문서
```

서비스 구성:

```txt
Browser
  -> frontend
  -> backend-api
  -> agent-runtime
  -> postgres + pgvector
```

## 기술 스택

- Frontend: React, TypeScript, Vite, Tailwind CSS, TanStack Query, Zustand
- Backend: FastAPI, Pydantic, SQLAlchemy, Alembic
- Runtime: LangGraph, LangChain 호환 LLM client
- Database: PostgreSQL 16, pgvector
- Infra: Docker Compose, Nginx gateway
- Test: pytest, Vitest

## 빠른 실행

필요한 도구:

- Docker Desktop
- Git

로컬 개발 스택 실행:

```powershell
Copy-Item .env.example .env
docker compose up --build
```

접속 주소:

- Frontend: http://localhost:15173
- Backend API: http://localhost:8000
- API Docs: http://localhost:8000/docs

기본 `.env.example`은 아래 설정을 사용합니다.

```txt
LLM_PROVIDER=fake
```

따라서 OpenAI, Anthropic, Gemini, OpenAI-compatible API Key가 없어도 기본 흐름을 실행할 수 있습니다.

백그라운드 실행과 로그 확인은 다음 명령을 사용합니다.

```powershell
docker compose up --build -d
docker compose logs -f
```

## 기본 계정

현재 MVP는 로컬 검증을 위한 mock login 흐름을 사용합니다.

- 일반 사용자: `user@example.com`
- 관리자: `admin@example.com`

Mock Login 화면에서 원하는 역할을 선택해 테스트할 수 있습니다.

## 실제 LLM Provider 사용

`.env.example`을 `.env`로 복사한 뒤 사용할 provider와 key를 설정합니다.

```txt
LLM_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4o-mini
```

지원하는 provider 설정:

- OpenAI
- Anthropic
- Gemini
- OpenAI-compatible endpoint
- vLLM 등 OpenAI-compatible local endpoint

`.env` 파일은 Git에 올리지 않습니다. 이 저장소는 로컬 환경 파일, 로컬 DB, 생성 산출물, key material이 Git에 포함되지 않도록 설정되어 있습니다.

## Production-Style Compose

Nginx gateway를 포함한 구성으로 실행하려면 아래 명령을 사용합니다.

```powershell
Copy-Item .env.example .env
# `.env`의 JWT_SECRET, INTERNAL_SERVICE_TOKEN, POSTGRES_PASSWORD,
# DATABASE_URL을 각각 운영용 임의 값으로 변경합니다.
docker compose -f docker-compose.prod.yml up --build
```

접속 주소:

- Gateway: http://localhost:8080

Production Compose는 `ENVIRONMENT=production`으로 실행되며 기본 JWT/내부 토큰과 예시 DB 비밀번호를 거부합니다. 운영 secret은 Git, Docker 이미지, 프런트엔드 환경파일에 저장하지 말고 배포 환경의 secret manager 또는 보호된 환경 변수로만 주입하세요.

## 로컬 개발

Backend:

```powershell
cd backend
python -m pytest
```

Frontend:

```powershell
cd frontend
npm install
npm test
npm run build
```

## 주요 API

채팅 실행의 주요 endpoint:

```txt
POST /api/chat/runs/stream
```

프론트엔드는 선택된 공식 에이전트 ID를 백엔드로 전달합니다. 백엔드는 해당 에이전트의 공개 버전, 프롬프트 자산, 연결 도구, 모델 설정, 런타임 설정을 해석한 뒤 agent-runtime 서비스로 실행 payload를 전달합니다.

## 공개 저장소 정책

이 저장소에는 공개 배포에 필요한 서비스 코드와 문서만 포함합니다.

- 기본/샘플 에이전트 데이터는 포함하지 않습니다.
- 로컬 개발용 에이전트, 내부 기록, 개인 작업 파일은 Git에 포함하지 않습니다.
- `.env`, 로컬 DB, prompt storage, 실행 산출물은 Git에서 제외합니다.
- 공개용 스크린샷만 `docs/screenshots/`에 포함하고, 로컬/비공개 캡처는 별도 ignore 대상에 둡니다.
- 공개용 환경 변수 예시는 `.env.example`에만 둡니다.
- 실제 API Key, 내부 업무 문서, 개인 에이전트 prompt는 커밋하지 않습니다.

새 환경에서 기본 에이전트가 생성되더라도 승인 전에는 Agent Hub에 공개되지 않습니다.

### 공개 Push 전 확인

`main`에 올리기 전에는 아래 순서로 스테이징 대상을 확인합니다. `.env`, 하위 `.env`, 로컬 DB·prompt storage·실행 산출물·개인 에이전트 작업 메타데이터는 `.gitignore`와 각 Docker build context의 `.dockerignore`에서 제외됩니다.

```powershell
git status --short
git add -n .                 # 실제로 추가될 파일만 미리 확인
git add .
git diff --cached --check    # 공백 오류와 충돌 표식 확인
git diff --cached --name-only
```

`git diff --cached`에서 API key, access token, private key, 고객·사용자 데이터, 운영용 `.env` 파일이 보이면 즉시 `git restore --staged <file>`로 스테이징을 해제하고 해당 파일을 ignore 처리합니다. 실제 운영 secret은 저장소나 Docker 이미지가 아니라 배포 환경의 secret manager 또는 보호된 환경 변수로만 전달합니다.

## MVP 범위

- RAG는 에이전트 문서 범위에서 pgvector cosine search로 동작합니다.
- Tool calling은 관리자 등록 Python script tool 중심입니다.
- 임의 graph editor는 포함하지 않습니다.
- MCP server 관리 기능은 포함하지 않습니다.
- 실제 LLM Key는 선택 사항이며, `FakeLLM`으로 로컬 전체 흐름을 검증할 수 있습니다.
