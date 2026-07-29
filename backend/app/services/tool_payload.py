from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Any


MESSAGE_ARGUMENT_NAMES = {
    "input",
    "input_message",
    "text",
    "query",
    "question",
    "prompt",
    "content",
    "expression",
    "code",
    "script",
    "source_code",
    "items",
    "rows",
}
EXPRESSION_ARGUMENT_NAMES = {"expression"}
OPERATION_ARGUMENT_NAMES = {"operation", "operator", "op"}
OPERATOR_TRANSLATION = str.maketrans({"×": "*", "x": "*", "X": "*", "÷": "/"})
LARGE_UNITS = {
    "만": 10_000,
    "억": 100_000_000,
    "조": 1_000_000_000_000,
    "경": 10_000_000_000_000_000,
    "해": 100_000_000_000_000_000_000,
}
SMALL_UNITS = {"십": 10, "백": 100, "천": 1000}
DIGITS = {
    "영": 0,
    "공": 0,
    "일": 1,
    "이": 2,
    "삼": 3,
    "사": 4,
    "오": 5,
    "육": 6,
    "륙": 6,
    "칠": 7,
    "팔": 8,
    "구": 9,
}
KOREAN_NUMBER_ALIASES = (
    ("첫만", "천만"),
    ("하나", "일"),
    ("한", "일"),
    ("둘", "이"),
    ("두", "이"),
    ("셋", "삼"),
    ("세", "삼"),
    ("넷", "사"),
    ("네", "사"),
    ("다섯", "오"),
    ("여섯", "육"),
    ("일곱", "칠"),
    ("여덟", "팔"),
    ("아홉", "구"),
)
KOREAN_NUMBER_RE = re.compile(r"[영공일이삼사오육륙칠팔구한두세네다섯여섯일곱여덟아홉십백천만억조경해첫]+")
DIGIT_NUMBER_RE = re.compile(r"\d[\d,]*(?:\.\d+)?\s*(?:해|경|조|억|만)?")


def build_tool_payload(
    *,
    input_message: str,
    agent_name: str,
    tool_name: str,
    input_schema_json: dict[str, Any] | None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "input": input_message,
        "input_message": input_message,
        "agent_name": agent_name,
        "tool_name": tool_name,
    }
    inferred_values = infer_tool_argument_values(input_message, input_schema_json)
    for key, schema in _schema_properties(input_schema_json).items():
        if key in payload:
            continue
        if key in inferred_values:
            payload[key] = inferred_values[key]
            continue
        if isinstance(schema, dict) and "default" in schema:
            payload[key] = schema["default"]
    return payload


def infer_tool_argument_values(
    input_message: str,
    input_schema_json: dict[str, Any] | None,
) -> dict[str, Any]:
    properties = _schema_properties(input_schema_json)
    if not properties:
        return {}
    required_names = _schema_required(input_schema_json)
    named_values = _extract_named_argument_values(input_message, properties)
    numeric_values = _extract_numeric_argument_values(input_message)
    numeric_index = 0
    inferred: dict[str, Any] = {}
    single_required_string = _single_required_string_argument(properties, required_names)

    for key, schema in properties.items():
        if key in MESSAGE_ARGUMENT_NAMES:
            inferred[key] = message_argument_value(key, input_message)
            continue
        if key in named_values:
            inferred[key] = _coerce_schema_value(named_values[key], schema)
            continue
        if key in OPERATION_ARGUMENT_NAMES:
            operation = _infer_operation_value(input_message, schema)
            if operation:
                inferred[key] = operation
                continue
        if isinstance(schema, dict) and "default" in schema:
            continue
        if _is_numeric_schema(schema) and numeric_index < len(numeric_values):
            inferred[key] = _coerce_schema_value(numeric_values[numeric_index], schema)
            numeric_index += 1
            continue
        if key == single_required_string:
            inferred[key] = input_message
    return inferred


def message_argument_value(key: str, input_message: str) -> str:
    if key in EXPRESSION_ARGUMENT_NAMES:
        return rewrite_expression_argument(input_message, fallback=input_message)
    return input_message


def rewrite_expression_argument(input_message: str, *, fallback: str = "") -> str:
    return _rewrite_korean_arithmetic_expression(input_message) or fallback


