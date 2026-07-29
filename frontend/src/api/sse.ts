export function parseSseChunk(chunk: string): { event: string; data: Record<string, unknown> } | null {
  const lines = chunk.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith(":"));
  if (!lines.length) return null;
  const event = fieldValue(lines.find((line) => line.startsWith("event:")), "event") ?? "message";
  const data = lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => fieldValue(line, "data") ?? "")
    .join("\n");
  if (!data) return { event, data: {} };
  try {
    const parsed = JSON.parse(data);
    return { event, data: isRecord(parsed) ? parsed : { value: parsed } };
  } catch {
    throw new Error("스트림 이벤트 데이터를 해석하지 못했습니다.");
  }
}

function fieldValue(line: string | undefined, field: string) {
  if (!line?.startsWith(`${field}:`)) return undefined;
  return line.slice(field.length + 1).replace(/^ /, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
