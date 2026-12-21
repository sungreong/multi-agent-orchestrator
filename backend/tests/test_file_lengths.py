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
    for directory, subdirs, files in root.walk():
        subdirs[:] = [name for name in subdirs if name not in ignored]
        if directory == root / ".claude" / "skills":
            # Only WinCMux-managed external skills are outside the project source limit.
            subdirs[:] = [
                name for name in subdirs
                if not (directory / name / ".wincmux-skill.json").is_file()
            ]
        for name in files:
            path = directory / name
            if path.suffix not in checked_suffixes:
                continue
            relative_path = path.relative_to(root).as_posix()
            if relative_path in LINE_LIMIT_EXEMPTIONS:
                continue
            line_count = len(path.read_text(encoding="utf-8").splitlines())
            if line_count > LINE_LIMIT:
                offenders.append(f"{relative_path}:{line_count}")
    assert offenders == []
