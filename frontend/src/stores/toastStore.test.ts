import { afterEach, describe, expect, it } from "vitest";
import { useToastStore } from "./toastStore";

afterEach(() => {
  useToastStore.getState().clear();
});

describe("toastStore", () => {
  it("adds and dismisses toast messages", () => {
    const id = useToastStore.getState().show({ kind: "success", title: "저장됨" });

    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0].id).toBe(id);

    useToastStore.getState().dismiss(id);

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("keeps the latest four toast messages", () => {
    Array.from({ length: 5 }, (_, index) => {
      useToastStore.getState().show({ kind: "info", title: `알림 ${index + 1}` });
    });

    expect(useToastStore.getState().toasts.map((toast) => toast.title)).toEqual([
      "알림 2",
      "알림 3",
      "알림 4",
      "알림 5",
    ]);
  });
});
