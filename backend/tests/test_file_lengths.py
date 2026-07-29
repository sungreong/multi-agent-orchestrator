from pathlib import Path

LINE_LIMIT = 1000
LINE_LIMIT_EXEMPTIONS = {
    "history.md",
}


def source_root() -> Path:
    current = Path(__file__).resolve()
    candidates = [current.parents[1], current.parents[2]]
    for candidate in candidates:
        if (candidate / "AGENTS.md").exists() and (candidate / "backend").exists():
            return candidate
    for candidate in candidates:
        if (candidate / "pyproject.toml").exists() and (candidate / "app").exists():
            return candidate
    return current.parents[1]


def test_source_files_stay_under_1000_lines() -> None:
    root = source_root()
    ignored = {".agents", ".git", ".venv", "node_modules", "__pycache__", "dist"}
    checked_suffixes = {".py", ".ts", ".tsx", ".css", ".yml", ".yaml", ".md"}
    offenders: list[str] = []
    for path in root.rglob("*"):
        if any(part in ignored for part in path.parts):
            continue
        relative_path = path.relative_to(root).as_posix()
        if relative_path in LINE_LIMIT_EXEMPTIONS:
            continue
        if path.is_file() and path.suffix in checked_suffixes:
            line_count = len(path.read_text(encoding="utf-8").splitlines())
            if line_count > LINE_LIMIT:
                offenders.append(f"{relative_path}:{line_count}")
    assert offenders == []
