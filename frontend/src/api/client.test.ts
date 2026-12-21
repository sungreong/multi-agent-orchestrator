import { afterEach, describe, expect, it, vi } from "vitest";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import { apiFetch, defaultApiBaseUrl, streamPost } from "./client";
import { parseSseChunk } from "./sse";
import { useAuthStore } from "../stores/authStore";

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
});

describe("parseSseChunk", () => {
  it("parses event chunks with comments and JSON data", () => {
    const parsed = parseSseChunk(': keep-alive\nevent: tool.completed\ndata: {"ok":true,"output":{"result":1261}}\n');

    expect(parsed).toEqual({
      event: "tool.completed",
      data: { ok: true, output: { result: 1261 } },
    });
  });

  it("wraps non-object data payloads", () => {
    expect(parseSseChunk("event: token.delta\ndata: \"안녕\"\n")).toEqual({
      event: "token.delta",
      data: { value: "안녕" },
    });
  });

  it("ignores empty comment-only chunks", () => {
    expect(parseSseChunk(": heartbeat\n\n")).toBeNull();
  });
});

describe("defaultApiBaseUrl", () => {
  it("uses the backend port for local development frontends", () => {
    expect(defaultApiBaseUrl({ protocol: "http:", hostname: "127.0.0.1", port: "15173" })).toBe(
      "http://127.0.0.1:8000",
    );
    expect(defaultApiBaseUrl({ protocol: "http:", hostname: "localhost", port: "5173" })).toBe(
      "http://localhost:8000",
    );
  });

  it("uses the same origin when the gateway can proxy API requests", () => {
    expect(defaultApiBaseUrl({ protocol: "http:", hostname: "127.0.0.1", port: "8080" })).toBe("");
    expect(defaultApiBaseUrl({ protocol: "http:", hostname: "127.0.0.1", port: "18080" })).toBe("");
    expect(defaultApiBaseUrl({ protocol: "https:", hostname: "app.example.com", port: "" })).toBe("");
  });
});

describe("apiFetch", () => {
  it("clears stale auth state when the API rejects the token", async () => {
    useAuthStore.getState().setAuth("stale-token", {
      id: "admin-1",
      email: "admin@example.com",
      display_name: "Admin User",
      role: "admin",
      status: "active",
      auth_provider: "mock",
      deactivation_reason: "",
      created_at: "2026-06-09T00:00:00Z",
      updated_at: "2026-06-09T00:00:00Z",
    });
    useToastStore.getState().show({ kind: "info", title: "Private notice" });
    useSelectedAgentsStore.getState().setMaxSelectedAgents(2);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "not_authenticated",
            message: "Authentication required",
          },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    await expect(apiFetch("/api/hub/agents")).rejects.toThrow("Authentication required");

    expect(useAuthStore.getState().token).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useToastStore.getState().toasts).toEqual([]);
    expect(useSelectedAgentsStore.getState().maxSelectedAgents).toBe(5);
  });

  it("ignores an expired response from a previous login", async () => {
    useAuthStore.setState({ token: "older" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 401 }));
    const pending = apiFetch("/api/hub/agents");
    useAuthStore.setState({ token: "newer" });
    await expect(pending).rejects.toThrow();
    expect(useAuthStore.getState().token).toBe("newer");
  });

  it("closes an unfinished event stream when parsing fails", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: {broken}\n\n"));
      },
      cancel,
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
    await expect(streamPost("/stream", {}, vi.fn())).rejects.toThrow("해석");
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it.each(["", "event: run.started\ndata: {}\n\n"])("rejects incomplete chat streams %s", async (body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
    await expect(streamPost("/api/chat/runs/stream", {}, vi.fn())).rejects.toThrow("연결");
  });

  it.each(["run.completed", "run.failed", "guardrail.blocked"])("accepts %s at EOF", async (event) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(`event: ${event}\ndata: {}`));
    const listener = vi.fn();
    await streamPost("/api/chat/runs/stream", {}, listener);
    expect(listener).toHaveBeenCalledWith(event, {});
  });
});
