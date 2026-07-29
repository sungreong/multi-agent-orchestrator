# ADR 0001: Tool Version 테이블 도입 보류

## 상태

Accepted

## 배경

현재 MVP는 관리자 Python tool을 `tools.version_number`로 관리하고, 실행 시점에는
`agent_run_agents.snapshot_json`에 agent, tool, model 파라미터를 함께 저장한다.
따라서 운영자는 과거 실행이 어떤 tool version과 어떤 model 설정으로 수행되었는지
trace에서 확인할 수 있다.

## 결정

별도 `tool_versions` 테이블은 지금 도입하지 않는다.
현재 단계에서는 `tools.version_number`와 run snapshot을 공식 감사 기준으로 사용한다.

## 이유

- 실행 당시 tool/model/agent 설정은 이미 run snapshot에 고정 저장된다.
- 지금 `tool_versions`를 추가하면 `tools`와 `tool_versions` 중 무엇이 source of truth인지 재정의해야 한다.
- 관리자 CRUD, 에이전트 tool 연결, publish, disable/delete 의미가 모두 복잡해진다.
- MVP 요구사항의 핵심은 운영 승인과 실행 추적이며, tool rollback이나 version pinning은 아직 명시 요구가 아니다.

## 재검토 조건

다음 요구가 실제로 필요해지면 `tool_versions` 테이블을 도입한다.

- 특정 에이전트 버전이 특정 tool version에 고정되어야 한다.
- tool 변경 후 이전 tool version으로 롤백해야 한다.
- 과거 실행을 당시 tool 코드로 재실행해야 한다.
- tool 변경 승인 workflow가 별도로 필요해진다.

## 현재 검증 기준

- tool 수정 후 기존 run snapshot은 바뀌지 않아야 한다.
- trace에는 tool version, script hash, model provider/name, temperature, max tokens가 남아야 한다.
- 감사 로그에는 tool 변경 전후와 `changed_fields`가 남아야 한다.
