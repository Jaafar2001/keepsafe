import { create } from 'zustand';
import { notificationsApi } from '../api/endpoints';

export const useNotificationStore = create((set, get) => ({
  notifications: [],
  unread: 0,
  loaded: false,

  fetch: async ({ background = false } = {}) => {
    try {
      const { notifications, unread } = await notificationsApi.list({ background });
      const { unread: previousUnread, loaded: wasLoaded } = get();
      set({ notifications, unread, loaded: true });
      return { newCount: wasLoaded ? Math.max(0, unread - previousUnread) : 0 };
    } catch {
      return { newCount: 0 };
    }
  },

  markRead: async (id) => {
    await notificationsApi.markRead(id);
    set((s) => ({
      notifications: s.notifications.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      unread: Math.max(0, s.unread - (s.notifications.find((n) => n.id === id && !n.readAt) ? 1 : 0)),
    }));
  },

  markAllRead: async () => {
    await notificationsApi.markAllRead();
    set((s) => ({ unread: 0, notifications: s.notifications.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })) }));
  },

  clearRead: async () => {
    await notificationsApi.clearRead();
    set((s) => ({ notifications: s.notifications.filter((n) => !n.readAt) }));
  },

  reset: () => set({ notifications: [], unread: 0, loaded: false }),
}));
