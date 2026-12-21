import type { User } from "../types/domain";
import { useCallback, useEffect, useReducer } from "react";
import { canEnter, currentRoute, initialNavigation, navigate, resolvePath, type Area, type Page } from "./workspaceNavigation";

function entryPage(role: User["role"], key: string) {
  let last = "";
  if (location.pathname === "/") {
    try { last = localStorage.getItem(key) ?? ""; } catch { /* Storage may be unavailable. */ }
  }
  return resolvePath(location.pathname, role, last);
}

export function useWorkspaceRoute(role: User["role"], userId: string) {
  const key = "workspace:last-page:" + userId;
  const [state, dispatch] = useReducer(navigate, initialNavigation,
    initial => navigate(initial, entryPage(role, key)));
  const navigation = !canEnter(state.area, role) ? navigate(state, "chat") : state;
  const route = currentRoute(navigation);
  useEffect(() => {
    const restore = () => {
      const target = entryPage(role, key);
      const path = currentRoute(navigate(initialNavigation, target)).path;
      if (location.pathname !== path) history.replaceState(null, "", path + location.search + location.hash);
      dispatch(target);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [role, key]);
  useEffect(() => {
    document.title = route.label + " · Agent Platform";
    if (navigation.area === "operations" || navigation.area === "development") {
      try { localStorage.setItem(key, route.path); } catch { /* Navigation also works without storage. */ }
    }
  }, [route, navigation.area, key]);
  const setTab = useCallback((target: Area | Page) => {
    const next = navigate(navigation, target);
    if (!canEnter(next.area, role)) return;
    const path = currentRoute(next).path;
    if (path !== location.pathname) history.pushState(null, "", path);
    dispatch(target);
  }, [role, navigation]);
  return { navigation, setTab, route };
}
