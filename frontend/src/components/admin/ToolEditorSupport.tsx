import { AlertTriangle, BookOpenText, CheckCircle2, ChevronDown, ExternalLink, FileJson, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ToolContractWarning, ToolPackageResolution, ToolRuntimeInfo, ToolScriptValidationResult } from "../../api/endpoints";
import { CodeEditBox } from "./CodeEditBox";

export type ReadyCheck = {
  label: string;
  ok: boolean;
  help?: string;
};

export function ReadinessStrip({ checks }: { checks: ReadyCheck[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {checks.map((check) => (
        <span
          key={check.label}
          className={`inline-flex min-h-7 items-center gap-1.5 border px-2 text-xs font-medium ${
            check.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-amber-200 bg-amber-50 text-amber-700"
          }`}
          style={{ borderRadius: 999 }}
          title={check.help}
        >
          {check.ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
          {check.label}
          <span className="text-current/70">{check.help ?? (check.ok ? "완료" : "필요")}</span>
        </span>
      ))}
    </div>
  );
}

export function CompactDetails({
  title,
  summary,
  defaultOpen = false,
  icon,
  children,
}: {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="group min-w-0 border border-slate-200 bg-white" style={{ borderRadius: 8 }} open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm marker:hidden [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="flex items-center gap-2 font-semibold text-slate-950">
            {icon}
            {title}
          </span>
          {summary ? <span className="mt-0.5 block truncate text-xs text-slate-500">{summary}</span> : null}
        </span>
        <ChevronDown size={15} className="shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-slate-100 px-3 py-2">{children}</div>
    </details>
  );
}

export function ToolDevelopmentGuide({ sections }: { sections: NonNullable<ToolRuntimeInfo["development_guide"]> }) {
  return (
    <CompactDetails
      title="Tool 개발 가이드"
      summary={`${sections.length}개 체크 항목`}
      icon={<BookOpenText size={15} />}
    >
      <div className="grid max-h-56 gap-2 overflow-auto pr-1">
        {sections.map((section) => (
          <div key={section.title} className="text-xs">
            <div className="font-semibold text-slate-900">{section.title}</div>
            <div className="mt-1 leading-5 text-slate-500">{section.summary}</div>
            <div className="mt-1 grid gap-1">
              {section.items.map((item) => (
                <div key={item} className="flex gap-1.5 text-slate-600">
                  <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-600" />
                  <span className="leading-5">{item}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </CompactDetails>
  );
}

export function SandboxExecutionGuide({ guide }: { guide: NonNullable<ToolRuntimeInfo["sandbox_guide"]> }) {
  const rollout = guide.rollout ?? [];
  const references = guide.references ?? [];
  return (
    <CompactDetails
      title="Sandbox 실행 설계"
      summary={`${guide.current_backend ?? "local_subprocess"} -> ${guide.target_backend ?? "OpenSandbox"}`}
      icon={<ShieldCheck size={15} />}
    >
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="border border-slate-200 bg-slate-50 p-2" style={{ borderRadius: 6 }}>
          <div className="text-slate-400">현재</div>
          <div className="mt-1 truncate font-medium text-slate-800">{guide.current_backend ?? "local_subprocess"}</div>
        </div>
        <div className="border border-slate-200 bg-slate-50 p-2" style={{ borderRadius: 6 }}>
          <div className="text-slate-400">목표</div>
          <div className="mt-1 truncate font-medium text-slate-800">{guide.target_backend ?? "OpenSandbox"}</div>
        </div>
      </div>
      {guide.contract ? <p className="mt-2 text-xs leading-5 text-slate-500">{guide.contract}</p> : null}
      {rollout.length ? (
        <div className="mt-2 grid gap-1 text-xs text-slate-600">
          {rollout.map((item) => (
            <div key={item} className="flex gap-1.5">
              <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-600" />
              <span className="leading-5">{item}</span>
            </div>
          ))}
        </div>
      ) : null}
      {references.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {references.map((reference) => (
            <a
              key={reference.url}
              className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600 hover:border-slate-400 hover:text-slate-950"
              href={reference.url}
              target="_blank"
              rel="noreferrer"
              style={{ borderRadius: 999 }}
            >
              {reference.label} <ExternalLink size={11} />
            </a>
          ))}
        </div>
      ) : null}
    </CompactDetails>
  );
}

export function TestCaseStatusBadge({ status }: { status: "idle" | "running" | "success" | "error" }) {
  const tone =
    status === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : status === "error"
        ? "border-rose-200 bg-rose-50 text-rose-700"
        : status === "running"
          ? "border-sky-200 bg-sky-50 text-sky-700"
          : "border-slate-200 bg-slate-50 text-slate-500";
  const label = status === "success" ? "성공" : status === "error" ? "실패" : status === "running" ? "실행 중" : "대기";
  return (
    <span className={`inline-flex h-7 items-center border px-2 text-xs font-medium ${tone}`} style={{ borderRadius: 999 }}>
      {label}
    </span>
  );
}

export function ValidationDiagnostics({ result }: { result: ToolScriptValidationResult }) {
  const diagnostics = result.details.diagnostics ?? [];
  const passed = result.ok && diagnostics.length === 0;
  return (
    <div
      className={`mt-2 grid gap-2 border px-3 py-2 text-xs ${
        passed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"
      }`}
      style={{ borderRadius: 6 }}
    >
      <div className="flex items-start gap-2">
        {passed ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
        <span>{passed ? formatValidationDetails(result) : result.error || result.message}</span>
      </div>
      {diagnostics.length ? (
        <div className="grid gap-1 border-t border-current/15 pt-2">
          {diagnostics.map((diagnostic, index) => (
            <div key={`${diagnostic.code}-${index}`} className="grid gap-0.5">
              <div className="font-mono text-[11px] font-semibold">
                {diagnostic.source || "python"} · {diagnostic.code}
                {diagnostic.line ? ` · line ${diagnostic.line}${diagnostic.column ? `:${diagnostic.column}` : ""}` : ""}
              </div>
              <div>{diagnostic.message}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ContractWarnings({ warnings }: { warnings: ToolContractWarning[] }) {
  if (!warnings.length) {
    return (
      <div className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800" style={{ borderRadius: 6 }}>
        입력 계약 경고가 없습니다.
      </div>
    );
  }
  return (
    <div className="grid gap-1.5">
      {warnings.map((warning) => (
        <div key={`${warning.code}-${warning.message}`} className="flex gap-2 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" style={{ borderRadius: 6 }}>
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span className="leading-5">{warning.message}</span>
        </div>
      ))}
    </div>
  );
}

type JsonObject = Record<string, unknown>;

type SchemaField = {
  key: string;
  typeValue: SupportedSchemaType;
  required: boolean;
  description: string;
};

const JSON_SCHEMA_KEYWORDS = new Set(["type", "properties", "required", "additionalProperties", "title", "description", "$schema"]);
const TOOL_SCHEMA_TYPES = [
  { value: "string", label: "string" },
  { value: "number", label: "number" },
  { value: "integer", label: "integer" },
  { value: "boolean", label: "boolean" },
  { value: "object", label: "object" },
  { value: "array", label: "array" },
] as const;
type SupportedSchemaType = (typeof TOOL_SCHEMA_TYPES)[number]["value"];
const TOOL_SCHEMA_TYPE_VALUES = new Set<string>(TOOL_SCHEMA_TYPES.map((type) => type.value));

export function InputSchemaEditor({
  schema,
  suggestedSchema,
  onChange,
}: {
  schema: JsonObject;
  suggestedSchema?: JsonObject | null;
  onChange: (value: JsonObject) => void;
}) {
  const schemaVersion = useMemo(() => formatEditorJson(schema), [schema]);
  const suggestedVersion = useMemo(() => (suggestedSchema ? formatEditorJson(suggestedSchema) : ""), [suggestedSchema]);
  const fields = useMemo(() => schemaFieldsFromSchema(schema), [schemaVersion]);
  const describedCount = fields.filter((field) => field.description.trim()).length;
  const [rawText, setRawText] = useState(schemaVersion);
  const [rawDirty, setRawDirty] = useState(false);
  const [rawError, setRawError] = useState("");
  const canApplySuggested = Boolean(suggestedSchema && suggestedVersion !== schemaVersion);

  useEffect(() => {
    if (!rawDirty) setRawText(schemaVersion);
  }, [rawDirty, schemaVersion]);

  function updateDescription(fieldKey: string, description: string) {
    onChange(schemaWithFieldDescription(schema, fieldKey, description));
    setRawDirty(false);
    setRawError("");
  }

  function updateType(fieldKey: string, typeValue: SupportedSchemaType) {
    onChange(schemaWithFieldType(schema, fieldKey, typeValue));
    setRawDirty(false);
    setRawError("");
  }

  function applyRawJson() {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (!isJsonObject(parsed)) {
        setRawError("입력 스키마는 JSON object여야 합니다.");
        return;
      }
      const unsupported = unsupportedSchemaTypes(parsed);
      if (unsupported.length) {
        setRawError(`지원하지 않는 타입: ${unsupported.join(", ")}. Tool 입력 타입은 string, number, integer, boolean, object, array만 사용할 수 있습니다.`);
        return;
      }
      onChange(parsed);
      setRawDirty(false);
      setRawError("");
    } catch (error) {
      setRawError(error instanceof Error ? error.message : "JSON을 해석하지 못했습니다.");
    }
  }

  function resetRawJson() {
    setRawText(schemaVersion);
    setRawDirty(false);
    setRawError("");
  }

  function applySuggestedSchema() {
    if (!suggestedSchema) return;
    onChange(suggestedSchema);
    setRawDirty(false);
    setRawError("");
  }

  return (
    <CompactDetails title="입력 스키마" summary={`${fields.length} fields · 설명 ${describedCount}/${fields.length}`} defaultOpen>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>필드 설명은 모델이 인자를 고르는 기준입니다.</span>
          {canApplySuggested ? (
            <button className="button h-7 px-2 text-xs" type="button" onClick={applySuggestedSchema}>
              <RefreshCw size={12} /> 코드 검사 결과 적용
            </button>
          ) : null}
        </div>
        {fields.length ? (
          <div className="grid gap-2">
            {fields.map((field) => (
              <div key={field.key} className="grid gap-2 border border-slate-200 bg-slate-50 p-2" style={{ borderRadius: 6 }}>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                  <span className="truncate font-semibold text-slate-950">{field.key}</span>
                  <select
                    className="h-7 border border-slate-200 bg-white px-1.5 text-xs font-medium text-slate-600"
                    style={{ borderRadius: 999 }}
                    aria-label={`${field.key} 타입`}
                    value={field.typeValue}
                    onChange={(event) => updateType(field.key, event.target.value as SupportedSchemaType)}
                  >
                    {TOOL_SCHEMA_TYPES.map((type) => (
                      <option key={type.value} value={type.value}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                  {field.required ? (
                    <span className="border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-medium text-amber-700" style={{ borderRadius: 999 }}>
                      required
                    </span>
                  ) : (
                    <span className="border border-slate-200 bg-white px-1.5 py-0.5 text-slate-500" style={{ borderRadius: 999 }}>
                      optional
                    </span>
                  )}
                </div>
                <textarea
                  className="input min-h-16 resize-y bg-white text-xs leading-5"
                  value={field.description}
                  placeholder="모델이 이 값을 언제, 어떤 형식으로 채워야 하는지 설명"
                  onChange={(event) => updateDescription(field.key, event.target.value)}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-500" style={{ borderRadius: 6 }}>
            정의된 입력 필드가 없습니다. 코드 검사 결과를 적용하거나 Raw JSON에서 schema properties를 작성하세요.
          </div>
        )}
        <details className="group border border-slate-200 bg-white" style={{ borderRadius: 6 }}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2 py-1.5 text-xs font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1.5">
              <FileJson size={13} /> Raw JSON 직접 편집
            </span>
            <ChevronDown size={13} className="text-slate-400 transition-transform group-open:rotate-180" />
          </summary>
          <div className="grid gap-2 border-t border-slate-100 p-2">
            <CodeEditBox
              ariaLabel="Input schema JSON"
              languageLabel="Schema JSON"
              minHeightClass="min-h-40"
              value={rawText}
              onChange={(value) => {
                setRawText(value);
                setRawDirty(true);
                setRawError("");
              }}
            />
            {rawError ? <div className="text-xs font-medium text-rose-600">{rawError}</div> : null}
            <div className="flex flex-wrap justify-end gap-1.5">
              <button className="button h-8 px-2 text-xs" type="button" disabled={!rawDirty} onClick={resetRawJson}>
                <RefreshCw size={12} /> 되돌리기
              </button>
              <button className="button button-primary h-8 px-2 text-xs" type="button" disabled={!rawDirty} onClick={applyRawJson}>
                <CheckCircle2 size={12} /> 적용
              </button>
            </div>
          </div>
        </details>
      </div>
    </CompactDetails>
  );
}

export function PackageResolutionList({
  rows,
}: {
  rows: ToolPackageResolution[];
}) {
  if (!rows.length) {
    return (
      <div className="border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500" style={{ borderRadius: 6 }}>
        추가 패키지 import가 없습니다. 카탈로그 항목은 별도 선택 없이 사용할 수 있습니다.
      </div>
    );
  }
  return (
    <div className="grid gap-1.5">
      {rows.map((row) => (
        <div key={`${row.name}-${row.status}`} className="flex min-w-0 items-start justify-between gap-2 border border-slate-200 bg-white px-3 py-2 text-xs" style={{ borderRadius: 6 }}>
          <span className="min-w-0">
            <span className="block truncate font-semibold text-slate-900">{row.name}</span>
            <span className="mt-0.5 block leading-5 text-slate-500">{row.reason}</span>
          </span>
          <span className={`shrink-0 border px-2 py-0.5 font-medium ${packageTone(row.status)}`} style={{ borderRadius: 999 }}>
            {packageStatusLabel(row.status)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ToolTypeMatrix({ options }: { options: NonNullable<ToolRuntimeInfo["tool_type_options"]> }) {
  if (!options.length) return null;
  return (
    <div className="grid gap-2 lg:grid-cols-3">
      {options.map((option) => (
        <div key={option.id} className="border border-slate-200 bg-white p-3 text-xs" style={{ borderRadius: 8 }}>
          <div className="font-semibold text-slate-950">{option.label}</div>
          <p className="mt-1 min-h-10 leading-5 text-slate-500">{option.summary}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {option.allowed_strategies.map((strategy) => (
              <span key={strategy} className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-600" style={{ borderRadius: 999 }}>
                {strategy}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function formatValidationDetails(result: ToolScriptValidationResult) {
  const entrypoint = typeof result.details.entrypoint === "string" ? result.details.entrypoint : "@tool function";
  const lineCount = typeof result.details.line_count === "number" ? `${result.details.line_count} lines` : "";
  const hasDocstring = result.details.has_docstring ? "docstring 포함" : "docstring 없음";
  const language = typeof result.details.language === "string" ? `${result.details.language} 인식` : "";
  return [result.message, language, entrypoint, lineCount, hasDocstring].filter(Boolean).join(" · ");
}

function packageTone(status: ToolPackageResolution["status"]) {
  if (status === "available") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "blocked") return "border-rose-200 bg-rose-50 text-rose-700";
  if (status === "missing_selection" || status === "unavailable") return "border-amber-200 bg-amber-50 text-amber-700";
  if (status === "selected_remote") return "border-sky-200 bg-sky-50 text-sky-700";
  return "border-slate-200 bg-slate-50 text-slate-500";
}

function packageStatusLabel(status: ToolPackageResolution["status"]) {
  if (status === "available") return "사용 가능";
  if (status === "unavailable") return "카탈로그 없음";
  if (status === "selected_remote") return "원격/이미지";
  if (status === "missing_selection") return "카탈로그 없음";
  if (status === "unused_selection") return "이전 선택";
  return "차단됨";
}

function schemaFieldsFromSchema(schema: JsonObject): SchemaField[] {
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : []);
  const properties = schema.properties;
  if (isJsonObject(properties)) {
    return Object.entries(properties).map(([key, value]) => {
      const property = isJsonObject(value) ? value : {};
      return {
        key,
        typeValue: schemaTypeValue(property, value),
        required: required.has(key),
        description: typeof property.description === "string" ? property.description : "",
      };
    });
  }
  return fallbackSchemaEntries(schema).map(([key, value]) => ({
    key,
    typeValue: schemaTypeValue(isJsonObject(value) ? value : {}, value),
    required: required.has(key),
    description: isJsonObject(value) && typeof value.description === "string" ? value.description : "",
  }));
}

function schemaWithFieldDescription(schema: JsonObject, fieldKey: string, description: string): JsonObject {
  const next = cloneJsonObject(schema);
  const hasProperties = isJsonObject(next.properties);
  const rawProperties = hasProperties
    ? next.properties as JsonObject
    : Object.fromEntries(
      fallbackSchemaEntries(next).map(([key, value]) => [
        key,
        isJsonObject(value) ? value : { type: schemaTypeLabel({}, value) },
      ]),
    );
  const rawProperty = hasProperties ? rawProperties[fieldKey] : next[fieldKey];
  const property: JsonObject = isJsonObject(rawProperty) ? { ...rawProperty } : { type: schemaTypeValue({}, rawProperty) };
  const currentType = property.type;
  if (!(typeof currentType === "string" && isSupportedSchemaType(currentType))) {
    property.type = schemaTypeValue(property, rawProperty);
  }
  const trimmed = description.trim();
  if (trimmed) {
    property.description = description;
  } else {
    delete property.description;
  }
  next.type = typeof next.type === "string" ? next.type : "object";
  if (!hasProperties) {
    for (const key of Object.keys(rawProperties)) {
      delete next[key];
    }
  }
  next.properties = { ...rawProperties, [fieldKey]: property };
  return next;
}

function schemaWithFieldType(schema: JsonObject, fieldKey: string, typeValue: SupportedSchemaType): JsonObject {
  const next = cloneJsonObject(schema);
  const hasProperties = isJsonObject(next.properties);
  const rawProperties = hasProperties
    ? next.properties as JsonObject
    : Object.fromEntries(
      fallbackSchemaEntries(next).map(([key, value]) => [
        key,
        isJsonObject(value) ? value : { type: schemaTypeValue({}, value) },
      ]),
    );
  const rawProperty = hasProperties ? rawProperties[fieldKey] : next[fieldKey];
  const property: JsonObject = isJsonObject(rawProperty) ? { ...rawProperty } : {};
  property.type = typeValue;
  next.type = typeof next.type === "string" ? next.type : "object";
  if (!hasProperties) {
    for (const key of Object.keys(rawProperties)) {
      delete next[key];
    }
  }
  next.properties = { ...rawProperties, [fieldKey]: property };
  return next;
}

function schemaTypeValue(property: JsonObject, fallback: unknown): SupportedSchemaType {
  const type = property.type;
  if (typeof type === "string" && isSupportedSchemaType(type)) return type;
  if (Array.isArray(type)) {
    const supported = type.find((item) => typeof item === "string" && isSupportedSchemaType(item));
    if (typeof supported === "string" && isSupportedSchemaType(supported)) return supported;
  }
  if (Array.isArray(fallback)) return "array";
  if (fallback === null) return "string";
  if (typeof fallback === "number") return Number.isInteger(fallback) ? "integer" : "number";
  if (typeof fallback === "boolean") return "boolean";
  if (isJsonObject(fallback) && Object.keys(fallback).length) return "object";
  return "string";
}

function schemaTypeLabel(property: JsonObject, fallback: unknown) {
  return schemaTypeValue(property, fallback);
}

function cloneJsonObject(value: JsonObject): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function formatEditorJson(value: JsonObject) {
  return JSON.stringify(value, null, 2);
}

function isJsonObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function fallbackSchemaEntries(schema: JsonObject) {
  return Object.entries(schema).filter(([key]) => !JSON_SCHEMA_KEYWORDS.has(key));
}

function isSupportedSchemaType(value: string): value is SupportedSchemaType {
  return TOOL_SCHEMA_TYPE_VALUES.has(value);
}

function unsupportedSchemaTypes(schema: JsonObject): string[] {
  const properties = isJsonObject(schema.properties)
    ? schema.properties
    : Object.fromEntries(fallbackSchemaEntries(schema));
  const unsupported = new Set<string>();
  for (const [key, value] of Object.entries(properties)) {
    if (!isJsonObject(value)) continue;
    const type = value.type;
    const types = Array.isArray(type) ? type : typeof type === "string" ? [type] : [];
    for (const item of types) {
      if (!isSupportedSchemaType(item)) unsupported.add(`${key}: ${item}`);
    }
  }
  return [...unsupported];
}
