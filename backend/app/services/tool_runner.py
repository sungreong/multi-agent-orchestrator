from __future__ import annotations

import ast
import asyncio
import json
import sys
from dataclasses import dataclass
from datetime import timedelta
from time import perf_counter
from typing import Any

from app.services.tool_payload import build_tool_payload
from app.services.tool_script_policy import (
    FORBIDDEN_NAMES,
    RESERVED_TOOL_ARG_NAMES,
    SAFE_BUILTIN_NAMES,
    SAFE_PACKAGE_IMPORTS,
    ToolScriptError,
    available_tool_package_names,
    normalize_tool_package_names,
)
from app.services.tool_script_validator import ScriptValidator

__all__ = [
    "FORBIDDEN_NAMES",
    "SAFE_BUILTIN_NAMES",
    "SAFE_PACKAGE_IMPORTS",
    "OpenSandboxRunnerConfig",
    "ScriptToolRunner",
    "ToolScriptError",
    "available_tool_package_names",
    "normalize_tool_package_names",
]


@dataclass(frozen=True)
class OpenSandboxRunnerConfig:
    domain: str = "opensandbox-server:8090"
    protocol: str = "http"
    api_key: str = ""
    use_server_proxy: bool = True
    image: str = "multi-agent-tool-runtime:py312-stdlib"
    cpu: str = "500m"
    memory: str = "512Mi"
    timeout_pad_seconds: int = 10
    network_policy: str = "deny_all"


WRAPPER = r"""
import json
import datetime as _datetime_module
import decimal as _decimal_module
import math as _math_module
import re as _re_module
import statistics as _statistics_module
import sys
import traceback
import builtins as _builtins_module
from typing import Any, Literal

SAFE_BUILTINS = {
    "abs": abs,
    "all": all,
    "any": any,
    "bool": bool,
    "dict": dict,
    "enumerate": enumerate,
    "float": float,
    "int": int,
    "len": len,
    "list": list,
    "max": max,
    "min": min,
    "range": range,
    "round": round,
    "set": set,
    "sorted": sorted,
    "str": str,
    "sum": sum,
    "tuple": tuple,
}

class _SafeModule:
    def __init__(self, **attrs):
        self.__dict__.update(attrs)

def tool(*decorator_args, **decorator_kwargs):
    if decorator_args and callable(decorator_args[0]) and len(decorator_args) == 1 and not decorator_kwargs:
        return decorator_args[0]

    def decorate(func):
        return func

    return decorate

_LANGCHAIN_TOOLS_MODULE = _SafeModule(tool=tool)
_LANGCHAIN_MODULE = _SafeModule(tools=_LANGCHAIN_TOOLS_MODULE)

def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level != 0:
        raise ImportError("Relative imports are not allowed in tool scripts")
    allowed_packages = set(globals.get("__allowed_packages__", [])) if globals else set()
    root_name = name.split(".", 1)[0]
    if name in ("langchain", "langchain_core"):
        return _LANGCHAIN_MODULE
    if name in ("langchain.tools", "langchain_core.tools"):
        return _LANGCHAIN_TOOLS_MODULE
    if name == "typing":
        return _SafeModule(Any=Any, Literal=Literal)
    if name == "__future__":
        return _SafeModule(annotations=True)
    safe_modules = {
        "datetime": _datetime_module,
        "decimal": _decimal_module,
        "json": json,
        "math": _math_module,
        "re": _re_module,
        "statistics": _statistics_module,
    }
    if name in safe_modules and name in allowed_packages:
        return safe_modules[name]
    if name in allowed_packages or root_name in allowed_packages:
        return _builtins_module.__import__(name, globals, locals, fromlist, level)
    raise ImportError("Import is not available in the tool runtime package catalog: " + name)

SAFE_BUILTINS["__import__"] = safe_import

def read_input_payload():
    if len(sys.argv) >= 2:
        with open(sys.argv[1], "r", encoding="utf-8") as input_file:
            return json.loads(input_file.read())
    return json.loads(sys.stdin.read())

def write_output_payload(payload):
    text = json.dumps(payload, ensure_ascii=False)
    if len(sys.argv) >= 3:
        with open(sys.argv[2], "w", encoding="utf-8") as output_file:
            output_file.write(text)
    else:
        print(text)

try:
    incoming = read_input_payload()
    namespace = {
        "__builtins__": SAFE_BUILTINS,
        "__allowed_packages__": incoming.get("package_names", []),
        "tool": tool,
        "Any": Any,
        "Literal": Literal,
    }
    exec(compile(incoming["script_code"], "<admin_tool>", "exec"), namespace)
    entrypoint = incoming["entrypoint"]
    fn = namespace.get(entrypoint["function_name"])
    if not callable(fn):
        raise RuntimeError("Tool script entrypoint was not found")
    payload = incoming["payload"]
    if entrypoint["mode"] == "legacy_payload":
        result = fn(payload)
    else:
        kwargs = {}
        missing = []
        for parameter in entrypoint["parameters"]:
            name = parameter["name"]
            if name in payload:
                kwargs[name] = payload[name]
            elif parameter["required"]:
                missing.append(name)
        if missing:
            raise RuntimeError("Missing required tool arguments: " + ", ".join(missing))
        result = fn(**kwargs)
    write_output_payload({"ok": True, "result": result})
except Exception as exc:
    write_output_payload({"ok": False, "error": str(exc), "trace": traceback.format_exc(limit=2)})
"""


