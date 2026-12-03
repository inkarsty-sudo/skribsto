import { create } from "zustand";
import type { ThemeName } from "../types";

export interface Toast {
  id: number;
  kind: "error" | "info" | "success";
  text: string;
}

interface UIState {
  theme: ThemeName;
  toasts: Toast[];
  setTheme: (theme: ThemeName) => void;
  toast: (kind: Toast["kind"], text: string) => void;
  dismiss: (id: number) => void;
}

let nextToastId = 1;

export const useUI = create<UIState>((set) => ({
  theme: (document.documentElement.dataset.theme as ThemeName) || "dark",
  toasts: [],

  setTheme: (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("skribsto.theme", theme);
    } catch {
      /* storage unavailable — theme simply won't persist */
    }
    set({ theme });
  },

  toast: (kind, text) => {
    const id = nextToastId++;
    set((state) => ({ toasts: [...state.toasts, { id, kind, text }] }));
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
    }, 6000);
  },

  dismiss: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));
