import { create } from 'zustand';
import { authApi } from '../api/endpoints';
import { setUnauthorizedHandler } from '../api/client';
import { toast } from './toastStore';
import { useUiStore } from './uiStore';

export const useAuthStore = create((set, get) => ({
  user: null,
  status: 'loading', // loading | authenticated | anonymous
  registrationEnabled: true,
  limits: { uploadsEnabled: true, maxUploadMb: 25, maxBackupMb: 200, billingEnabled: false },

  init: async () => {
    const [me, config] = await Promise.allSettled([authApi.me(), authApi.config()]);
    if (config.status === 'fulfilled') {
      const c = config.value;
      set({
        registrationEnabled: c.registrationEnabled,
        limits: {
          uploadsEnabled: c.uploadsEnabled !== false,
          maxUploadMb: c.maxUploadMb || 25,
          maxBackupMb: c.maxBackupMb || 200,
          billingEnabled: Boolean(c.billingEnabled),
        },
      });
    }
    if (me.status === 'fulfilled') get().signedIn(me.value.user);
    else set({ user: null, status: 'anonymous' });
  },

  signedIn: (user) => {
    set({ user, status: 'authenticated' });
    if (user?.theme) useUiStore.getState().setTheme(user.theme);
  },

  setUser: (user) => set({ user }),

  login: async (credentials) => {
    const result = await authApi.login(credentials);
    if (result.twoFactorRequired) return { twoFactorRequired: true, challengeToken: result.challengeToken };
    get().signedIn(result.user);
    return { user: result.user };
  },

  completeTwoFactor: async (body) => {
    const result = await authApi.loginTwoFactor(body);
    get().signedIn(result.user);
    return result;
  },

  register: async (body) => {
    const result = await authApi.register(body);
    get().signedIn(result.user);
    return result.user;
  },

  logout: async ({ everywhere = false } = {}) => {
    try {
      await (everywhere ? authApi.logoutAll() : authApi.logout());
    } finally {
      set({ user: null, status: 'anonymous' });
    }
  },

  /** Called by the API client on 401 – the server ended the session. */
  expire: (code) => {
    if (get().status !== 'authenticated') return;
    set({ user: null, status: 'anonymous' });
    toast.info(
      code === 'SESSION_EXPIRED'
        ? 'Your session expired after a period of inactivity. Sign in again to continue.'
        : 'You have been signed out. Sign in again to continue.',
    );
  },
}));

setUnauthorizedHandler((code) => useAuthStore.getState().expire(code));
