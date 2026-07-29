from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any


PYRIGHT_TIMEOUT_SECONDS = 12


def run_pyright_diagnostics(
    script_code: str,
    package_names: list[str] | None = None,
) -> list[dict[str, Any]]:
    if importlib.util.find_spec("pyright") is None:
        return []

    with tempfile.TemporaryDirectory(prefix="tool_pyright_") as temp_dir:
        root = Path(temp_dir)
        script_path = root / "admin_tool.py"
        config_path = root / "pyrightconfig.json"
        script_path.write_text(script_code, encoding="utf-8")
        config_path.write_text(json.dumps(_pyright_config(root), indent=2), encoding="utf-8")

        try:
            completed = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "pyright",
                    "--outputjson",
                    "--project",
                    str(config_path),
                    str(script_path),
                ],
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                timeout=PYRIGHT_TIMEOUT_SECONDS,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return [
                {
                    "severity": "warning",
                    "source": "pyright",
                    "code": "pyright.timeout",
                    "message": "Pyright 검사가 제한 시간 안에 끝나지 않았습니다.",
                }
            ]

    if not completed.stdout.strip():
        if completed.stderr.strip():
            return [_pyright_runtime_warning(completed.stderr)]
        return []
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError:
        output = completed.stderr or completed.stdout
        return [
            {
                "severity": "warning",
                "source": "pyright",
                "code": "pyright.output_parse_failed",
                "message": f"Pyright 진단 결과를 해석하지 못했습니다: {_first_line(output)}",
            }
        ]

    diagnostics: list[dict[str, Any]] = []
    selected_packages = {str(name).split(".", 1)[0] for name in package_names or []}
    shimmed_modules = _imported_langchain_shim_roots(script_code)
    for diagnostic in payload.get("generalDiagnostics", []):
        item = _format_pyright_diagnostic(diagnostic)
        if item is not None:
            if _is_selected_package_missing_import(item, selected_packages):
                continue
            if _is_langchain_shim_attribute_diagnostic(item, shimmed_modules):
                continue
            diagnostics.append(item)
    return diagnostics


def _pyright_config(root: Path) -> dict[str, Any]:
    return {
        "include": [str(root)],
        "typeCheckingMode": "basic",
        "pythonVersion": "3.12",
        "reportMissingTypeStubs": "none",
        "reportUnknownArgumentType": "none",
        "reportUnknownMemberType": "none",
        "reportUnknownParameterType": "none",
        "reportUnknownVariableType": "none",
        "reportUnusedCallResult": "none",
    }


def _pyright_runtime_warning(stderr: str) -> dict[str, Any]:
    return {
        "severity": "warning",
        "source": "pyright",
        "code": "pyright.unavailable",
        "message": f"Pyright 런타임을 실행하지 못했습니다: {_first_line(stderr)}",
    }


def _format_pyright_diagnostic(diagnostic: dict[str, Any]) -> dict[str, Any] | None:
    message = str(diagnostic.get("message") or "").strip()
    if not message:
        return None
    range_value = diagnostic.get("range") if isinstance(diagnostic.get("range"), dict) else {}
    start = range_value.get("start") if isinstance(range_value.get("start"), dict) else {}
    end = range_value.get("end") if isinstance(range_value.get("end"), dict) else {}
    return {
        "severity": _normalize_severity(diagnostic.get("severity")),
        "source": "pyright",
        "code": str(diagnostic.get("rule") or "pyright"),
        "message": message,
        "line": _one_based(start.get("line")),
        "column": _one_based(start.get("character")),
        "end_line": _one_based(end.get("line")),
        "end_column": _one_based(end.get("character")),
    }


def _normalize_severity(value: object) -> str:
    text = str(value or "").lower()
    return text if text in {"error", "warning", "info"} else "warning"


def _is_selected_package_missing_import(
    diagnostic: dict[str, Any],
    selected_packages: set[str],
) -> bool:
    if diagnostic.get("code") not in {"reportMissingImports", "reportMissingModuleSource"}:
        return False
    message = str(diagnostic.get("message") or "")
    return any(f'"{package_name}' in message for package_name in selected_packages)


def _imported_langchain_shim_roots(script_code: str) -> set[str]:
    try:
        tree = compile(script_code, "<admin_tool>", "exec", flags=0, dont_inherit=True, optimize=0)
    except SyntaxError:
        return set()
    names = set(tree.co_names)
    return {name for name in {"langchain", "langchain_core"} if name in names}


def _is_langchain_shim_attribute_diagnostic(
    diagnostic: dict[str, Any],
    shimmed_modules: set[str],
) -> bool:
    if diagnostic.get("code") != "reportAttributeAccessIssue":
        return False
    message = str(diagnostic.get("message") or "")
    return any(
        f'"tools" is not a known attribute of module "{module_name}"' in message
        for module_name in shimmed_modules
    )


def _one_based(value: object) -> int | None:
    return value + 1 if isinstance(value, int) else None


def _first_line(value: str) -> str:
    return next((line.strip() for line in value.splitlines() if line.strip()), "unknown error")[:240]
