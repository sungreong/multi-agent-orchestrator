import type { QueryClient } from "@tanstack/react-query";
import { approvePublishRequest, rejectPublishRequest } from "../../api/endpoints";
import type { PublishRequestDetail } from "../../types/domain";

export async function refreshReleases(client: QueryClient) {
  await Promise.all(["release-models", "publish-requests", "publish-request", "mine-agents", "admin-agents", "hub-agents"]
    .map(key => client.invalidateQueries({ queryKey: [key] })));
}

export async function reviewRelease(client: QueryClient, detail: PublishRequestDetail, action: "approve" | "reject", comment: string) {
  const { id } = detail.request;
  try {
    if (action === "approve") await approvePublishRequest(id, comment.trim());
    else await rejectPublishRequest(id, comment.trim());
  } finally {
    await refreshReleases(client);
  }
}
