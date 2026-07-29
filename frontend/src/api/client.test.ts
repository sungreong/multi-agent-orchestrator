import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch, defaultApiBaseUrl } from "./client";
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
  });
});
