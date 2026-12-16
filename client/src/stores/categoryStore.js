import { create } from 'zustand';
import { categoriesApi } from '../api/endpoints';

export const useCategoryStore = create((set, get) => ({
  categories: [],
  loaded: false,
  loading: false,

  fetch: async ({ force = false } = {}) => {
    if ((get().loaded || get().loading) && !force) return get().categories;
    set({ loading: true });
    try {
      const categories = await categoriesApi.list();
      set({ categories, loaded: true });
      return categories;
    } finally {
      set({ loading: false });
    }
  },

  create: async (body) => {
    const category = await categoriesApi.create(body);
    set((s) => ({ categories: [...s.categories, category].sort((a, b) => a.name.localeCompare(b.name)) }));
    return category;
  },

  update: async (id, body) => {
    const category = await categoriesApi.update(id, body);
    set((s) => ({
      categories: s.categories.map((c) => (c.id === id ? category : c)).sort((a, b) => a.name.localeCompare(b.name)),
    }));
    return category;
  },

  remove: async (id, moveTo) => {
    await categoriesApi.remove(id, moveTo);
    await get().fetch({ force: true });
  },

  reset: () => set({ categories: [], loaded: false }),
}));