def extract_arithmetic_expression(input_message: str) -> str:
    rewritten = _rewrite_korean_arithmetic_expression(input_message)
    if rewritten:
        return rewritten
    match = re.search(r"[-+*/xX().\d\s]+", input_message)
    return match.group(0).strip().translate(OPERATOR_TRANSLATION) if match else ""


def _schema_properties(input_schema_json: dict[str, Any] | None) -> dict[str, Any]:
    if not input_schema_json:
        return {}
    properties = input_schema_json.get("properties")
    if isinstance(properties, dict):
        return properties
    if input_schema_json.get("type") == "object":
        return {}
    return dict(input_schema_json)


def _schema_required(input_schema_json: dict[str, Any] | None) -> list[str]:
    if not isinstance(input_schema_json, dict):
        return []
    required = input_schema_json.get("required")
    if not isinstance(required, list):
        return []
    return [str(item) for item in required if isinstance(item, str)]


def _extract_named_argument_values(input_message: str, properties: dict[str, Any]) -> dict[str, str]:
    values: dict[str, str] = {}
    for key in properties:
        pattern = re.compile(
            rf"(?<![0-9A-Za-z_]){re.escape(key)}\s*[:=]\s*(\"[^\"]*\"|'[^']*'|[^,\n;]+)",
            re.IGNORECASE,
        )
        match = pattern.search(input_message)
        if match:
            values[key] = match.group(1).strip()
    return values


def _extract_numeric_argument_values(input_message: str) -> list[str]:
    expression = extract_arithmetic_expression(input_message) or input_message
    return re.findall(r"[-+]?\d[\d,]*(?:\.\d+)?", expression)


def _single_required_string_argument(properties: dict[str, Any], required_names: list[str]) -> str:
    if len(required_names) != 1:
        return ""
    key = required_names[0]
    schema = properties.get(key)
    return key if _is_string_schema(schema) else ""


def _is_numeric_schema(schema: Any) -> bool:
    schema_type = _schema_type(schema)
    return "integer" in schema_type or "number" in schema_type


def _is_string_schema(schema: Any) -> bool:
    schema_type = _schema_type(schema)
    return not schema_type or "string" in schema_type


def _schema_type(schema: Any) -> set[str]:
    if not isinstance(schema, dict):
        return set()
    value = schema.get("type")
    if isinstance(value, str):
        return {value}
    if isinstance(value, list):
        return {str(item) for item in value}
    return set()


def _coerce_schema_value(value: str, schema: Any) -> Any:
    text = _strip_wrapping_quotes(str(value).strip())
    schema_type = _schema_type(schema)
    if "integer" in schema_type:
        text = _first_number_token(text)
        try:
            return int(Decimal(text.replace(",", "")))
        except InvalidOperation:
            return 0
    if "number" in schema_type:
        text = _first_number_token(text)
        try:
            number = Decimal(text.replace(",", ""))
        except InvalidOperation:
            return 0
        return int(number) if number == number.to_integral_value() else float(number)
    if "boolean" in schema_type:
        return text.lower() in {"1", "true", "yes", "y", "on", "참", "예", "사용"}
    if "array" in schema_type:
        try:
            parsed = json_loads_safe(text)
        except ValueError:
            return [item.strip() for item in text.split(",") if item.strip()]
        return parsed if isinstance(parsed, list) else [parsed]
    if "object" in schema_type:
        try:
            parsed = json_loads_safe(text)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return text


def _first_number_token(value: str) -> str:
    match = re.search(r"[-+]?\d[\d,]*(?:\.\d+)?", value)
    return match.group(0) if match else value


