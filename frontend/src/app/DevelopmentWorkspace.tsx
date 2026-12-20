import { lazy, useEffect, useState } from "react";
import type { DevelopmentPage } from "./workspaceNavigation";

type StudioFocusTab = "settings" | "documents" | "tools" | "test";

const RequestsPage = lazy(() => import("../pages/DevelopmentRequestsPage"));
const AgentBuilderPage = lazy(() => import("../pages/AgentBuilderPage").then((module) => ({ default: module.AgentBuilderPage })));
const StudioTeamTest = lazy(() => import("../pages/StudioTeamTest").then(m => ({ default: m.StudioTeamTest })));

export type DraftFocus = { agentId: string; token: number; detailTab?: StudioFocusTab };

export function DevelopmentWorkspace({ page, studioDraftFocus, active }: {
  active: boolean; page: DevelopmentPage; studioDraftFocus: DraftFocus | null;
}) {
  const [studioVisited, setStudioVisited] = useState(false);
  const [testVisited, setTestVisited] = useState(false);
  useEffect(() => { if (page === "test") setTestVisited(true); else if (page === "studio") setStudioVisited(true); }, [page]);
  return <>
    {active && page === "requests" && <RequestsPage admin={false} />}
    {(page === "studio" || studioVisited) && <div hidden={page !== "studio"}>
      <AgentBuilderPage focusDraftAgentId={studioDraftFocus?.agentId ?? null}
        focusDraftToken={studioDraftFocus?.token ?? 0} focusDraftDetailTab={studioDraftFocus?.detailTab} />
    </div>}
    {(page === "test" || testVisited) && <div hidden={page !== "test"}><StudioTeamTest /></div>}
  </>;
}
