import {
  History,
  LogOut,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";
import { apiFetch } from "../api/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, lazy, useRef, useState } from "react";
import { useAdminNotifications } from "./useAdminNotifications";
import { useOperations } from "./useOperations";
import { DevelopmentWorkspace, type DraftFocus } from "./DevelopmentWorkspace";
import { WorkspaceTabs, followLink } from "./WorkspaceTabs";
import { useWorkspaceRoute } from "./useWorkspaceRoute";
import { canOperate, currentRoute, navigate, workspaceMenu, type AdminTab } from "./workspaceNavigation";
import type { User } from "../types/domain";
import { MockLoginPage } from "../pages/MockLoginPage";
import { useAuthStore } from "../stores/authStore";
import { ToastViewport } from "../components/ToastViewport";

const NoticesPage = lazy(() => import("../pages/ServiceNoticesPage"));
const IncidentsPage = lazy(() => import("../pages/IncidentsPage"));
const RequestsPage = lazy(() => import("../pages/DevelopmentRequestsPage"));
const AdminPage = lazy(() => import("../pages/AdminPublishRequestsPage").then(m => ({ default: m.AdminPublishRequestsPage })));

export function App() {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!user) queryClient.clear();
  }, [queryClient, user]);
  const profile = useQuery({
    queryKey: ["session-profile", user?.id, user?.role],
    queryFn: () => apiFetch<User>("/api/auth/me"),
    enabled: !!user,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  useEffect(() => {
    const current = useAuthStore.getState();
    if (!current.token || !profile.data || current.user?.id !== profile.data.id || current.user.role === profile.data.role) return;
    queryClient.removeQueries({ predicate: query => query.queryKey[0] !== "session-profile" });
    current.setAuth(current.token, profile.data);
  }, [profile.data, queryClient]);
  if (user && profile.isPending) return <p role="status">계정 권한 확인 중…</p>;
  if (user && profile.isError && !profile.data) return <div className="flex gap-2 p-4">
    <button className="button" onClick={() => void profile.refetch()}>계정 권한 다시 확인</button>
    <button className="button" onClick={() => useAuthStore.getState().logout()}>로그아웃</button>
  </div>;
  if (user && profile.data && profile.data.role !== user.role) return null;
  return user ? <Workspace key={user.id + user.role} user={user} /> : <MockLoginPage />;
}

function Workspace({ user }: { user: User }) {
  const logout = useAuthStore((state) => state.logout);
  const privileged = canOperate(user.role);
  const { navigation, setTab, route } = useWorkspaceRoute(user.role, user.id);
  const managing = navigation.area === "admin" || navigation.area === "management";
  const active = navigation.area === "admin" ? navigation.admin : navigation.management;
  const developing = navigation.area === "development";
  const [focus, setFocus] = useState<DraftFocus | null>(null);
  const [operationsVisited, setOperationsVisited] = useState(false);
  const operations = navigation.area === "operations";
  const tab = navigation[navigation.area];
  const [developmentVisited, setDevelopmentVisited] = useState(false);
  useEffect(() => {
    if (developing) setDevelopmentVisited(true);
    if (operations) setOperationsVisited(true);
  }, [operations, developing]);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const onChange = () => {
      if (!media.matches) historyDialog.current?.close();
      setIsMobile(media.matches);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { openNewChat, historyPanel, content } = useOperations(
    user, navigation.operations, operations, operations && (isMobile ? mobileHistoryOpen : !sidebarCollapsed),
    historyDialog, setTab, () => setTab("studio"),
  );
  const pending = useAdminNotifications(user, setTab);
  const tabs = workspaceMenu(navigation.area, user.role, pending);
  const switcher = <WorkspaceTabs role={user.role} signups={pending.users} area={navigation.area} compact={!isMobile && sidebarCollapsed}
    hrefFor={area => currentRoute(navigate(navigation, area)).path} onChange={setTab} requests={pending.requests} pending={pending.publish + pending.tickets + pending.incidents} />;

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-[#f7f7f5]">
      <aside
        className={`hidden h-full min-h-0 shrink-0 overflow-hidden border-r border-slate-200 bg-[#f2f2ef] md:flex md:flex-col ${
          sidebarCollapsed ? "w-16 p-2" : "w-72 p-3 2xl:w-80"
        }`}
      >
        {!isMobile && <div className="mb-3">{switcher}</div>}
        <div className={`mb-3 flex shrink-0 gap-2 ${sidebarCollapsed ? "flex-col" : "items-center"}`}>
          {operations ? <button
            aria-label="새 대화" className={`flex h-10 items-center border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50 ${
              sidebarCollapsed ? "w-10 justify-center px-0" : "flex-1 gap-2 px-3"
            }`}
            style={{ borderRadius: 8 }}
            onClick={openNewChat}
            title="새 대화"
          >
            <MessageSquarePlus size={17} />
            {sidebarCollapsed ? null : "새 대화"}
          </button> : !sidebarCollapsed && <strong className="flex flex-1 items-center px-3 text-sm">{managing ? (navigation.area === "admin" ? "시스템 관리" : "운영 관리") : "Agent Studio"}</strong>}
          <button
            className="button h-10 w-10 shrink-0 px-0"
            aria-label={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            title={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            onClick={() => setSidebarCollapsed((value) => !value)}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <nav className="grid min-h-0 gap-1 overflow-y-auto">
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <a href={item.path}
                key={item.id}
                aria-current={tab === item.id ? "page" : undefined}
                aria-label={
                  item.badgeCount
                    ? `${item.label}, 처리 대기 ${item.badgeCount}건`
                    : item.label
                }
                className={`flex h-10 items-center text-sm text-slate-700 hover:bg-white ${
                  tab === item.id ? "bg-white font-semibold shadow-sm" : ""
                } ${sidebarCollapsed ? "relative justify-center px-0" : "gap-3 px-3"}`}
                style={{ borderRadius: 8 }}
                title={sidebarCollapsed ? item.label : undefined}
                onClick={event => followLink(event, () => setTab(item.id))}
              >
                <Icon className="shrink-0" size={17} />
                {sidebarCollapsed ? null : <span className="min-w-0 flex-1 text-left">{item.label}</span>}
                {item.badgeCount ? <NavCountBadge count={item.badgeCount} compact={sidebarCollapsed} /> : null}
              </a>
            );
          })}
        </nav>
        {!isMobile && !sidebarCollapsed && operations ? historyPanel : null}
        <div className={`mt-auto shrink-0 border-t border-slate-300 ${sidebarCollapsed ? "pt-2" : "pt-3"}`}>
          {sidebarCollapsed ? null : (
            <>
              <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{user.display_name}</span>
                <span className="shrink-0 rounded bg-white px-2 py-1 text-xs">{{ user: "일반 사용자", operator: "운영자", admin: "관리자" }[user.role]}</span>
              </div>
              <div className="mb-3 truncate text-xs text-slate-500">{user.email}</div>
            </>
          )}
          <button
            className={`button ${sidebarCollapsed ? "h-10 w-10 px-0" : "w-full justify-start"}`}
            onClick={logout}
            title="로그아웃"
          >
            <LogOut size={16} />
            {sidebarCollapsed ? null : "로그아웃"}
          </button>
        </div>
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="shrink-0 border-b border-slate-200 bg-white md:hidden">
          <div className="flex items-center gap-1 px-2 py-1">
            {operations && <button
              className="grid h-11 w-11 place-items-center rounded-lg hover:bg-slate-100"
              aria-label="대화 이력 열기"
              aria-haspopup="dialog"
              onClick={() => {
                setMobileHistoryOpen(true);
                historyDialog.current?.showModal();
              }}
            >
              <History size={20} />
            </button>}
            {isMobile && switcher}
            {operations && <button className="grid h-11 w-11 place-items-center" onClick={openNewChat} aria-label="새 대화">
              <MessageSquarePlus size={19} />
            </button>}
            <button className="grid h-11 w-11 place-items-center" onClick={logout} aria-label="로그아웃">
              <LogOut size={17} />
            </button>
          </div>
          {managing ? <select aria-label="관리 메뉴" value={active}
            className="mx-3 mb-2 h-11 w-[calc(100%-1.5rem)] rounded-lg border border-slate-300 bg-white px-3 text-sm"
            onChange={event => setTab(event.target.value as AdminTab)}>
            {tabs.map(item => <option key={item.id} value={item.id}>{item.label}{item.badgeCount ? ' · 대기 ' + item.badgeCount + '건' : ''}</option>)}
          </select> : <nav aria-label="주 메뉴" className="flex px-2">
            {tabs.map(({ id, path, icon: Icon, label, badgeCount }) => (
              <a href={path}
                key={id}
                aria-current={tab === id ? "page" : undefined}
                className={`flex h-11 min-w-0 flex-1 items-center justify-center gap-1 border-b-2 text-xs ${
                  tab === id ? "border-slate-900 font-semibold text-slate-900" : "border-transparent text-slate-500"
                }`}
                onClick={event => followLink(event, () => setTab(id))}
              >
                <Icon size={15} className="hidden min-[600px]:block" />
                {id === "hub" ? "Hub" : id === "issues" ? "이슈" : label}
                {badgeCount ? <NavCountBadge count={badgeCount} /> : null}
              </a>
            ))}
          </nav>}
        </header>
        <dialog
          ref={historyDialog}
          aria-label="대화 이력"
          className="m-0 h-dvh max-h-dvh w-[min(24rem,100vw)] max-w-full bg-[#f2f2ef] p-3 text-slate-900 backdrop:bg-slate-900/35 open:flex open:flex-col"
          onClose={() => setMobileHistoryOpen(false)}
        >
          <div className="flex items-center gap-2">
            <button className="button h-11 flex-1" onClick={openNewChat}>
              <MessageSquarePlus size={17} /> 새 대화
            </button>
            <button className="button h-11 w-11" onClick={() => historyDialog.current?.close()} aria-label="이력 닫기">
              <X size={18} />
            </button>
          </div>
          {isMobile && mobileHistoryOpen ? historyPanel : null}
        </dialog>
        <section id="operations-panel" role="tabpanel" aria-labelledby="operations-tab" hidden={!operations}
          className={!operations ? "hidden" : navigation.operations === "chat" ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto p-4"}>
          <Suspense fallback={<PageLoadingState label={route.label} />}>{(operations || operationsVisited) && content}</Suspense>
        </section>
        <section id="development-panel" role="tabpanel" aria-labelledby="development-tab" hidden={!developing}
          className={!developing ? "hidden" : "min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5 lg:px-6 2xl:px-8"}>
          <Suspense fallback={<PageLoadingState label={route.label} />}>
            {(developing || developmentVisited) && <DevelopmentWorkspace active={developing} page={navigation.development} studioDraftFocus={focus} />}
          </Suspense>
        </section>
        {privileged && <section id={navigation.area === "admin" ? "admin-panel" : "management-panel"} role="tabpanel" aria-labelledby={navigation.area + "-tab"} hidden={!managing}
          className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
          <Suspense fallback={<PageLoadingState label={route.label} />}>
            {managing && active === "announcements" && <NoticesPage manage/>}
            {managing && active === "tickets" && <RequestsPage admin />}
            {managing && active === "incidents" && <IncidentsPage admin/>}
            {managing && active !== "announcements" && active !== "incidents" && active !== "tickets" && <AdminPage activeAdminTab={active} setActiveAdminTab={setTab}
              onOpenStudioDraft={(agentId, detailTab) => {
                setFocus(previous => ({ agentId, detailTab, token: (previous?.token ?? 0) + 1 }));
                setTab("studio");
              }} />}
          </Suspense>
        </section>}
      </main>
      <ToastViewport />
    </div>
  );
}

function PageLoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="grid h-full min-h-64 place-items-center text-sm text-slate-500">
      {label} 화면을 불러오는 중입니다.
    </div>
  );
}

function NavCountBadge({ count, compact = false }: { count: number; compact?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-amber-400 text-[11px] font-semibold leading-none text-slate-950 ${
        compact ? "absolute right-0.5 top-0.5 h-4 min-w-4 px-1" : "h-5 min-w-5 px-1.5"
      }`}
      style={{ borderRadius: 999 }}
    >
      {formatNavCount(count)}
    </span>
  );
}

function formatNavCount(count: number) {
  return count > 99 ? "99+" : String(count);
}
