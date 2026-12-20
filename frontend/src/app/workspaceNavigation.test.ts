import { describe, expect, it } from "vitest";
import { currentRoute, initialNavigation, navigate, resolvePath, workspaceMenu } from "./workspaceNavigation";

describe("작업 영역 전환", () => {
  it("기본 주소만 마지막 일반 메뉴를 복원하고 직접 연 링크를 우선한다", () => {
    expect(resolvePath("/", "user")).toBe("chat");
    expect(resolvePath("/", "user", "/studio/test")).toBe("test");
    expect(resolvePath("/", "admin", "/admin/users")).toBe("chat");
    expect(resolvePath("/", "admin", "https://example.org/")).toBe("chat");
    expect(resolvePath("/hub", "user", "/studio")).toBe("hub");
    expect(resolvePath("/admin/publish", "admin", "/hub")).toBe("publish");
    expect(resolvePath("/admin/publish", "user", "/hub")).toBe("chat");
  });

  it("다른 영역을 열어도 양쪽 마지막 화면을 기억한다", () => {
    const hub = navigate(initialNavigation, "hub");
    const test = navigate(hub, "test");
    const back = navigate(test, "operations");
    expect(back[back.area]).toBe("hub");
    expect(navigate(back, "development")).toEqual(test);
    expect(navigate(test, "chat").area).toBe("operations");
    expect(navigate(hub, "admin").area).toBe("admin");
  });

  it("운영 메뉴와 개발 메뉴를 구분하고 관리자 권한을 확인한다", () => {
    expect(workspaceMenu("operations", "admin", { publish: 2, users: 1 }).map(i => i.id)).toEqual(["chat", "hub", "issues", "notices"]);
    expect(workspaceMenu("development", "user", { publish: 2, users: 1 }).map(i => i.id)).toEqual(["studio", "test", "requests"]);
    expect(workspaceMenu("management", "operator", { publish: 0, users: 0, tickets: 3 }).find(i => i.id === "tickets")?.badgeCount).toBe(3);
    expect(workspaceMenu("admin", "user", { publish: 2, users: 1 })).toEqual([]);
    expect(workspaceMenu("admin", "operator", {publish: 2, users: 1})).toEqual([]);
    expect(resolvePath("/admin/users", "operator")).toBe("chat");
    expect(resolvePath("/admin/issues", "operator")).toBe("incidents");
    expect(workspaceMenu("management", "operator", {publish: 2, users: 1})[1]).toMatchObject({id:"publish", badgeCount:2});
    expect(workspaceMenu("admin", "admin", {publish: 2, users: 1})[0]).toMatchObject({id:"users", badgeCount:1});
  });

  it("모든 화면의 고유 주소를 복원하고 관리자 주소를 보호한다", () => {
    const paths = new Set<string>();
    for (const area of ["operations", "development", "management", "admin"] as const) {
      for (const { id, path } of workspaceMenu(area, "admin", { publish: 0, users: 0 })) {
        expect(paths.has(path)).toBe(false);
        paths.add(path);
        expect(resolvePath(path + "/", "admin")).toBe(id);
        expect(resolvePath(path, "user")).toBe(area === "admin" || area === "management" ? "chat" : id);
        expect(resolvePath(path, "operator")).toBe(area === "admin" ? "chat" : id);
        expect(currentRoute(navigate(initialNavigation, id)).path).toBe(path);
      }
    }
    expect(resolvePath("/unknown", "admin")).toBe("chat");
  });
});
