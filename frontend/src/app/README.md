# 사용, 개발·테스트, 운영 관리, 시스템 관리

`App.tsx`는 로그인 계정별로 작업 영역을 구성하고 역할에 따라 2~4개 탭을 표시한다. 로그인 직후, 창 복귀 시와 30초마다 /api/auth/me에서 역할을 확인한다. `useWorkspaceRoute.ts`가 경로, 브라우저 이력과 화면 제목을 동기화한다.
`workspaceNavigation.ts`는 각 영역의 메뉴와 마지막으로 연 화면을 관리한다.
새 화면을 추가할 때 소속 영역의 페이지 타입과 메뉴를 함께 변경한다.

| 영역 | 화면과 상태 | 실행 요청 |
| --- | --- | --- |
| 사용 | `useOperations.tsx`가 채팅 세션, 이력, 새 대화, Hub 연결을 관리한다. | `runChatSession` → `/api/chat/runs/stream` |
| 개발·테스트 | `DevelopmentWorkspace.tsx`가 제작·배포, 팀 테스트와 초안 열기를 관리한다. | `runStudioTest` → `/api/studio/runs/stream` |
| 운영 관리 | 운영자와 관리자가 실행 현황, 배포 검토, 운영 이슈, 개발 요청, 공지를 관리한다. | `/api/admin/dashboard`, `/api/admin/publish-requests`, `/api/incidents` |
| 시스템 관리 | 관리자가 사용자 권한, 공식 에이전트, Hub, 도구, 모델, 설정과 도움말을 관리한다. | `/api/admin/*` |

## 주소와 권한

- 채팅과 Hub에서 신고한 운영 이슈는 `/issues`에서 신고자와 제작자가 확인한다. 운영자와 관리자는 `/admin/issues`에서 우선순위, 담당자, 내부 메모, 조치 이력을 관리한다. `/notices`에는 운영자와 관리자가 `/admin/notices`에서 별도로 작성한 공지만 표시한다.

- 공동 개발 게시판 `/studio/requests`에서 전체 공개, 내 요청, 관심 요청, 받은 문의를 구분하고, 운영자와 관리자는 `/admin/requests`에서 처리한다. [개발 요청 관리 절차](../../../docs/studio_user_requirements.md)를 참고한다.

- 기본 주소 `/`는 같은 브라우저와 계정에서 마지막으로 연 일반 메뉴를 복원한다. `workspace:last-page:<userId>`에는 채팅, Hub, 운영 이슈, 공지, 제작, 팀 테스트, 개발 게시판 경로만 기록한다. 저장된 경로가 없으면 채팅으로 시작한다.
- 메뉴 링크로 들어오면 로그인 후 해당 화면을 우선한다. 영역 탭과 메뉴 링크는 새 탭 열기와 주소 복사를 지원한다. Hub와 팀 테스트에 직접 들어가면 각각 채팅과 제작 화면의 최초 로딩을 미룬다.

- 채팅과 Hub는 `/chat`, `/hub`를 사용한다. 개발과 테스트는 `/studio`, `/studio/test`를 사용한다.
- 운영 관리 첫 화면은 `/admin`이다. `/admin/publish`에서 배포 검토, `/admin/users`에서 가입 요청을 처리한다. 권한이 없거나 경로가 잘못되면 `/chat`으로 이동한다.
- 직접 접속 시 게이트웨이는 API 외 경로를 `index.html`로 연결해야 한다. 현재 `gateway/nginx.conf`의 try_files가 처리한다.

- 사용·운영의 에이전트 선택은 `useSelectedAgentsStore`에 둔다. Studio의 버전 선택은 `StudioTeamTest` 내부에 둔다.
- 영역 이동 시 채팅과 Studio 패널을 유지한다. 새로고침하면 URL의 메뉴를 복원한다. 미저장 입력과 선택한 세부 항목은 URL에 기록하지 않는다. 관리자를 벗어나면 관리자 패널을 닫는다.
- 개발 영역으로 이동하는 동작은 콜백으로 전달한다. 관리자의 승인 알림은 `useAdminNotifications.ts`에 모여 있다.
- 메뉴 표시와 서버 권한 검사는 각각 동작한다. `api/workspaceRuns.ts`의 테스트 요청은 허용된 필드만 전송하며 서버는 테스트의 대화 세션 ID를 거부한다.

## 별도 앱으로 분리할 때

각 앱의 진입점에서 해당 영역의 화면과 상태만 연결하고 영역 전환 콜백을 앱 간 링크로 바꾼다.
현재 공유하는 로그인, React Query 캐시, SSE 전송, API 서버 및 외부 도구의 분리 범위는 따로 결정한다.
앱 간 이동이 전체 페이지 전환이 되면 메모리의 작성 내용이 사라지므로 임시 저장과 실행 중 요청 복원을 먼저 검증한다.

메뉴 전환은 `workspaceNavigation.test.ts`, 실행 요청 분리는 `../api/workspaceRuns.test.ts`, 서버의 초안 접근 및 세션 격리는 `backend/tests/test_studio_team.py`에서 검증한다.
