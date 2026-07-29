export type ToolTemplate = {
  id: string;
  label: string;
  description: string;
  name: string;
  toolDescription: string;
  groupName: string;
  packageNames: string[];
  inputSchema: Record<string, unknown>;
  outputContract: string;
  script: string;
  timeout: number;
  testInput: string;
  testPayload: Record<string, unknown>;
  testCases: Array<{
    id: string;
    name: string;
    inputMessage: string;
    payload: Record<string, unknown>;
  }>;
};

const LANGCHAIN_BASIC_SCRIPT = `
from langchain.tools import tool

@tool("structured_input", description="Use this when the agent needs to structure user input and preserve metadata.")
def structured_input(input: str, metadata: dict | None = None) -> dict:
    """Structure a user request for the agent.

    Args:
        input: User request text.
        metadata: Optional runtime metadata.
    """
    user_input = str(input or "").strip()
    if not user_input:
        return {"error": "input is required"}

    metadata = metadata or {}
    return {
        "content": user_input,
        "length": len(user_input),
        "metadata": metadata,
    }
`.trim();

const KEYWORD_MATCH_SCRIPT = `
from langchain.tools import tool

@tool("keyword_detector", description="Use this to detect operational keywords such as urgent, risk, or approval in a request.")
def keyword_detector(input: str, keywords: str = "urgent, risk, approval") -> dict:
    """Detect configured keywords in the current user input.

    Args:
        input: Text to inspect.
        keywords: Comma separated keywords.
    """
    text = str(input or "").strip()
    raw_keywords = str(keywords or "urgent, risk, approval")
    keywords = [item.strip().lower() for item in raw_keywords.replace(",", " ").split(" ") if item.strip()]
    lower_text = text.lower()
    matches = []

    for keyword in keywords:
        if keyword in lower_text:
            matches.append(keyword)

    return {
        "matches": matches,
        "matched_count": len(matches),
        "text_length": len(text),
    }
`.trim();

const CHECKLIST_SCRIPT = `
from langchain.tools import tool

@tool("checklist_builder", description="Use this to turn review items into a Markdown task checklist.")
def checklist_builder(items: str) -> dict:
    """Convert line or comma separated items into a Markdown checklist.

    Args:
        items: Line-separated or comma-separated checklist items.
    """
    text = str(items or "")
    items = []

    for raw_line in text.splitlines():
        item = raw_line.strip()
        if item.startswith("- "):
            item = item[2:].strip()
        if item:
            items.append(item)

    if not items and text.strip():
        items = [item.strip() for item in text.split(",") if item.strip()]
    if not items:
        return {"error": "items are required"}

    markdown = "\\n".join("- [ ] " + item for item in items)
    return {"markdown": markdown, "count": len(items), "items": items}
`.trim();

const NUMBER_SUMMARY_SCRIPT = `
from langchain.tools import tool

@tool("number_summarizer", description="Use this to extract numbers from text and calculate count, sum, average, min, and max.")
def number_summarizer(input: str) -> dict:
    """Extract numbers from text and return summary statistics.

    Args:
        input: Text containing numeric values.
    """
    text = str(input or "").strip()
    numbers = []
    current = ""

    for char in text + " ":
        if char.isdigit() or char in ".-":
            current = current + char
        else:
            if current not in ("", "-", ".", "-."):
                numbers.append(float(current))
            current = ""

    if not numbers:
        return {"error": "numbers are required"}

    total = sum(numbers)
    average = total / len(numbers)
    return {
        "count": len(numbers),
        "sum": total,
        "average": average,
        "min": min(numbers),
        "max": max(numbers),
    }
`.trim();

const DATE_NORMALIZER_SCRIPT = `
from datetime import datetime
from langchain.tools import tool

@tool("date_normalizer", description="Use this to normalize an ISO date string into a structured date object.")
def date_normalizer(date_text: str) -> dict:
    """Normalize an ISO date string.

    Args:
        date_text: ISO date string such as 2026-06-02.
    """
    value = str(date_text or "").strip()
    parsed = datetime.fromisoformat(value)
    return {
        "iso_date": parsed.date().isoformat(),
        "year": parsed.year,
        "month": parsed.month,
        "day": parsed.day,
        "weekday": parsed.strftime("%A"),
    }
`.trim();

