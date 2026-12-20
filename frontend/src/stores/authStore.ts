import { storeCreation } from "../pages/studioCreation";
import { create } from "zustand";
import { useSelectedAgentsStore } from "./selectedAgentsStore";
import { useToastStore } from "./toastStore";
import type { User } from "../types/domain";

type AuthState = {
  token: string | null;
  user: User | null;
  setAuth: (token: string, user: User) => void;
  logout: () => void;
};

function getStorage() {
  return typeof localStorage === "undefined" ? null : localStorage;
}

const storage = getStorage();
const initialToken = storage?.getItem("access_token") ?? null;
const initialUser = storage?.getItem("user") ?? null;

export const useAuthStore = create<AuthState>((set) => ({
  token: initialToken,
  user: initialUser ? JSON.parse(initialUser) : null,
  setAuth: (token, user) => {
    getStorage()?.setItem("access_token", token);
    getStorage()?.setItem("user", JSON.stringify(user));
    set({ token, user });
  },
  logout: () => {
    storeCreation(useAuthStore.getState().user?.id, null);
    useSelectedAgentsStore.setState(useSelectedAgentsStore.getInitialState());
    useToastStore.getState().clear();
    getStorage()?.removeItem("access_token");
    getStorage()?.removeItem("user");
    set({ token: null, user: null });
  },
}));