class LocalSubprocessBackend:
    async def run(
        self,
        *,
        body: str,
        timeout_seconds: int,
        max_output_chars: int,
    ) -> dict[str, Any]:
        started = perf_counter()
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            "-c",
            WRAPPER,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout, stderr = await asyncio.wait_for(
                process.communicate(body.encode("utf-8")),
                timeout=timeout_seconds,
            )
        except TimeoutError:
            process.kill()
            await process.communicate()
            elapsed_ms = int((perf_counter() - started) * 1000)
            return _backend_result(
                {"ok": False, "result": None, "error": "tool_timeout", "elapsed_ms": elapsed_ms},
                "local",
                {"timeout_seconds": timeout_seconds},
            )

        elapsed_ms = int((perf_counter() - started) * 1000)
        stderr_text = stderr.decode("utf-8", errors="replace")[:max_output_chars] if stderr else ""
        text = stdout.decode("utf-8", errors="replace")[:max_output_chars]
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            return _backend_result(
                {"ok": False, "result": None, "error": stderr_text or text, "elapsed_ms": elapsed_ms},
                "local",
                {"timeout_seconds": timeout_seconds},
            )
        parsed["elapsed_ms"] = elapsed_ms
        metadata = {"timeout_seconds": timeout_seconds}
        if stderr_text:
            metadata["stderr"] = stderr_text
        return _backend_result(parsed, "local", metadata)