export const TOOL_TEMPLATES: ToolTemplate[] = [
  {
    id: "langchain-basic",
    label: "Structured input",
    description: "LangChain tool의 name, description, schema, return 계약을 맞춘 기본형입니다.",
    name: "structured_input",
    toolDescription: "Use this when the agent needs to structure the user input and preserve metadata.",
    groupName: "기본",
    packageNames: [],
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "User request text." },
        metadata: { type: "object", description: "Optional metadata passed by the runtime." },
      },
      required: ["input"],
    },
    outputContract: "object: {content, length, metadata}",
    script: LANGCHAIN_BASIC_SCRIPT,
    timeout: 3,
    testInput: "이 요청을 구조화해서 반환해줘.",
    testPayload: { input: "이 요청을 구조화해서 반환해줘.", metadata: { source: "admin-test" } },
    testCases: [
      {
        id: "structured-basic",
        name: "기본 구조화",
        inputMessage: "이 요청을 구조화해서 반환해줘.",
        payload: { input: "이 요청을 구조화해서 반환해줘.", metadata: { source: "admin-test" } },
      },
      {
        id: "structured-empty",
        name: "빈 입력 방어",
        inputMessage: "",
        payload: { input: "", metadata: { source: "admin-test" } },
      },
    ],
  },
  {
    id: "keyword-match",
    label: "Keyword detector",
    description: "도구 설명을 보고 모델이 호출 여부를 판단하기 좋은 분류/감지형입니다.",
    name: "keyword_detector",
    toolDescription: "Use this to detect operational keywords such as urgent, risk, or approval in a request.",
    groupName: "분류/감지",
    packageNames: [],
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Text to inspect." },
        keywords: { type: "string", description: "Comma separated keywords. Defaults to urgent, risk, approval." },
      },
      required: ["input"],
    },
    outputContract: "object: {matches, matched_count, text_length}",
    script: KEYWORD_MATCH_SCRIPT,
    timeout: 3,
    testInput: "approval 전에 risk 항목을 확인해야 합니다.",
    testPayload: { input: "approval 전에 risk 항목을 확인해야 합니다.", keywords: "urgent, risk, approval" },
    testCases: [
      {
        id: "keyword-match",
        name: "키워드 매칭",
        inputMessage: "approval 전에 risk 항목을 확인해야 합니다.",
        payload: { input: "approval 전에 risk 항목을 확인해야 합니다.", keywords: "urgent, risk, approval" },
      },
      {
        id: "keyword-none",
        name: "매칭 없음",
        inputMessage: "일반 문의입니다.",
        payload: { input: "일반 문의입니다.", keywords: "urgent, risk, approval" },
      },
    ],
  },
  {
    id: "checklist",
    label: "Checklist builder",
    description: "모델이 바로 응답에 활용할 수 있는 Markdown 결과를 반환합니다.",
    name: "checklist_builder",
    toolDescription: "Use this to turn review items into a Markdown task checklist.",
    groupName: "문서 작성",
    packageNames: [],
    inputSchema: {
      type: "object",
      properties: {
        items: { type: "string", description: "Line-separated or comma-separated checklist items." },
      },
      required: ["items"],
    },
    outputContract: "object: {markdown, count, items}",
    script: CHECKLIST_SCRIPT,
    timeout: 3,
    testInput: "요구사항 검토\n테스트 실행\n배포 승인",
    testPayload: { items: "요구사항 검토\n테스트 실행\n배포 승인" },
    testCases: [
      {
        id: "checklist-lines",
        name: "줄 단위 항목",
        inputMessage: "요구사항 검토\n테스트 실행\n배포 승인",
        payload: { items: "요구사항 검토\n테스트 실행\n배포 승인" },
      },
      {
        id: "checklist-comma",
        name: "쉼표 항목",
        inputMessage: "요구사항 검토, 테스트 실행, 배포 승인",
        payload: { items: "요구사항 검토, 테스트 실행, 배포 승인" },
      },
    ],
  },
  {
    id: "number-summary",
    label: "Number summarizer",
    description: "정형 계산 결과를 object로 반환해 모델이 근거로 사용하기 좋습니다.",
    name: "number_summarizer",
    toolDescription: "Use this to extract numbers from text and calculate count, sum, average, min, and max.",
    groupName: "계산/분석",
    packageNames: [],
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Text containing numeric values." },
      },
      required: ["input"],
    },
    outputContract: "object: {count, sum, average, min, max}",
    script: NUMBER_SUMMARY_SCRIPT,
    timeout: 3,
    testInput: "이번 주 요청은 12건, 완료는 8건, 보류는 4건입니다.",
    testPayload: { input: "이번 주 요청은 12건, 완료는 8건, 보류는 4건입니다." },
    testCases: [
      {
        id: "number-summary-basic",
        name: "숫자 요약",
        inputMessage: "이번 주 요청은 12건, 완료는 8건, 보류는 4건입니다.",
        payload: { input: "이번 주 요청은 12건, 완료는 8건, 보류는 4건입니다." },
      },
      {
        id: "number-summary-empty",
        name: "숫자 없음",
        inputMessage: "숫자가 없는 문장입니다.",
        payload: { input: "숫자가 없는 문장입니다." },
      },
    ],
  },
  {
    id: "date-normalizer",
    label: "Date normalizer",
    description: "허용 패키지를 선택한 뒤 from datetime import datetime을 사용하는 예시입니다.",
    name: "date_normalizer",
    toolDescription: "Use this to normalize ISO date text into structured date fields.",
    groupName: "날짜/시간",
    packageNames: ["datetime"],
    inputSchema: {
      type: "object",
      properties: {
        date_text: { type: "string", description: "ISO date string such as 2026-06-02." },
      },
      required: ["date_text"],
    },
    outputContract: "object: {iso_date, year, month, day, weekday}",
    script: DATE_NORMALIZER_SCRIPT,
    timeout: 3,
    testInput: "2026-06-02",
    testPayload: { date_text: "2026-06-02" },
    testCases: [
      {
        id: "date-normalizer-basic",
        name: "ISO 날짜",
        inputMessage: "2026-06-02",
        payload: { date_text: "2026-06-02" },
      },
      {
        id: "date-normalizer-invalid",
        name: "잘못된 날짜",
        inputMessage: "not-a-date",
        payload: { date_text: "not-a-date" },
      },
    ],
  },
];

export const DEFAULT_TOOL_TEMPLATE = TOOL_TEMPLATES[0];
