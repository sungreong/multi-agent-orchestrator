from __future__ import annotations

import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.help_guide import HelpGuide
from app.models.user import User
from app.schemas.help_guide import HelpGuideUpdate
from app.services.audit_service import write_audit

GUIDE_KEY_PATTERN = re.compile(r"^[a-z0-9_.-]{3,120}$")

DEFAULT_HELP_GUIDES = [
    {
        "guide_key": "studio.agent.template",
        "surface": "studio",
        "category": "새 작성",
        "title": "시작 템플릿",
        "body": "에이전트 목적에 가까운 템플릿을 고르면 이름, 설명, 지시문, 대표 질문이 먼저 채워집니다. 템플릿은 초안의 출발점일 뿐이며 생성 전에 모두 수정할 수 있습니다.",
        "examples_json": ["업무 Q&A: 사내 기준을 근거로 답변", "문서 검색: 첨부 문서에서 출처와 함께 답변"],
    },
    {
        "guide_key": "studio.agent.name",
        "surface": "studio",
        "category": "기본 정보",
        "title": "에이전트 이름",
        "body": "Hub와 채팅 선택 화면에 보이는 이름입니다. 사용자가 언제 이 에이전트를 골라야 하는지 바로 알 수 있게 업무 대상과 역할을 함께 적으세요.",
        "examples_json": ["계산 에이전트", "문서 작성 에이전트", "사내 정책 질의응답 에이전트"],
    },
    {
        "guide_key": "studio.agent.description",
        "surface": "studio",
        "category": "기본 정보",
        "title": "에이전트 설명",
        "body": "Hub와 Chat 목록에 보이고, 멀티에이전트 플래너가 어떤 에이전트를 호출할지 판단할 때 우선 참고하는 설명입니다. 사용해야 하는 질문 유형, 다루는 업무 범위, 호출하지 말아야 할 요청을 구체적으로 적으세요.",
        "examples_json": [
            "정책 절차, 승인 상태, 검토 마감 질문에 답합니다. 계산 요청에는 사용하지 않습니다.",
            "명시적인 숫자 계산, 산식 검산, 합계/비율 산출이 필요한 질문에만 사용합니다.",
        ],
    },
    {
        "guide_key": "studio.agent.prompt",
        "surface": "studio",
        "category": "지시문",
        "title": "에이전트 지시문",
        "body": "역할, 답변 언어, 근거 사용 방식, 모를 때의 행동을 순서대로 적습니다. 금지사항보다 실제로 해야 할 행동을 구체적으로 쓰면 테스트가 쉬워집니다.",
        "examples_json": ["답변은 한국어로 작성합니다.", "첨부 문서나 툴 결과를 먼저 확인한 뒤 답변합니다.", "근거가 부족하면 필요한 정보를 한 가지 질문합니다."],
    },
    {
        "guide_key": "studio.agent.examples",
        "surface": "studio",
        "category": "배포",
        "title": "대표 예시 질문",
        "body": "배포 검토자가 실제 사용 장면을 확인하고 Hub 사용자가 에이전트 용도를 이해할 수 있게 돕는 질문입니다. 최소 1개, 최대 3개까지 등록합니다.",
        "examples_json": ["이 업무 요청을 어떤 절차로 처리하면 돼?", "첨부 문서 기준으로 핵심 내용을 요약해줘."],
    },
    {
        "guide_key": "studio.agent.model",
        "surface": "studio",
        "category": "런타임",
        "title": "운영 모델",
        "body": "Admin Models에 등록된 활성 chat 모델만 선택할 수 있습니다. Provider를 바꾸면 해당 Provider에 등록된 모델만 표시되며, 온도와 최대 토큰은 필요할 때만 펼쳐 조정합니다.",
        "examples_json": ["정확성이 중요하면 낮은 온도를 사용", "긴 보고서 초안은 최대 토큰을 넉넉히 설정"],
    },
    {
        "guide_key": "studio.agent.tools",
        "surface": "studio",
        "category": "툴",
        "title": "연결 툴",
        "body": "에이전트가 계산, 문서 검색, 표 변환 같은 작업을 직접 수행해야 할 때만 연결합니다. 너무 많은 툴을 붙이면 테스트와 배포 검토가 어려워질 수 있습니다.",
        "examples_json": ["계산 요청: 내장 계산기", "문서 근거 답변: RAG 검색 툴"],
    },
    {
        "guide_key": "studio.agent.documents",
        "surface": "studio",
        "category": "문서",
        "title": "문서와 RAG",
        "body": "에이전트가 참고해야 할 업무 지식, 정책, 예시 답변을 문서로 붙입니다. RAG 문서는 검색 대상으로 색인되고, 프롬프트 문서는 답변 지시와 함께 직접 전달됩니다.",
        "examples_json": ["정책 전문은 RAG 문서", "짧은 답변 규칙은 프롬프트 문서"],
    },
    {
        "guide_key": "studio.agent.test",
        "surface": "studio",
        "category": "검증",
        "title": "초안 테스트",
        "body": "배포 요청 전 대표 질문과 예외 질문을 실행해 응답, 사용 모델, 툴 호출 로그를 확인합니다. 실패한 테스트는 지시문, 문서, 툴 연결을 수정하는 근거로 남깁니다.",
        "examples_json": ["정상 질문 1개", "문서에 없는 질문 1개", "툴이 필요한 질문 1개"],
    },
]


class HelpGuideService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_guides(self, *, active_only: bool = False) -> list[HelpGuide]:
        stmt = select(HelpGuide).order_by(HelpGuide.surface, HelpGuide.category, HelpGuide.guide_key)
        if active_only:
            stmt = stmt.where(HelpGuide.status == "active")
        return list((await self.session.scalars(stmt)).all())

    async def update_guide(
        self,
        admin: User,
        guide_key: str,
        payload: HelpGuideUpdate,
        request_id: str,
    ) -> HelpGuide:
        if admin.role != "admin":
            raise ApiError("forbidden", "Admin role required", status.HTTP_403_FORBIDDEN)
        if not GUIDE_KEY_PATTERN.fullmatch(guide_key):
            raise ApiError("invalid_help_guide", "Invalid help guide key")
        guide = await self.session.get(HelpGuide, guide_key)
        if guide is None:
            raise ApiError("not_found", "Help guide not found", status.HTTP_404_NOT_FOUND)
        before = self.snapshot(guide)
        updates = payload.model_dump(exclude_unset=True)
        for field, value in updates.items():
            setattr(guide, field, value)
        guide.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="help_guide.updated",
            entity_type="help_guide",
            entity_id=guide.guide_key,
            request_id=request_id,
            metadata={"before": before, "after": self.snapshot(guide), "changed_fields": sorted(updates.keys())},
        )
        await self.session.commit()
        await self.session.refresh(guide)
        return guide

    @staticmethod
    def snapshot(guide: HelpGuide) -> dict:
        return {
            "guide_key": guide.guide_key,
            "surface": guide.surface,
            "category": guide.category,
            "title": guide.title,
            "body": guide.body,
            "examples_json": guide.examples_json,
            "status": guide.status,
        }


async def seed_help_guides(session: AsyncSession, admin: User) -> None:
    for item in DEFAULT_HELP_GUIDES:
        guide = await session.get(HelpGuide, item["guide_key"])
        if guide is None:
            session.add(
                HelpGuide(
                    guide_key=item["guide_key"],
                    surface=item["surface"],
                    category=item["category"],
                    title=item["title"],
                    body=item["body"],
                    examples_json=item["examples_json"],
                    status="active",
                    updated_by_user_id=admin.id,
                )
            )
    await session.flush()
