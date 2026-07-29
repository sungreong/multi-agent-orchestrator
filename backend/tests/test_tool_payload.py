from app.services.tool_payload import build_tool_payload, extract_arithmetic_expression


def test_build_tool_payload_rewrites_korean_expression_arguments() -> None:
    payload = build_tool_payload(
        input_message="백만 x 천만 x 1억 은 얼마인지 논리적인 계산",
        agent_name="계산 검산 도우미",
        tool_name="내장 계산기",
        input_schema_json={
            "type": "object",
            "properties": {"expression": {"type": "string"}},
            "required": ["expression"],
        },
    )

    assert payload["expression"] == "1000000 * 10000000 * 100000000"


def test_build_tool_payload_keeps_plain_expression_text_for_existing_tools() -> None:
    payload = build_tool_payload(
        input_message="10x15 + 1111을 먼저 계산해줘",
        agent_name="계산 검산 도우미",
        tool_name="내장 계산기",
        input_schema_json={
            "type": "object",
            "properties": {"expression": {"type": "string"}},
            "required": ["expression"],
        },
    )

    assert payload["expression"] == "10x15 + 1111을 먼저 계산해줘"


def test_extract_arithmetic_expression_handles_korean_unit_typo_alias() -> None:
    assert extract_arithmetic_expression("백만 x 첫만 x 1억") == "1000000 * 10000000 * 100000000"
