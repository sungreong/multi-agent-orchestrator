import { useAuthStore } from "../stores/authStore";
import { parseSseChunk } from "./sse";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ??
  defaultApiBaseUrl();

type BrowserLocation = Pick<Location, "protocol" | "hostname" | "port">;

export function defaultApiBaseUrl(location: BrowserLocation | undefined = browserLocation()) {
  if (!location) return "http://127.0.0.1:8000";
  if (usesLocalBackendPort(location.port)) return `${location.protocol}//${location.hostname}:8000`;
  return "";
}

function browserLocation() {
  return typeof window === "undefined" ? undefined : window.location;
}

function usesLocalBackendPort(port: string) {
  return port === "5173" || port === "5174" || port === "5175" || port === "15173";
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = useAuthStore.getState().token;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetchApi(`${API_BASE_URL}${path}`, { ...init, headers });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401 && token && token === useAuthStore.getState().token) {
      useAuthStore.getState().logout();
    }
    throw new Error(formatApiError(error, response.status));
  }
  return response.json() as Promise<T>;
}

async function fetchApi(input: RequestInfo | URL, init?: RequestInit) {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new Error(formatNetworkError(error));
  }
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function formatNetworkError(error: unknown) {
  if (error instanceof TypeError && error.message === "Failed to fetch") {
    return "API 서버에 연결하지 못했습니다. 백엔드가 재시작 중인지 또는 네트워크 상태를 확인하세요.";
  }
  return error instanceof Error ? error.message : "API 서버에 연결하지 못했습니다.";
}

function formatApiError(error: unknown, statusCode: number) {
  if (!error || typeof error !== "object") {
    return `요청 처리에 실패했습니다. (${statusCode})`;
  }
  const direct = error as { detail?: unknown; message?: unknown };
  if (typeof direct.detail === "string") return direct.detail;
  if (typeof direct.message === "string") return direct.message;
  const payload = (error as { error?: { message?: string; details?: unknown } }).error;
  if (!payload) {
    const detailText = formatValidationDetails(direct.detail);
    return detailText || `요청 처리에 실패했습니다. (${statusCode})`;
  }
  const detailText = formatValidationDetails(payload.details);
  return detailText || payload.message || `요청 처리에 실패했습니다. (${statusCode})`;
}

function formatValidationDetails(details: unknown) {
  if (!Array.isArray(details)) return "";
  return details
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const detail = item as { loc?: unknown; msg?: unknown };
      const loc = Array.isArray(detail.loc)
        ? detail.loc.filter((part) => part !== "body").join(".")
        : "";
      const message = typeof detail.msg === "string" ? detail.msg : "";
      return [loc, message].filter(Boolean).join(": ");
    })
    .filter(Boolean)
    .join(" / ");
}

export async function streamPost(
  path: string,
  body: unknown,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  const token = useAuthStore.getState().token;
  const response = await fetchApi(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401 && token && token === useAuthStore.getState().token) {
      useAuthStore.getState().logout();
    }
    throw new Error(formatApiError(error, response.status));
  }
  if (!response.body) {
    throw new Error("스트림 응답을 열 수 없습니다. 잠시 후 다시 시도하세요.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const runStream = path === "/api/chat/runs/stream" || path === "/api/studio/runs/stream";
  let terminal = false;
  const processChunk = (chunk: string) => {
    const parsed = parseSseChunk(chunk);
    if (!parsed || terminal) return;
    terminal = runStream &&
      ["run.completed", "run.failed", "guardrail.blocked"].includes(parsed.event);
    onEvent(parsed.event, parsed.data);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop() ?? "";
      chunks.forEach(processChunk);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processChunk(buffer);
    if (runStream && !terminal && !options.signal?.aborted) {
      throw new Error("응답이 완료되기 전에 연결이 끊어졌습니다.");
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
