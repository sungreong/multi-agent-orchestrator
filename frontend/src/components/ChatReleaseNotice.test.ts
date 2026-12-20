import { expect, it } from "vitest";
import type { AgentCard } from "../types/domain";
import { reconcileReleases } from "./ChatReleaseNotice";

function release(id: string, n: number) {
  return { agent_id: id, version_id: id + n, version_number: n, name: "같은 이름" } as AgentCard;
}
it("같은 이름을 가진 다른 에이전트로 자동 교체하지 않는다", () => {
  const { next, notices } = reconcileReleases([release("a", 1)], [release("b", 2)]);
  expect(next).toEqual([]);
  expect(notices[0].type).toBe("removed");
});
it("운영 버전을 갱신하면서 기존 팀 순서를 유지하고 같은 알림은 반복하지 않는다", () => {
  const catalog = [release("b", 2), release("a", 3)];
  const { next, notices } = reconcileReleases([release("a", 1), release("b", 2)], catalog);
  expect(next.map(a => a.version_id)).toEqual(["a3", "b2"]);
  expect(notices).toHaveLength(1);
  expect(notices[0].message).toContain("v1 → v3");
  expect(reconcileReleases(next, catalog).notices).toHaveLength(0);
});
