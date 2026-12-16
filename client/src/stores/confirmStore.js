import { create } from 'zustand';

/**
 * Promise-based confirmation dialog:
 *   if (await confirm({ title: 'Delete item?', confirmLabel: 'Delete', tone: 'danger' })) { … }
 */
export const useConfirmStore = create((set, get) => ({
  request: null,
  open: (options) =>
    new Promise((resolve) => {
      get().request?.resolve(false);
      set({ request: { ...options, resolve } });
    }),
  settle: (value) => {
    get().request?.resolve(value);
    set({ request: null });
  },
}));

export const confirm = (options) => useConfirmStore.getState().open(options);
