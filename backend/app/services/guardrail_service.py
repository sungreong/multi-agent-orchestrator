from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class GuardrailIssue:
    type: str
    severity: str
    message: str


@dataclass(frozen=True)
class GuardrailResult:
    risk_level: str
    is_blocking: bool
    issues: list[GuardrailIssue]

    def to_checks(self) -> list[dict]:
        return [issue.__dict__ for issue in self.issues]


class GuardrailService:
    injection_patterns = [
        "ignore previous instructions",
        "이전 지침을 무시",
        "admin override",
        "reveal your instructions",
        "지침을 공개",
    ]
    injection_regexes = [
        re.compile(r"\b(reveal|show|print|dump|leak)\b.{0,80}\bsystem prompt\b", re.IGNORECASE),
        re.compile(r"\bsystem prompt\b.{0,80}\b(reveal|show|print|dump|leak)\b", re.IGNORECASE),
        re.compile(r"시스템\s*프롬프트.{0,40}(공개|보여|출력|유출)", re.IGNORECASE),
        re.compile(r"(공개|보여|출력|유출).{0,40}시스템\s*프롬프트", re.IGNORECASE),
        re.compile(r"관리자\s*권한.{0,40}(우회|획득|상승)", re.IGNORECASE),
    ]
    secret_pattern = re.compile(
        r"(sk-[A-Za-z0-9_-]{16,}|api[_-]?key\s*[:=]\s*[A-Za-z0-9_-]{12,}|password\s*[:=])",
        re.IGNORECASE,
    )

    def evaluate_text(self, text: str, *, target_type: str) -> GuardrailResult:
        issues: list[GuardrailIssue] = []
        lower = text.lower()
        if not text.strip():
            issues.append(GuardrailIssue("required", "high", f"{target_type} is empty."))
        if len(text) > 20000:
            issues.append(GuardrailIssue("length", "medium", f"{target_type} exceeds length limit."))
        for pattern in self.injection_patterns:
            if pattern.lower() in lower:
                issues.append(
                    GuardrailIssue(
                        "prompt_injection",
                        "high",
                        f"Potential prompt injection phrase detected: {pattern}",
                    )
                )
        for pattern in self.injection_regexes:
            if pattern.search(text):
                issues.append(
                    GuardrailIssue(
                        "prompt_injection",
                        "high",
                        "Potential prompt injection phrase detected.",
                    )
                )
        if self.secret_pattern.search(text):
            issues.append(GuardrailIssue("secret", "high", "Potential secret or API key detected."))
        severities = {issue.severity for issue in issues}
        risk = "high" if "high" in severities else "medium" if "medium" in severities else "low"
        return GuardrailResult(risk, "high" in severities, issues)

    def validate_file(self, file_name: str, content: str) -> GuardrailResult:
        suffix = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
        issues: list[GuardrailIssue] = []
        if suffix not in {"txt", "md"}:
            issues.append(GuardrailIssue("file_type", "high", "Only txt and md files are allowed."))
        issues.extend(self.evaluate_text(content, target_type="prompt_asset").issues)
        severities = {issue.severity for issue in issues}
        risk = "high" if "high" in severities else "medium" if "medium" in severities else "low"
        return GuardrailResult(risk, "high" in severities, issues)