def _strip_wrapping_quotes(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        return value[1:-1]
    return value


def json_loads_safe(value: str) -> Any:
    import json

    try:
        return json.loads(value)
    except Exception as exc:  # noqa: BLE001 - caller only needs literal JSON success/failure.
        raise ValueError("invalid_json") from exc


def _infer_operation_value(input_message: str, schema: Any) -> str:
    text = str(input_message or "").lower()
    canonical = ""
    if "+" in text or any(keyword in text for keyword in ("add", "sum", "plus", "더", "합계")):
        canonical = "add"
    elif "-" in text or any(keyword in text for keyword in ("subtract", "minus", "빼")):
        canonical = "subtract"
    elif "*" in text or "×" in text or any(keyword in text for keyword in ("multiply", "times", "곱")):
        canonical = "multiply"
    elif "/" in text or "÷" in text or any(keyword in text for keyword in ("divide", "나누")):
        canonical = "divide"
    if not canonical:
        return ""
    if isinstance(schema, dict) and isinstance(schema.get("enum"), list):
        return _enum_operation_value(canonical, schema["enum"])
    return canonical


def _enum_operation_value(canonical: str, enum_values: list[Any]) -> str:
    aliases = {
        "add": {"add", "sum", "plus", "+"},
        "subtract": {"subtract", "minus", "sub", "-"},
        "multiply": {"multiply", "times", "mul", "*"},
        "divide": {"divide", "div", "/"},
    }
    candidates = aliases.get(canonical, {canonical})
    for item in enum_values:
        value = str(item)
        if value.lower() in candidates:
            return value
    return str(enum_values[0]) if enum_values else canonical


def _rewrite_korean_arithmetic_expression(input_message: str) -> str:
    text = str(input_message or "").translate(OPERATOR_TRANSLATION)
    tokens: list[str] = []
    numbers = 0
    operators = 0
    rewritten_units = 0
    index = 0
    while index < len(text):
        char = text[index]
        if char.isspace():
            index += 1
            continue
        if char in "+-*/()":
            tokens.append(char)
            if char not in "()":
                operators += 1
            index += 1
            continue
        digit_match = DIGIT_NUMBER_RE.match(text, index)
        if digit_match:
            number_text = _parse_digit_number(digit_match.group(0))
            if number_text:
                tokens.append(number_text)
                numbers += 1
                if re.search(r"[해경조억만]", digit_match.group(0)):
                    rewritten_units += 1
                index = digit_match.end()
                continue
        korean_match = KOREAN_NUMBER_RE.match(text, index)
        if korean_match:
            number_text = _parse_korean_number(korean_match.group(0))
            if number_text:
                tokens.append(number_text)
                numbers += 1
                rewritten_units += 1
                index = korean_match.end()
                continue
        index += 1
    tokens = _trim_expression_tokens(tokens)
    if rewritten_units < 1 or numbers < 2 or operators < 1 or not tokens:
        return ""
    return " ".join(tokens)


def _parse_digit_number(token: str) -> str:
    match = re.fullmatch(r"(\d[\d,]*(?:\.\d+)?)\s*(해|경|조|억|만)?", token.strip())
    if not match:
        return ""
    try:
        value = Decimal(match.group(1).replace(",", ""))
    except InvalidOperation:
        return ""
    unit = LARGE_UNITS.get(match.group(2) or "", 1)
    return _format_decimal(value * unit)


def _parse_korean_number(token: str) -> str:
    normalized = token
    for source, target in KOREAN_NUMBER_ALIASES:
        normalized = normalized.replace(source, target)
    if len(normalized) == 1 and normalized in LARGE_UNITS:
        return ""
    if not any(char in SMALL_UNITS or char in LARGE_UNITS for char in normalized):
        return ""
    total = 0
    section = 0
    pending: int | None = None
    saw_number = False
    for char in normalized:
        if char in DIGITS:
            pending = DIGITS[char]
            saw_number = True
            continue
        if char in SMALL_UNITS:
            section += (pending if pending is not None else 1) * SMALL_UNITS[char]
            pending = None
            saw_number = True
            continue
        if char in LARGE_UNITS:
            section_value = section + (pending if pending is not None else 0)
            total += (section_value or 1) * LARGE_UNITS[char]
            section = 0
            pending = None
            saw_number = True
            continue
        return ""
    if not saw_number:
        return ""
    return str(total + section + (pending if pending is not None else 0))


def _trim_expression_tokens(tokens: list[str]) -> list[str]:
    start = 0
    end = len(tokens)
    while start < end and tokens[start] in {"+", "*", "/"}:
        start += 1
    while end > start and tokens[end - 1] in {"+", "-", "*", "/"}:
        end -= 1
    return tokens[start:end]


def _format_decimal(value: Decimal) -> str:
    if value == value.to_integral_value():
        return str(int(value))
    return format(value.normalize(), "f")
