import { create } from "zustand";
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
    getStorage()?.removeItem("access_token");
    getStorage()?.removeItem("user");
    set({ token: null, user: null });
  },
}));
