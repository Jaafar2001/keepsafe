import axios from 'axios';

const CSRF_COOKIE = 'ks_csrf';

export function readCookie(name) {
  const match = document.cookie.split('; ').find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null;
}

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 120000,
  headers: { Accept: 'application/json' },
});

let csrfPromise = null;
async function ensureCsrf() {
  if (readCookie(CSRF_COOKIE)) return readCookie(CSRF_COOKIE);
  csrfPromise ||= api.get('/auth/csrf').finally(() => {
    csrfPromise = null;
  });
  await csrfPromise;
  return readCookie(CSRF_COOKIE);
}

// Copy the CSRF cookie into a header on every state-changing request.
api.interceptors.request.use(async (config) => {
  const method = (config.method || 'get').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const token = await ensureCsrf();
    if (token) config.headers['X-CSRF-Token'] = token;
  }
  return config;
});

let onUnauthorized = null;
/** Registered by the auth store so an expired session sends the user to sign in. */
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.error?.code;
    const url = error.config?.url || '';
    if (status === 401 && onUnauthorized && !url.startsWith('/auth/login') && !url.startsWith('/auth/me')) {
      onUnauthorized(code);
    }
    // Blob responses (downloads) carry JSON errors as a Blob – decode them.
    if (error.response?.data instanceof Blob && error.response.data.type?.includes('json')) {
      try {
        error.response.data = JSON.parse(await error.response.data.text());
      } catch {
        /* keep original */
      }
    }
    return Promise.reject(error);
  },
);

/** Human-readable message for any API error. */
export function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (error?.response?.data?.error?.message) return error.response.data.error.message;
  if (error?.code === 'ECONNABORTED') return 'The request timed out. Check your connection and try again.';
  if (error?.message === 'Network Error') return 'Cannot reach the server. Check your connection.';
  return fallback;
}

/** Field-level errors from a 400 response, keyed by field name. */
export function fieldErrors(error) {
  const details = error?.response?.data?.error?.details;
  if (!Array.isArray(details)) return {};
  return details.reduce((acc, d) => ({ ...acc, [d.field]: acc[d.field] || d.message }), {});
}