class OpenSandboxBackend:
    async def run(
        self,
        *,
        body: str,
        timeout_seconds: int,
        max_output_chars: int,
        config: OpenSandboxRunnerConfig,
    ) -> dict[str, Any]:
        started = perf_counter()
        if not config.api_key.strip():
            return _backend_result(
                {
                    "ok": False,
                    "result": None,
                    "error": "sandbox_unavailable: OPEN_SANDBOX_API_KEY is required",
                    "elapsed_ms": 0,
                },
                "opensandbox",
                _opensandbox_metadata(config),
            )
        try:
            from opensandbox.config import ConnectionConfig
            from opensandbox.models.filesystem import WriteEntry
            from opensandbox.models.sandboxes import NetworkPolicy
            from opensandbox.sandbox import Sandbox
        except Exception as exc:
            return _backend_result(
                {
                    "ok": False,
                    "result": None,
                    "error": f"sandbox_unavailable: opensandbox SDK is not installed ({exc})",
                    "elapsed_ms": 0,
                },
                "opensandbox",
                _opensandbox_metadata(config),
            )

        sandbox = None
        metadata = _opensandbox_metadata(config)
        command_timeout = max(1, timeout_seconds + max(0, config.timeout_pad_seconds))
        request_timeout = max(command_timeout + 120, 60)
        sandbox_timeout = max(command_timeout + 30, 60)
        effective_use_server_proxy = config.use_server_proxy or config.network_policy == "deny_all"
        metadata["effective_use_server_proxy"] = effective_use_server_proxy
        try:
            connection = ConnectionConfig(
                api_key=config.api_key,
                domain=config.domain,
                protocol=config.protocol,
                request_timeout=timedelta(seconds=request_timeout),
                use_server_proxy=effective_use_server_proxy,
            )
            policy = (
                NetworkPolicy(defaultAction="deny", egress=[])
                if config.network_policy == "deny_all"
                else None
            )
            create_error = None
            for attempt in range(1, 6):
                try:
                    sandbox = await Sandbox.create(
                        config.image,
                        connection_config=connection,
                        timeout=timedelta(seconds=sandbox_timeout),
                        entrypoint=["tail", "-f", "/dev/null"],
                        resource={"cpu": config.cpu, "memory": config.memory},
                        env={},
                        metadata={"component": "multi_agent_platform_tool"},
                        network_policy=policy,
                        ready_timeout=timedelta(seconds=request_timeout),
                    )
                    metadata["create_attempts"] = attempt
                    break
                except Exception as exc:
                    create_error = exc
                    if attempt == 5 or not _is_retryable_sandbox_create_error(exc):
                        raise
                    await asyncio.sleep(min(2 * attempt, 5))
            if sandbox is None:
                raise create_error or RuntimeError("Sandbox creation failed")
            metadata["sandbox_id"] = str(getattr(sandbox, "id", "") or "")
            input_path = "/tmp/tool_runner_input.json"
            wrapper_path = "/tmp/tool_runner_wrapper.py"
            result_path = "/tmp/tool_runner_result.json"
            await sandbox.files.write_files(
                [
                    WriteEntry(path=input_path, data=body, mode=644),
                    WriteEntry(path=wrapper_path, data=WRAPPER, mode=644),
                ]
            )
            command = f"python -I {wrapper_path} {input_path} {result_path}"
            execution = await asyncio.wait_for(
                sandbox.commands.run(command),
                timeout=command_timeout,
            )
            metadata["command_status"] = str(getattr(execution, "status", "") or "")
            exit_code = _execution_exit_code(execution)
            if exit_code is not None:
                metadata["exit_code"] = exit_code
            if exit_code not in (None, 0):
                elapsed_ms = int((perf_counter() - started) * 1000)
                stderr_text = _execution_stream_text(execution, "stderr")[:max_output_chars]
                stdout_text = _execution_stream_text(execution, "stdout")[:max_output_chars]
                reason = stderr_text or stdout_text or f"exit_code={exit_code}"
                return _backend_result(
                    {
                        "ok": False,
                        "result": None,
                        "error": f"sandbox_execution_error: {reason}",
                        "elapsed_ms": elapsed_ms,
                    },
                    "opensandbox",
                    metadata,
                )
            try:
                result_text = await sandbox.files.read_file(result_path)
            except Exception as exc:
                elapsed_ms = int((perf_counter() - started) * 1000)
                return _backend_result(
                    {
                        "ok": False,
                        "result": None,
                        "error": f"sandbox_execution_error: result file was not produced ({exc})",
                        "elapsed_ms": elapsed_ms,
                    },
                    "opensandbox",
                    metadata,
                )
            if not isinstance(result_text, str):
                result_text = str(result_text)
            text = result_text[:max_output_chars]
            parsed = json.loads(text)
            parsed["elapsed_ms"] = int((perf_counter() - started) * 1000)
            return _backend_result(parsed, "opensandbox", metadata)
        except TimeoutError:
            elapsed_ms = int((perf_counter() - started) * 1000)
            return _backend_result(
                {
                    "ok": False,
                    "result": None,
                    "error": "sandbox_timeout",
                    "elapsed_ms": elapsed_ms,
                },
                "opensandbox",
                metadata,
            )
        except json.JSONDecodeError as exc:
            elapsed_ms = int((perf_counter() - started) * 1000)
            return _backend_result(
                {
                    "ok": False,
                    "result": None,
                    "error": f"sandbox_execution_error: invalid result json ({exc})",
                    "elapsed_ms": elapsed_ms,
                },
                "opensandbox",
                metadata,
            )
        except Exception as exc:
            elapsed_ms = int((perf_counter() - started) * 1000)
            return _backend_result(
                {
                    "ok": False,
                    "result": None,
                    "error": f"sandbox_unavailable: {exc}",
                    "elapsed_ms": elapsed_ms,
                },
                "opensandbox",
                metadata,
            )
        finally:
            if sandbox is not None:
                try:
                    await sandbox.kill()
                except Exception:
                    pass
                try:
                    await sandbox.close()
                except Exception:
                    pass


