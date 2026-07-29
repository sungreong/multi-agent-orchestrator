from __future__ import annotations

import ast

from app.services.tool_script_policy import (
    ALLOWED_IMPORTS,
    ALLOWED_MODULE_IMPORTS,
    FORBIDDEN_CALL_NAMES,
    FORBIDDEN_NAMES,
    SAFE_BUILTIN_NAMES,
    ToolScriptError,
    available_tool_package_names,
    normalize_tool_package_names,
    package_name_matches,
)


class ScriptValidator(ast.NodeVisitor):
    def __init__(self, package_names: list[str] | None = None) -> None:
        normalize_tool_package_names(package_names or [])
        self.package_names = set(available_tool_package_names())
        self.scopes: list[set[str]] = [set(SAFE_BUILTIN_NAMES) | {"tool", "Any", "Literal"}]

    def visit_Module(self, node: ast.Module) -> None:
        self.scopes[-1].update(_collect_bindings(node.body))
        self.generic_visit(node)

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            if alias.name in ALLOWED_MODULE_IMPORTS:
                continue
            if not package_name_matches(alias.name, self.package_names):
                raise ToolScriptError(
                    f"Import '{alias.name}' is not available in the tool runtime package catalog.",
                    line=node.lineno,
                    column=node.col_offset + 1,
                )
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        allowed_names = ALLOWED_IMPORTS.get(node.module or "")
        imported_names = {alias.name for alias in node.names}
        if allowed_names is not None and not imported_names - allowed_names:
            self.generic_visit(node)
            return
        if package_name_matches(node.module or "", self.package_names) and not any(
            name.startswith("__") for name in imported_names
        ):
            self.generic_visit(node)
            return
        if allowed_names is None or imported_names - allowed_names:
            raise ToolScriptError(
                f"Import '{node.module or ''}' is not available in the tool runtime package catalog.",
                line=node.lineno,
                column=node.col_offset + 1,
            )
        self.generic_visit(node)

    def visit_Name(self, node: ast.Name) -> None:
        if node.id.startswith("__") or node.id in FORBIDDEN_NAMES:
            raise ToolScriptError(f"Forbidden name in tool script: {node.id}")
        if isinstance(node.ctx, ast.Load) and not self._name_is_defined(node.id):
            self._raise_undefined_name(node)
        self.generic_visit(node)

    def visit_Attribute(self, node: ast.Attribute) -> None:
        if node.attr.startswith("__"):
            raise ToolScriptError("Dunder attribute access is not allowed in tool scripts")
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        if isinstance(node.func, ast.Name) and node.func.id in FORBIDDEN_CALL_NAMES:
            raise ToolScriptError(f"Forbidden call in tool script: {node.func.id}")
        self.generic_visit(node)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        if node.name.startswith("__") or node.name in FORBIDDEN_NAMES:
            raise ToolScriptError(f"Forbidden function name in tool script: {node.name}")
        self._visit_function_signature(node)

        parameters = {
            parameter.arg
            for parameter in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]
        }
        if node.args.vararg:
            parameters.add(node.args.vararg.arg)
        if node.args.kwarg:
            parameters.add(node.args.kwarg.arg)

        self.scopes.append(parameters | _collect_bindings(node.body))
        for statement in node.body:
            self.visit(statement)
        self.scopes.pop()

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        raise ToolScriptError("Async tool functions are not supported in the sandbox")

    def visit_ListComp(self, node: ast.ListComp) -> None:
        self._visit_comprehension(node.generators, [node.elt])

    def visit_SetComp(self, node: ast.SetComp) -> None:
        self._visit_comprehension(node.generators, [node.elt])

    def visit_DictComp(self, node: ast.DictComp) -> None:
        self._visit_comprehension(node.generators, [node.key, node.value])

    def visit_GeneratorExp(self, node: ast.GeneratorExp) -> None:
        self._visit_comprehension(node.generators, [node.elt])

    def _visit_function_signature(self, node: ast.FunctionDef) -> None:
        for decorator in node.decorator_list:
            self.visit(decorator)
        defaults = [*node.args.defaults, *(item for item in node.args.kw_defaults if item is not None)]
        for default in defaults:
            self.visit(default)
        for parameter in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]:
            if parameter.annotation is not None:
                self.visit(parameter.annotation)
        if node.args.vararg and node.args.vararg.annotation is not None:
            self.visit(node.args.vararg.annotation)
        if node.args.kwarg and node.args.kwarg.annotation is not None:
            self.visit(node.args.kwarg.annotation)
        if node.returns is not None:
            self.visit(node.returns)

    def _visit_comprehension(self, generators: list[ast.comprehension], result_nodes: list[ast.AST]) -> None:
        comprehension_scope: set[str] = set()
        self.scopes.append(comprehension_scope)
        for generator in generators:
            self.visit(generator.iter)
            comprehension_scope.update(_target_names(generator.target))
            for condition in generator.ifs:
                self.visit(condition)
        for result_node in result_nodes:
            self.visit(result_node)
        self.scopes.pop()

    def _raise_undefined_name(self, node: ast.Name) -> None:
        end_col_offset = getattr(node, "end_col_offset", None)
        raise ToolScriptError(
            f"정의되지 않은 이름입니다: {node.id}",
            source="python",
            code="python.undefined_name",
            line=node.lineno,
            column=node.col_offset + 1,
            end_line=getattr(node, "end_lineno", None),
            end_column=end_col_offset + 1 if end_col_offset is not None else None,
        )

    def _name_is_defined(self, name: str) -> bool:
        return any(name in scope for scope in reversed(self.scopes))


class _BindingCollector(ast.NodeVisitor):
    def __init__(self) -> None:
        self.names: set[str] = set()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self.names.add(node.name)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self.names.add(node.name)

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        self.names.add(node.name)

    def visit_Lambda(self, node: ast.Lambda) -> None:
        return

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            self.names.add(alias.asname or alias.name.split(".", 1)[0])

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        for alias in node.names:
            if alias.name == "*":
                continue
            self.names.add(alias.asname or alias.name)

    def visit_Name(self, node: ast.Name) -> None:
        if isinstance(node.ctx, ast.Store):
            self.names.add(node.id)

    def visit_ExceptHandler(self, node: ast.ExceptHandler) -> None:
        if node.name:
            self.names.add(node.name)
        self.generic_visit(node)

    def visit_ListComp(self, node: ast.ListComp) -> None:
        return

    def visit_SetComp(self, node: ast.SetComp) -> None:
        return

    def visit_DictComp(self, node: ast.DictComp) -> None:
        return

    def visit_GeneratorExp(self, node: ast.GeneratorExp) -> None:
        return


def _collect_bindings(statements: list[ast.stmt]) -> set[str]:
    collector = _BindingCollector()
    for statement in statements:
        collector.visit(statement)
    return collector.names


def _target_names(node: ast.AST) -> set[str]:
    names: set[str] = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Name) and isinstance(child.ctx, ast.Store):
            names.add(child.id)
    return names
