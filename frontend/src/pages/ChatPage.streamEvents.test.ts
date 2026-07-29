import { describe, expect, it } from "vitest";
import { appendVisibleStreamEvent, formatStreamEvent, toStreamEvent, type StreamEvent } from "./chatStreamEvents";

describe("ChatPage stream event helpers", () => {
  it("keeps durable milestones out of token noise", () => {
    const toolEvent = toStreamEvent("tool.completed", {
      seq: 4,
      tool_name: "calculator",
      ok: true,
      elapsed_ms: 12,
      output_preview: "{\"result\":1261}",
    });
    let events: StreamEvent[] = [];

    events = appendVisibleStreamEvent(events, toStreamEvent("token.delta", { seq: 1, token: "답" }));
    events = appendVisibleStreamEvent(events, toStreamEvent("agent.token.delta", { seq: 2, token: "초" }));
    events = appendVisibleStreamEvent(events, toStreamEvent("heartbeat", { seq: 3 }));
    events = appendVisibleStreamEvent(events, toolEvent);

    expect(events).toEqual([toolEvent]);
    expect(formatStreamEvent(toolEvent)).toBe("calculator 완료 · 12ms");
    expect(formatStreamEvent(toStreamEvent("guardrail.checked", { seq: 5 }))).toBe("가드레일 검사");
  });

  it("caps retained stream events for long runs", () => {
    const events = Array.from({ length: 90 }).reduce<StreamEvent[]>(
      (items, _item, index) =>
        appendVisibleStreamEvent(items, toStreamEvent("step.completed", { seq: index + 1, step: `step-${index}` })),
      [],
    );

    expect(events).toHaveLength(80);
    expect(events[0].seq).toBe(11);
  });
});