class ScriptToolRunner:
    @staticmethod
    def validate(script_code: str, package_names: list[str] | None = None) -> None:
        ScriptToolRunner.inspect(script_code, package_names=package_names)

    @staticmethod
    def inspect(script_code: str, package_names: list[str] | None = None) -> dict[str, Any]:
        tree = ast.parse(script_code)
        normalized_packages = normalize_tool_package_names(package_names or [])
        ScriptValidator(normalized_packages).visit(tree)
        function_nodes = [node for node in tree.body if isinstance(node, ast.FunctionDef)]
        async_nodes = [node for node in tree.body if isinstance(node, ast.AsyncFunctionDef)]
        if async_nodes:
            raise ToolScriptError("Async tool functions are not supported in the sandbox")

        run_node = next((node for node in function_nodes if node.name == "run"), None)
        if run_node is not None:
            details = ScriptToolRunner._inspect_legacy_run(run_node)
        else:
            tool_node = ScriptToolRunner._select_structured_tool(function_nodes)
            details = ScriptToolRunner._inspect_structured_tool(tool_node)
        details.update(
            {
                "line_count": len(script_code.splitlines()),
                "function_count": len(function_nodes),
                "package_names": normalized_packages,
            }
        )
        return details

    @staticmethod
    def _inspect_legacy_run(run_node: ast.FunctionDef) -> dict[str, Any]:
        args = run_node.args
        positional_args = [*args.posonlyargs, *args.args]
        if len(positional_args) != 1 or positional_args[0].arg != "payload" or args.vararg or args.kwarg:
            raise ToolScriptError("Tool entrypoint must be exactly run(payload)")
        return {
            "mode": "legacy_payload",
            "entrypoint": "run(payload)",
            "tool_name": "run",
            "description": ast.get_docstring(run_node) or "",
            "input_schema_json": {},
            "has_docstring": bool(ast.get_docstring(run_node)),
            "entrypoint_spec": {
                "mode": "legacy_payload",
                "function_name": "run",
                "parameters": [{"name": "payload", "required": True}],
            },
        }

    @staticmethod
    def _select_structured_tool(function_nodes: list[ast.FunctionDef]) -> ast.FunctionDef:
        decorated = [node for node in function_nodes if _has_tool_decorator(node)]
        if len(decorated) == 1:
            return decorated[0]
        if len(decorated) > 1:
            raise ToolScriptError("Tool script must expose exactly one @tool-decorated function")
        public_nodes = [node for node in function_nodes if not node.name.startswith("_")]
        if len(public_nodes) == 1:
            return public_nodes[0]
        raise ToolScriptError("Tool script must define run(payload) or one @tool-style function")

    @staticmethod
    def _inspect_structured_tool(tool_node: ast.FunctionDef) -> dict[str, Any]:
        args = tool_node.args
        if args.posonlyargs or args.vararg or args.kwarg:
            raise ToolScriptError("Structured tool functions must use named parameters only")
        parameters = [*args.args, *args.kwonlyargs]
        if not parameters:
            raise ToolScriptError("Structured tool functions must define at least one parameter")
        default_values = _parameter_defaults(args)
        docstring = ast.get_docstring(tool_node) or ""
        arg_descriptions = _arg_descriptions(docstring)
        schema_properties: dict[str, Any] = {}
        required_names: list[str] = []
        parameter_specs: list[dict[str, Any]] = []
        for parameter in parameters:
            name = parameter.arg
            if name in RESERVED_TOOL_ARG_NAMES:
                raise ToolScriptError(f"'{name}' is reserved by LangChain and cannot be a tool argument")
            if parameter.annotation is None:
                raise ToolScriptError(f"Tool argument '{name}' must have a type annotation")
            schema = _annotation_to_schema(parameter.annotation)
            description = arg_descriptions.get(name, "")
            if description:
                schema["description"] = description
            required = name not in default_values
            if required:
                required_names.append(name)
            else:
                schema["default"] = default_values[name]
            schema_properties[name] = schema
            parameter_specs.append({"name": name, "required": required})
        schema_json: dict[str, Any] = {"type": "object", "properties": schema_properties}
        if required_names:
            schema_json["required"] = required_names
        display_params = ", ".join(
            f"{item.arg}: {_annotation_text(item.annotation)}" for item in parameters
        )
        tool_name, description = _tool_metadata(tool_node, docstring)
        return {
            "mode": "structured_kwargs",
            "entrypoint": f"{tool_node.name}({display_params})",
            "tool_name": tool_name,
            "description": description,
            "input_schema_json": schema_json,
            "has_docstring": bool(docstring),
            "entrypoint_spec": {
                "mode": "structured_kwargs",
                "function_name": tool_node.name,
                "parameters": parameter_specs,
            },
        }

    async def run(
        self,
        *,
        script_code: str,
        payload: dict[str, Any],
        timeout_seconds: int,
        max_output_chars: int,
        package_names: list[str] | None = None,
        execution_backend: str = "local",
        opensandbox_config: OpenSandboxRunnerConfig | None = None,
    ) -> dict[str, Any]:
        normalized_packages = normalize_tool_package_names(package_names or [])
        details = self.inspect(script_code, package_names=normalized_packages)
        runtime_package_names = available_tool_package_names()
        runtime_payload = _payload_for_entrypoint(payload, details)
        body = json.dumps(
            {
                "script_code": script_code,
                "payload": runtime_payload,
                "entrypoint": details["entrypoint_spec"],
                "package_names": runtime_package_names,
            },
            ensure_ascii=False,
        )
        backend = _normalize_execution_backend(execution_backend)
        if backend == "opensandbox":
            return await OpenSandboxBackend().run(
                body=body,
                timeout_seconds=timeout_seconds,
                max_output_chars=max_output_chars,
                config=opensandbox_config or OpenSandboxRunnerConfig(),
            )
        return await LocalSubprocessBackend().run(
            body=body,
            timeout_seconds=timeout_seconds,
            max_output_chars=max_output_chars,
        )


