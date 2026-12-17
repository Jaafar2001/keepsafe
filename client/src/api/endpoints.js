import { api } from './client';

const data = (promise) => promise.then((r) => r.data);
const background = { headers: { 'X-Background-Request': '1' } };

export const authApi = {
  config: () => data(api.get('/auth/config')),
  me: () => data(api.get('/auth/me')),
  register: (body) => data(api.post('/auth/register', body)),
  login: (body) => data(api.post('/auth/login', body)),
  loginTwoFactor: (body) => data(api.post('/auth/login/2fa', body)),
  logout: () => api.post('/auth/logout'),
  logoutAll: () => api.post('/auth/logout-all'),
  forgotPassword: (body) => data(api.post('/auth/forgot-password', body)),
  resetPassword: (body) => data(api.post('/auth/reset-password', body)),
  setupTwoFactor: () => data(api.post('/auth/2fa/setup')),
  enableTwoFactor: (body) => data(api.post('/auth/2fa/enable', body)),
  disableTwoFactor: (body) => data(api.post('/auth/2fa/disable', body)),
};

export const itemsApi = {
  list: (params) => data(api.get('/items', { params })),
  get: (id) => data(api.get(`/items/${id}`)).then((d) => d.item),
  create: (body) => data(api.post('/items', body)).then((d) => d.item),
  update: (id, body) => data(api.patch(`/items/${id}`, body)).then((d) => d.item),
  trash: (id) => data(api.delete(`/items/${id}`)).then((d) => d.item),
  favorite: (id, isFavorite) => data(api.post(`/items/${id}/favorite`, { isFavorite })).then((d) => d.item),
  archive: (id) => data(api.post(`/items/${id}/archive`)).then((d) => d.item),
  unarchive: (id) => data(api.post(`/items/${id}/unarchive`)).then((d) => d.item),
  restore: (id) => data(api.post(`/items/${id}/restore`)).then((d) => d.item),
  destroy: (id) => api.delete(`/items/${id}/permanent`),
  emptyTrash: () => data(api.delete('/items/trash')),
  tags: () => data(api.get('/tags')).then((d) => d.tags),
};

export const attachmentsApi = {
  upload: (itemId, files, onProgress) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    return data(
      api.post(`/items/${itemId}/attachments`, form, {
        onUploadProgress: (e) => onProgress?.(e.total ? Math.round((e.loaded / e.total) * 100) : 0),
      }),
    ).then((d) => d.attachments);
  },
  download: (id) => api.get(`/attachments/${id}/download`, { responseType: 'blob' }),
  remove: (id) => api.delete(`/attachments/${id}`),
  usage: () => data(api.get('/storage')),
};

export const categoriesApi = {
  list: () => data(api.get('/categories')).then((d) => d.categories),
  create: (body) => data(api.post('/categories', body)).then((d) => d.category),
  update: (id, body) => data(api.patch(`/categories/${id}`, body)).then((d) => d.category),
  remove: (id, moveTo) => api.delete(`/categories/${id}`, { params: moveTo ? { moveTo } : {} }),
};

export const remindersApi = {
  list: (params) => data(api.get('/reminders', { params })).then((d) => d.reminders),
  create: (body) => data(api.post('/reminders', body)).then((d) => d.reminder),
  update: (id, body) => data(api.patch(`/reminders/${id}`, body)).then((d) => d.reminder),
  complete: (id) => data(api.post(`/reminders/${id}/done`)).then((d) => d.reminder),
  reopen: (id) => data(api.post(`/reminders/${id}/reopen`)).then((d) => d.reminder),
  remove: (id) => api.delete(`/reminders/${id}`),
};

export const notificationsApi = {
  // Polling is marked as background so it doesn't keep an idle session alive.
  list: ({ background: bg = false } = {}) => data(api.get('/notifications', bg ? background : undefined)),
  markRead: (id) => api.post(`/notifications/${id}/read`),
  markAllRead: () => api.post('/notifications/read-all'),
  clearRead: () => api.delete('/notifications'),
};

export const dashboardApi = { get: () => data(api.get('/dashboard')) };

export const settingsApi = {
  profile: (body) => data(api.patch('/settings/profile', body)).then((d) => d.user),
  preferences: (body) => data(api.patch('/settings/preferences', body)).then((d) => d.user),
  changePassword: (body) => data(api.post('/settings/password', body)),
  sessions: () => data(api.get('/settings/sessions')).then((d) => d.sessions),
  revokeSession: (id) => api.delete(`/settings/sessions/${id}`),
  deleteAccount: (body) => api.delete('/settings/account', { data: body }),
};

export const backupApi = {
  export: (body) => api.post('/backup/export', body, { responseType: 'blob' }),
  import: (file, passphrase) => {
    const form = new FormData();
    form.append('passphrase', passphrase);
    form.append('file', file);
    return data(api.post('/backup/import', form)).then((d) => d.summary);
  },
};

export const billingApi = {
  summary: () => data(api.get('/billing')),
  checkout: (interval) => data(api.post('/billing/checkout', { interval })),
  verify: (reference) => data(api.post('/billing/verify', { reference })),
  cancel: () => data(api.post('/billing/cancel')),
  manage: () => data(api.post('/billing/manage')).then((d) => d.link),
};
