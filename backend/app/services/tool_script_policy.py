from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from functools import lru_cache


class ToolScriptError(ValueError):
    def __init__(
        self,
        message: str,
        *,
        source: str = "tool-contract",
        code: str = "tool.contract",
        line: int | None = None,
        column: int | None = None,
        end_line: int | None = None,
        end_column: int | None = None,
    ) -> None:
        super().__init__(message)
        self.source = source
        self.code = code
        self.line = line
        self.column = column
        self.end_line = end_line
        self.end_column = end_column


FORBIDDEN_NAMES = {
    "__import__",
    "compile",
    "eval",
    "exec",
    "globals",
    "locals",
    "open",
    "print",
}
FORBIDDEN_CALL_NAMES = {*FORBIDDEN_NAMES, "input"}
RESERVED_TOOL_ARG_NAMES = {"config", "runtime"}
ALLOWED_IMPORTS = {
    "__future__": {"annotations"},
    "langchain": {"tools"},
    "langchain.tools": {"tool"},
    "langchain_core": {"tools"},
    "langchain_core.tools": {"tool"},
    "typing": {"Any", "Literal"},
}
ALLOWED_MODULE_IMPORTS = {"langchain", "langchain.tools", "langchain_core", "langchain_core.tools"}
SAFE_PACKAGE_IMPORTS = {
    "datetime",
    "decimal",
    "json",
    "math",
    "re",
    "statistics",
}
TOOL_RUNTIME_PACKAGE_CANDIDATES = {
    *ALLOWED_MODULE_IMPORTS,
    *SAFE_PACKAGE_IMPORTS,
    "dateutil",
    "httpx",
    "numpy",
    "pandas",
    "pydantic",
    "requests",
    "typing",
}
BLOCKED_PACKAGE_IMPORTS = {
    "app",
    "builtins",
    "ctypes",
    "importlib",
    "inspect",
    "io",
    "os",
    "pathlib",
    "pickle",
    "shutil",
    "socket",
    "subprocess",
    "sys",
    "tempfile",
}
PACKAGE_NAME_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$")

SAFE_BUILTIN_NAMES = [
    "abs",
    "all",
    "any",
    "bool",
    "dict",
    "enumerate",
    "float",
    "int",
    "len",
    "list",
    "max",
    "min",
    "range",
    "round",
    "set",
    "sorted",
    "str",
    "sum",
    "tuple",
]


def normalize_tool_package_names(package_names: list[str]) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for raw_name in package_names:
        name = str(raw_name or "").strip()
        if not name or name in seen:
            continue
        if not is_allowed_package_name(name):
            raise ToolScriptError(f"Unsupported Python package for tool sandbox: {name}")
        normalized.append(name)
        seen.add(name)
    return normalized


def is_allowed_package_name(name: str) -> bool:
    if not PACKAGE_NAME_PATTERN.fullmatch(name):
        return False
    root = root_package_name(name)
    if root.startswith("_") or root in BLOCKED_PACKAGE_IMPORTS:
        return False
    return True


def package_name_matches(import_name: str, package_names: set[str]) -> bool:
    if import_name in package_names:
        return True
    root = root_package_name(import_name)
    return root in package_names


def root_package_name(name: str) -> str:
    return str(name or "").split(".", 1)[0]


@lru_cache(maxsize=1)
def available_tool_package_names() -> list[str]:
    isolated_names = _available_tool_package_names_in_isolated_python()
    if isolated_names:
        return isolated_names
    return sorted(
        name
        for name in TOOL_RUNTIME_PACKAGE_CANDIDATES
        if is_allowed_package_name(name) and _is_importable_module(name)
    )


def _available_tool_package_names_in_isolated_python() -> list[str]:
    code = f"""
import importlib.util
import json
import re

safe = {sorted(SAFE_PACKAGE_IMPORTS)!r}
allowed = {sorted(ALLOWED_MODULE_IMPORTS)!r}
blocked = {sorted(BLOCKED_PACKAGE_IMPORTS)!r}
runtime_candidates = {sorted(TOOL_RUNTIME_PACKAGE_CANDIDATES)!r}
pattern = re.compile({PACKAGE_NAME_PATTERN.pattern!r})
names = set(runtime_candidates) | set(safe) | set(allowed)

def ok(name):
    root = str(name or "").split(".", 1)[0]
    if not pattern.fullmatch(str(name or "")):
        return False
    if root.startswith("_") or root in blocked:
        return False
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False

print(json.dumps(sorted(name for name in names if ok(name))))
"""
    try:
        completed = subprocess.run(
            [sys.executable, "-c", code],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if completed.returncode != 0 or not completed.stdout.strip():
        return []
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError:
        return []
    if not isinstance(payload, list):
        return []
    return [str(item) for item in payload if is_allowed_package_name(str(item))]


def _is_importable_module(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False