def _has_tool_decorator(node: ast.FunctionDef) -> bool:
    return any(_decorator_name(decorator) == "tool" for decorator in node.decorator_list)


def _decorator_name(node: ast.expr) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Call):
        return _decorator_name(node.func)
    if isinstance(node, ast.Attribute):
        return node.attr
    return ""


def _tool_metadata(node: ast.FunctionDef, docstring: str) -> tuple[str, str]:
    tool_name = node.name
    description = docstring.strip()
    for decorator in node.decorator_list:
        if _decorator_name(decorator) != "tool" or not isinstance(decorator, ast.Call):
            continue
        if decorator.args and isinstance(decorator.args[0], ast.Constant) and isinstance(decorator.args[0].value, str):
            tool_name = decorator.args[0].value
        for keyword in decorator.keywords:
            if keyword.arg == "description" and isinstance(keyword.value, ast.Constant) and isinstance(keyword.value.value, str):
                description = keyword.value.value
            if keyword.arg == "name" and isinstance(keyword.value, ast.Constant) and isinstance(keyword.value.value, str):
                tool_name = keyword.value.value
    return tool_name, description


def _parameter_defaults(args: ast.arguments) -> dict[str, Any]:
    defaults: dict[str, Any] = {}
    positional = list(args.args)
    if args.defaults:
        for parameter, default_node in zip(positional[-len(args.defaults):], args.defaults, strict=False):
            defaults[parameter.arg] = _literal_default(parameter.arg, default_node)
    for parameter, default_node in zip(args.kwonlyargs, args.kw_defaults, strict=False):
        if default_node is not None:
            defaults[parameter.arg] = _literal_default(parameter.arg, default_node)
    return defaults


