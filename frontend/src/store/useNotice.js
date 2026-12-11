import { create } from "zustand";

// A single transient message shown at the top of the page (e.g. rate limit hit).
export const useNotice = create((set) => ({
  message: null,
  show: (message) => set({ message }),
  clear: () => set({ message: null }),
}));
