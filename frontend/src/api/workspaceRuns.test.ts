import { afterEach, expect, it, vi } from "vitest";
import { runChatSession, runStudioTest } from "./workspaceRuns";

afterEach(() => { vi.restoreAllMocks(); });

it("운영 대화와 테스트의 전송 경로와 대화 ID를 분리한다", async () => {
  const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response("event: run.completed\ndata: {}\n\n"));
  const chat = { session_id: "live", input_message: "hello", execution_mode: "auto_graph",
    selected_agent_version_ids: ["a", "b"] };
  await runChatSession(chat, vi.fn());
  const dynamic = JSON.parse(JSON.stringify(chat));
  await runStudioTest(dynamic, vi.fn());
  expect(send.mock.calls[0][0]).toMatch(/\/api\/chat\/runs\/stream$/);
  expect(send.mock.calls[1][0]).toMatch(/\/api\/studio\/runs\/stream$/);
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).session_id).toBe("live");
  expect(JSON.parse(String(send.mock.calls[1][1]?.body))).not.toHaveProperty("session_id");
});