def _literal_default(name: str, node: ast.expr) -> Any:
    try:
        value = ast.literal_eval(node)
    except (ValueError, SyntaxError) as exc:
        raise ToolScriptError(f"Default value for tool argument '{name}' must be JSON-serializable") from exc
    try:
        json.dumps(value)
    except TypeError as exc:
        raise ToolScriptError(f"Default value for tool argument '{name}' must be JSON-serializable") from exc
    return value


def _arg_descriptions(docstring: str) -> dict[str, str]:
    descriptions: dict[str, str] = {}
    in_args = False
    current_name = ""
    for raw_line in docstring.splitlines():
        line = raw_line.strip()
        lower = line.lower()
        if lower in {"args:", "arguments:", "parameters:"}:
            in_args = True
            current_name = ""
            continue
        if in_args and lower.endswith(":") and not line.startswith((" ", "\t")):
            break
        if not in_args or not line:
            continue
        if ":" in line:
            name, description = line.split(":", 1)
            name = name.strip()
            if name.isidentifier():
                descriptions[name] = description.strip()
                current_name = name
                continue
        if current_name:
            descriptions[current_name] = f"{descriptions[current_name]} {line}".strip()
    return descriptions


def _annotation_text(node: ast.expr | None) -> str:
    if node is None:
        return "Any"
    return ast.unparse(node)


def _annotation_to_schema(node: ast.expr) -> dict[str, Any]:
    text = _annotation_text(node)
    if isinstance(node, ast.Name):
        return _schema_for_type_name(node.id)
    if isinstance(node, ast.Constant):
        if node.value is None:
            return {"type": "null"}
        return _schema_for_type_name(str(node.value))
    if isinstance(node, ast.Subscript):
        base = _annotation_text(node.value)
        if base in {"list", "List", "Sequence", "set", "tuple"}:
            return {"type": "array"}
        if base in {"dict", "Dict", "Mapping"}:
            return {"type": "object"}
        if base == "Literal":
            values = _literal_values(node.slice)
            schema: dict[str, Any] = {"enum": values}
            value_type = _common_json_type(values)
            if value_type:
                schema["type"] = value_type
            return schema
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return _union_schema(node)
    if text in {"Any", "typing.Any"}:
        return {}
    raise ToolScriptError(f"Unsupported tool argument annotation: {text}")


def _schema_for_type_name(type_name: str) -> dict[str, Any]:
    mapping = {
        "str": {"type": "string"},
        "int": {"type": "integer"},
        "float": {"type": "number"},
        "bool": {"type": "boolean"},
        "dict": {"type": "object"},
        "list": {"type": "array"},
        "set": {"type": "array"},
        "tuple": {"type": "array"},
        "Any": {},
    }
    if type_name not in mapping:
        raise ToolScriptError(f"Unsupported tool argument annotation: {type_name}")
    return dict(mapping[type_name])


