import type { User } from "../types/domain";
import { BadgeCheck, Flag, Megaphone, Bot, BookOpenText, Building2, ClipboardCheck, ClipboardList, FlaskConical, LayoutDashboard,
  MessagesSquare, Settings2, SlidersHorizontal, Users, Wrench } from "lucide-react";

const menus = {
  operations: [
    { id: "chat", path: "/chat", label: "채팅", icon: MessagesSquare },
    { id: "hub", path: "/hub", label: "에이전트 Hub", icon: Building2 },
    { id: "issues", path: "/issues", label: "운영 이슈", icon: Flag },
    { id: "notices", path: "/notices", label: "공지사항", icon: Megaphone },
  ],
  development: [
    { id: "studio", path: "/studio", label: "제작·배포 관리", icon: Bot },
    { id: "test", path: "/studio/test", label: "팀 테스트", icon: FlaskConical },
    { id: "requests", path: "/studio/requests", label: "개발 게시판", icon: ClipboardList },
  ],
  management: [
    { id: "dashboard", path: "/admin", label: "운영 현황", icon: LayoutDashboard },
    { id: "publish", path: "/admin/publish", label: "배포 검토", icon: ClipboardCheck },
    { id: "incidents", path: "/admin/issues", label: "운영 이슈 관리", icon: Flag },
    { id: "tickets", path: "/admin/requests", label: "개발 요청 관리", icon: ClipboardList },
    { id: "announcements", path: "/admin/notices", label: "공지 관리", icon: Megaphone },
  ],
  admin: [
    { id: "users", path: "/admin/users", label: "사용자·가입 요청", icon: Users },
    { id: "agents", path: "/admin/agents", label: "공식 에이전트", icon: Bot },
    { id: "catalog", path: "/admin/catalog", label: "공개 Hub", icon: BadgeCheck },
    { id: "tools", path: "/admin/tools", label: "도구", icon: Wrench },
    { id: "models", path: "/admin/models", label: "모델", icon: SlidersHorizontal },
    { id: "settings", path: "/admin/settings", label: "실행 설정", icon: Settings2 },
    { id: "guides", path: "/admin/guides", label: "도움말", icon: BookOpenText },
  ],
} as const;

export type Area = keyof typeof menus;
type Navigation = { area: Area } & { [K in Area]: typeof menus[K][number]["id"] };
export type OperationsPage = Navigation["operations"];
export type DevelopmentPage = Navigation["development"];
export type AdminTab = Navigation["admin" | "management"];
export function canOperate(role?: User["role"]) {
  return role === "operator" || role === "admin";
}
export function canEnter(area: Area, role: User["role"]) {
  if (area === "admin") return role === "admin";
  return area !== "management" || canOperate(role);
}
export type Page = Navigation[Area];
export const initialNavigation: Navigation = {
  area: "operations", operations: "chat", development: "studio", management: "dashboard", admin: "users",
};

const routes = Object.values(menus).flat();

export function navigate(state: Navigation, target: Area | Page): Navigation {
  for (const area of Object.keys(menus) as Area[]) {
    if (target === area) return { ...state, area };
    if (menus[area].some(item => item.id === target)) return { ...state, area, [area]: target };
  }
  return state;
}

export function findRoute(path: string) {
  return routes.find(item => item.path === path.replace(/\/+$/, ""));
}

export function resolvePath(path: string, role: User["role"], lastPath = ""): Page {
  const route = findRoute(path === "/" ? lastPath : path);
  if (!route) return "chat";
  const { area } = navigate(initialNavigation, route.id);
  if (!canEnter(area, role) || (path === "/" && (area === "admin" || area === "management"))) return "chat";
  return route.id;
}

export function currentRoute(state: Navigation) {
  return routes.find(item => item.id === state[state.area])!;
}

export function workspaceMenu(area: Area, role: User["role"], pending: { publish: number; users: number; issues?: number; incidents?: number; tickets?: number; requests?: number }) {
  if (!canEnter(area, role)) return [];
  return menus[area].map(item => ({
    ...item, badgeCount: item.id === "issues" || item.id === "incidents" || item.id === "publish" || item.id === "users" || item.id === "tickets" || item.id === "requests" ? pending[item.id] ?? 0 : 0,
  }));
}
