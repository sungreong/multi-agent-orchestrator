from __future__ import annotations

from pathlib import Path
from uuid import uuid4

from app.core.config import get_settings
from app.models.agent import AgentVersion, PromptAsset


class PromptFileService:
    def __init__(self) -> None:
        self.settings = get_settings()
        self.root = Path(self.settings.file_storage_root).resolve()

    def preview(self, content: str) -> str:
        return content[: self.settings.prompt_preview_chars]

    def write_text(self, bucket: str, content: str, extension: str = "txt") -> tuple[str, str, str]:
        ref_id = str(uuid4())
        safe_extension = extension.lower().lstrip(".") or "txt"
        relative_path = f"{bucket}/{ref_id}.{safe_extension}"
        full_path = self._resolve(relative_path)
        full_path.parent.mkdir(parents=True, exist_ok=True)
        full_path.write_text(content, encoding="utf-8")
        return ref_id, relative_path, self.preview(content)

    def read_text(self, relative_path: str, fallback: str = "") -> str:
        if not relative_path:
            return fallback
        full_path = self._resolve(relative_path)
        if not full_path.exists():
            return fallback
        return full_path.read_text(encoding="utf-8")

    def read_version_system_prompt(self, version: AgentVersion) -> str:
        return self.read_text(version.system_prompt_path, version.system_prompt)

    def read_prompt_asset(self, asset: PromptAsset) -> str:
        return self.read_text(asset.content_path, asset.content_text)

    def _resolve(self, relative_path: str) -> Path:
        full_path = (self.root / relative_path).resolve()
        full_path.relative_to(self.root)
        return full_path
