from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.security import get_current_user
from app.models.user import User
from app.services.guardrail_service import GuardrailService

router = APIRouter(prefix="/api/guardrails", tags=["guardrails"])


@router.post("/evaluate")
async def evaluate_text(payload: dict, _user: User = Depends(get_current_user)) -> dict:
    result = GuardrailService().evaluate_text(str(payload.get("text", "")), target_type="ad_hoc")
    return {
        "risk_level": result.risk_level,
        "is_blocking": result.is_blocking,
        "issues": result.to_checks(),
    }
