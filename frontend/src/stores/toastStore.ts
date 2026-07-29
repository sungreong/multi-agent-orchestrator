import { create } from "zustand";

export type ToastKind = "success" | "info" | "warning" | "error";

export type Toast = {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs?: number;
  action?: {
    label: string;
    onClick: () => void;
  };
};

type ToastInput = Omit<Toast, "id"> & { id?: string };

type ToastState = {
  toasts: Toast[];
  show: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
  clear: () => void;
};

let toastSequence = 0;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  show: (toast) => {
    const { id: providedId, ...rest } = toast;
    const id = providedId ?? `toast-${Date.now()}-${toastSequence++}`;
    set((state) => ({
      toasts: [...state.toasts.filter((item) => item.id !== id), { id, ...rest }].slice(-4),
    }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
  clear: () => set({ toasts: [] }),
}));
