import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

// localStorage can be unavailable (private modes, embedded contexts) – never crash on it.
const safeStorage = {
  getItem: (key) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key, value) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
  removeItem: (key) => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

export const useUiStore = create(
  persist(
    (set) => ({
      // persisted preferences (UI only – nothing sensitive)
      sidebarCollapsed: false,
      viewMode: 'grid',
      theme: 'system',
      // transient state
      mobileNavOpen: false,
      itemsVersion: 0,
      editor: null, // { mode: 'create' | 'edit', type?, item?, categoryId? }

      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileNav: (open) => set({ mobileNavOpen: open }),
      setViewMode: (viewMode) => set({ viewMode }),
      setTheme: (theme) => set({ theme }),
      bumpItems: () => set((s) => ({ itemsVersion: s.itemsVersion + 1 })),
      openCreate: (preset = {}) => set({ editor: { mode: 'create', ...preset } }),
      openEdit: (item) => set({ editor: { mode: 'edit', item } }),
      closeEditor: () => set({ editor: null }),
    }),
    {
      name: 'keepsafe-ui',
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed, viewMode: s.viewMode, theme: s.theme }),
    },
  ),
);

export function resolveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', resolveTheme(theme) === 'dark');
}
