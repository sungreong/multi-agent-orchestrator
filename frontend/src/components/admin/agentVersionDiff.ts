import type { Agent, AgentVersion, PromptAsset, ToolSummary } from "../../types/domain";

export type DiffLine =
  | { type: "context" | "added" | "removed"; text: string; oldLine?: number; newLine?: number }
  | { type: "omitted"; count: number };

export type DiffFileStatus = "added" | "removed" | "modified" | "unchanged";

export type VersionDiffFile = {
  path: string;
  label: string;
  kind: string;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  oldText: string;
  newText: string;
  lines: DiffLine[];
};

export type AgentVersionDiff = {
  previousVersion?: AgentVersion;
  currentVersion: AgentVersion;
  allFiles: VersionDiffFile[];
  files: VersionDiffFile[];
  unchangedCount: number;
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  additions: number;
  deletions: number;
};

type FileDraft = {
  path: string;
  label: string;
  kind: string;
  oldText?: string;
  newText?: string;
};

const MAX_LCS_CELLS = 120000;

export function buildAgentVersionDiff(
  agent: Agent,
  currentVersion: AgentVersion,
  previousVersion?: AgentVersion,
): AgentVersionDiff {
  const drafts = [
    ...baseVersionFiles(agent, currentVersion, previousVersion),
    ...assetFiles(currentVersion.prompt_assets, previousVersion?.prompt_assets ?? []),
  ];
  const allFiles = drafts
    .map((draft) => createDiffFile(draft))
    .sort((left, right) => statusSort(left.status) - statusSort(right.status) || left.path.localeCompare(right.path));
  const files = allFiles.filter((file) => file.status !== "unchanged");

  return {
    previousVersion,
    currentVersion,
    allFiles,
    files,
    unchangedCount: allFiles.length - files.length,
    addedCount: files.filter((file) => file.status === "added").length,
    removedCount: files.filter((file) => file.status === "removed").length,
    modifiedCount: files.filter((file) => file.status === "modified").length,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

export function resolvePreviousPublishVersion(agent: Agent, currentVersion: AgentVersion) {
  if (currentVersion.lifecycle_status === "draft") {
    return agent.versions.find(v => v.id === agent.current_published_version_id);
  }
  const previousId = stringValue(currentVersion.runtime_config_json?.reactivated_from)
    || stringValue(currentVersion.runtime_config_json?.previous_published_version_id);
  if (!previousId && currentVersion.runtime_config_json?.previous_published_version_id === null) return undefined;
  if (previousId) {
    const explicit = agent.versions.find((version) => version.id === previousId);
    if (explicit) return explicit;
  }
  if (currentVersion.lifecycle_status !== "published") {
    const currentPublished = agent.current_published_version_id
      ? agent.versions.find((version) => version.id === agent.current_published_version_id)
      : undefined;
    if (currentPublished && currentPublished.id !== currentVersion.id) return currentPublished;
  }
  return agent.versions
    .filter(
      (version) =>
        version.id !== currentVersion.id &&
        version.lifecycle_status === "published" &&
        version.version_number < currentVersion.version_number,
    )
    .sort((left, right) => right.version_number - left.version_number)[0];
}

function baseVersionFiles(agent: Agent, currentVersion: AgentVersion, previousVersion?: AgentVersion): FileDraft[] {
  const currentIdentity = versionIdentity(currentVersion) ?? agentIdentity(agent);
  const previousIdentity = previousVersion ? versionIdentity(previousVersion) ?? currentIdentity : undefined;
  return [
    {
      path: "agent/profile.json",
      label: "에이전트 정보",
      kind: "profile",
      oldText: previousIdentity ? formatRecord(previousIdentity) : "",
      newText: formatRecord(currentIdentity),
    },
    {
      path: "prompt/system.md",
      label: "시스템 프롬프트",
      kind: "prompt",
      oldText: previousVersion?.system_prompt ?? "",
      newText: currentVersion.system_prompt,
    },
    {
      path: "model/runtime.json",
      label: "운영 모델",
      kind: "model",
      oldText: previousVersion ? formatModel(previousVersion) : "",
      newText: formatModel(currentVersion),
    },
    {
      path: "examples/questions.md",
      label: "대표 질문",
      kind: "examples",
      oldText: previousVersion ? formatExamples(previousVersion.example_questions) : "",
      newText: formatExamples(currentVersion.example_questions),
    },
    {
      path: "tools/connected.txt",
      label: "연결 Tools",
      kind: "tools",
      oldText: previousVersion ? formatTools(previousVersion.tools) : "",
      newText: formatTools(currentVersion.tools),
    },
  ];
}

function assetText(asset?: PromptAsset) {
  if (!asset) return "";
  const meta = asset.document_meta;
  return [
    ...(meta?.version_tag ? ["버전 태그 · " + meta.version_tag] : []),
    ...(meta?.keywords?.length ? ["검색 키워드 · " + meta.keywords.join(", ")] : []),
    asset.content_text ?? "",
  ].join("\n");
}

function assetFiles(currentAssets: PromptAsset[], previousAssets: PromptAsset[]): FileDraft[] {
  const current = keyedAssets(currentAssets);
  const previous = keyedAssets(previousAssets);
  return [...new Set([...previous.keys(), ...current.keys()])].map((path) => {
    const currentAsset = current.get(path);
    const previousAsset = previous.get(path);
    const asset = currentAsset ?? previousAsset;
    return {
      path,
      label: asset?.file_name ?? path,
      kind: asset?.usage_mode ?? "document",
      oldText: assetText(previousAsset),
      newText: previousAsset && currentAsset && previousAsset.checksum !== currentAsset.checksum &&
        previousAsset.content_text === currentAsset.content_text
        ? assetText(currentAsset) + "\n[미리보기 범위 밖의 원문 변경]"
        : assetText(currentAsset),
    };
  });
}

function keyedAssets(assets: PromptAsset[]) {
  const counts = new Map<string, number>();
  const output = new Map<string, PromptAsset>();
  [...assets]
    .sort((left, right) => left.sort_order - right.sort_order || left.file_name.localeCompare(right.file_name))
    .forEach((asset) => {
      const base = `documents/${asset.usage_mode}/${asset.file_name}`;
      const count = (counts.get(base) ?? 0) + 1;
      counts.set(base, count);
      output.set(count === 1 ? base : `${base}#${count}`, asset);
    });
  return output;
}

function createDiffFile(draft: FileDraft): VersionDiffFile {
  const oldText = normalizeText(draft.oldText ?? "");
  const newText = normalizeText(draft.newText ?? "");
  const fullLines = createLineDiff(oldText, newText);
  const additions = fullLines.filter((line) => line.type === "added").length;
  const deletions = fullLines.filter((line) => line.type === "removed").length;
  return {
    path: draft.path,
    label: draft.label,
    kind: draft.kind,
    status: statusFor(oldText, newText, additions, deletions),
    additions,
    deletions,
    oldText,
    newText,
    lines: compactDiffLines(fullLines),
  };
}

export function createLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  if (oldLines.length * newLines.length > MAX_LCS_CELLS) {
    return createPairedLineDiff(oldLines, newLines);
  }

  const dp = Array.from({ length: oldLines.length + 1 }, () => new Array<number>(newLines.length + 1).fill(0));
  for (let oldIndex = oldLines.length - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newLines.length - 1; newIndex >= 0; newIndex -= 1) {
      dp[oldIndex][newIndex] =
        oldLines[oldIndex] === newLines[newIndex]
          ? dp[oldIndex + 1][newIndex + 1] + 1
          : Math.max(dp[oldIndex + 1][newIndex], dp[oldIndex][newIndex + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < oldLines.length || newIndex < newLines.length) {
    if (oldIndex < oldLines.length && newIndex < newLines.length && oldLines[oldIndex] === newLines[newIndex]) {
      lines.push({ type: "context", text: oldLines[oldIndex], oldLine: oldIndex + 1, newLine: newIndex + 1 });
      oldIndex += 1;
      newIndex += 1;
    } else if (
      newIndex >= newLines.length ||
      (oldIndex < oldLines.length && dp[oldIndex + 1][newIndex] >= dp[oldIndex][newIndex + 1])
    ) {
      lines.push({ type: "removed", text: oldLines[oldIndex], oldLine: oldIndex + 1 });
      oldIndex += 1;
    } else {
      lines.push({ type: "added", text: newLines[newIndex], newLine: newIndex + 1 });
      newIndex += 1;
    }
  }
  return lines;
}

function createPairedLineDiff(oldLines: string[], newLines: string[]): DiffLine[] {
  const lines: DiffLine[] = [];
  const maxLength = Math.max(oldLines.length, newLines.length);
  for (let index = 0; index < maxLength; index += 1) {
    const oldLine = oldLines[index];
    const newLine = newLines[index];
    if (oldLine === newLine && oldLine !== undefined) {
      lines.push({ type: "context", text: oldLine, oldLine: index + 1, newLine: index + 1 });
    } else {
      if (oldLine !== undefined) lines.push({ type: "removed", text: oldLine, oldLine: index + 1 });
      if (newLine !== undefined) lines.push({ type: "added", text: newLine, newLine: index + 1 });
    }
  }
  return lines;
}

function compactDiffLines(lines: DiffLine[], contextSize = 3): DiffLine[] {
  const changedIndexes = lines
    .map((line, index) => (line.type === "added" || line.type === "removed" ? index : -1))
    .filter((index) => index >= 0);
  if (!changedIndexes.length) return [];

  const keep = new Set<number>();
  changedIndexes.forEach((index) => {
    for (let offset = -contextSize; offset <= contextSize; offset += 1) {
      const nextIndex = index + offset;
      if (nextIndex >= 0 && nextIndex < lines.length) keep.add(nextIndex);
    }
  });

  const output: DiffLine[] = [];
  let omitted = 0;
  lines.forEach((line, index) => {
    if (keep.has(index)) {
      if (omitted) {
        output.push({ type: "omitted", count: omitted });
        omitted = 0;
      }
      output.push(line);
    } else {
      omitted += 1;
    }
  });
  if (omitted) output.push({ type: "omitted", count: omitted });
  return output;
}

function statusFor(oldText: string, newText: string, additions: number, deletions: number): DiffFileStatus {
  if (!additions && !deletions) return "unchanged";
  if (!oldText && newText) return "added";
  if (oldText && !newText) return "removed";
  return "modified";
}

function statusSort(status: DiffFileStatus) {
  if (status === "modified") return 0;
  if (status === "added") return 1;
  if (status === "removed") return 2;
  return 3;
}

function versionIdentity(version: AgentVersion) {
  const identity = version.runtime_config_json?.agent_identity;
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) return null;
  const record = identity as Record<string, unknown>;
  return {
    name: stringValue(record.name),
    short_description: stringValue(record.short_description),
    long_description: stringValue(record.long_description),
  };
}

function agentIdentity(agent: Agent) {
  return {
    name: agent.name,
    short_description: agent.short_description,
    long_description: agent.long_description,
  };
}

function formatRecord(record: Record<string, unknown>) {
  return Object.entries(record)
    .map(([key, value]) => `${key}: ${formatValue(value)}`)
    .join("\n");
}

function formatModel(version: AgentVersion) {
  return formatRecord({
    provider: version.model_provider,
    model: version.model_name,
    search_mode: version.runtime_config_json?.search_mode ?? "auto",
    temperature: version.temperature,
    max_output_tokens: version.max_output_tokens,
  });
}

function formatExamples(questions: string[]) {
  return questions.map((question, index) => `${index + 1}. ${question}`).join("\n");
}

function formatTools(tools: ToolSummary[]) {
  return tools
    .map((tool, index) => `${index + 1}. ${tool.name} (${tool.tool_type}, v${tool.version_number}, ${tool.status})`)
    .join("\n");
}

function formatValue(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function splitLines(value: string) {
  if (!value) return [];
  return value.split("\n");
}

function normalizeText(value: string) {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd();
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}