def _literal_values(node: ast.expr) -> list[Any]:
    items = node.elts if isinstance(node, ast.Tuple) else [node]
    values = []
    for item in items:
        try:
            values.append(ast.literal_eval(item))
        except (ValueError, SyntaxError) as exc:
            raise ToolScriptError("Literal annotations must contain JSON values") from exc
    return values


def _common_json_type(values: list[Any]) -> str:
    if not values:
        return ""
    types = {type(value) for value in values}
    if types == {str}:
        return "string"
    if types == {int}:
        return "integer"
    if types <= {int, float}:
        return "number"
    if types == {bool}:
        return "boolean"
    return ""


def _union_schema(node: ast.BinOp) -> dict[str, Any]:
    options = _flatten_union(node)
    non_null_options = [
        option for option in options if not (isinstance(option, ast.Constant) and option.value is None)
    ]
    if len(non_null_options) == 1:
        return _annotation_to_schema(non_null_options[0])
    return {"anyOf": [_annotation_to_schema(option) for option in options]}


def _flatten_union(node: ast.expr) -> list[ast.expr]:
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        return [*_flatten_union(node.left), *_flatten_union(node.right)]
    return [node]


def _normalize_execution_backend(value: str) -> str:
    backend = str(value or "local").strip().lower()
    if backend in {"local", "opensandbox"}:
        return backend
    return "local"


def _opensandbox_metadata(config: OpenSandboxRunnerConfig) -> dict[str, Any]:
    return {
        "backend": "opensandbox",
        "image": config.image,
        "resource": {"cpu": config.cpu, "memory": config.memory},
        "network_policy": config.network_policy,
        "timeout_pad_seconds": config.timeout_pad_seconds,
        "use_server_proxy": config.use_server_proxy,
    }


def _execution_exit_code(execution: Any) -> int | None:
    for attr in ("exit_code", "exitCode", "code"):
        value = getattr(execution, attr, None)
        if isinstance(value, int):
            return value
    return None


def _execution_stream_text(execution: Any, stream_name: str) -> str:
    logs = getattr(execution, "logs", None)
    stream = getattr(logs, stream_name, None)
    if stream is None:
        return ""
    chunks = []
    for item in stream:
        chunks.append(str(getattr(item, "text", item)))
    return "".join(chunks)


def _is_retryable_sandbox_create_error(exc: Exception) -> bool:
    message = str(exc).lower()
    return "ports are not available" in message or "forbidden by its access permissions" in message


def _backend_result(
    result: dict[str, Any],
    backend: str,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    normalized = dict(result)
    normalized.setdefault("result", None)
    normalized.setdefault("error", "")
    normalized.setdefault("elapsed_ms", 0)
    normalized["execution_backend"] = backend
    runtime_metadata = {"backend": backend, **(metadata or {})}
    normalized["runtime_metadata"] = runtime_metadata
    return normalized


def _payload_for_entrypoint(payload: dict[str, Any], details: dict[str, Any]) -> dict[str, Any]:
    if details.get("mode") != "structured_kwargs":
        return payload
    runtime_payload = build_tool_payload(
        input_message=_input_message_from_payload(payload),
        agent_name=str(payload.get("agent_name") or ""),
        tool_name=str(payload.get("tool_name") or details.get("tool_name") or ""),
        input_schema_json=details.get("input_schema_json"),
    )
    runtime_payload.update(payload)
    return runtime_payload


def _input_message_from_payload(payload: dict[str, Any]) -> str:
    for key in ("input_message", "input", "text", "query", "expression", "items", "rows"):
        value = payload.get(key)
        if isinstance(value, str):
            return value
    return ""
