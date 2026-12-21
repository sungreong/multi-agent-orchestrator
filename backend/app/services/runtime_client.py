from __future__ import annotations

from collections.abc import AsyncGenerator

import httpx

from app.core.config import get_settings
from app.schemas.runtime import RuntimeRunRequest


class RuntimeClient:
    def __init__(self) -> None:
        self.settings = get_settings()

    async def stream_run(self, payload: RuntimeRunRequest) -> AsyncGenerator[bytes, None]:
        headers = {"X-Internal-Token": self.settings.internal_service_token}
        url = f"{self.settings.runtime_base_url}/internal/runs/{payload.run_id}/stream"
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=8.0)) as client:
            async with client.stream("POST", url, json=payload.model_dump(), headers=headers) as response:
                response.raise_for_status()
                async for chunk in response.aiter_bytes():
                    yield chunk
