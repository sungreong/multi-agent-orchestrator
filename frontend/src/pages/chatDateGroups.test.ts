import { describe, expect, it } from "vitest";
import { groupMessagesByLocalDate, localDateKey } from "./chatDateGroups";

describe("chat date groups", () => {
  it("groups consecutive messages by local day and marks today", () => {
    const now = new Date(2026, 5, 1, 12);
    const groups = groupMessagesByLocalDate(
      [
        { created_at: "2026-05-31T10:00:00" },
        { created_at: "2026-05-31T10:01:00" },
        { created_at: "2026-06-01T09:00:00" },
      ],
      now,
    );

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ key: "2026-05-31", isToday: false });
    expect(groups[0].items.map((item) => item.index)).toEqual([0, 1]);
    expect(groups[1]).toMatchObject({ key: "2026-06-01", isToday: true });
    expect(groups[1].label).toContain("오늘");
  });

  it("falls back to today when a message has no usable created_at", () => {
    const now = new Date(2026, 5, 1, 12);

    expect(localDateKey(undefined, now)).toBe("2026-06-01");
    expect(localDateKey("not-a-date", now)).toBe("2026-06-01");
  });
});
