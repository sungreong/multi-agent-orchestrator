from app.models.agent import AgentVersion, PromptAsset
from app.services.prompt_compile_service import PromptCompileService


def test_compile_prompt_includes_assets_in_order() -> None:
    version = AgentVersion(system_prompt="Base prompt")
    version.prompt_assets = [
        PromptAsset(file_name="b.md", file_type="md", content_text="Second", checksum="b", file_size=6, sort_order=2),
        PromptAsset(file_name="a.md", file_type="md", content_text="First", checksum="a", file_size=5, sort_order=1),
    ]
    compiled = PromptCompileService().compile(version)
    assert "Base prompt" in compiled
    assert compiled.index("First") < compiled.index("Second")
