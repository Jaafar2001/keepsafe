const DAY = 24 * 60 * 60 * 1000;

export function formatDate(value, options = {}) {
  if (!value) return '';
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', ...options });
}

export function formatDateTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "just now", "5 min ago", "3 days ago", or a date for anything older than a month. */
export function timeAgo(value, now = Date.now()) {
  if (!value) return '';
  const diff = now - new Date(value).getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / 3_600_000)} h ago`;
  if (diff < 30 * DAY) {
    const days = Math.floor(diff / DAY);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }
  return formatDate(value);
}

/** Whole days from today until `value` (negative when in the past), by calendar day. */
export function daysUntil(value, now = new Date()) {
  if (!value) return null;
  const target = new Date(value);
  const startOf = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((startOf(target) - startOf(now)) / DAY);
}

export function expiryLabel(value, now = new Date()) {
  const days = daysUntil(value, now);
  if (days === null) return null;
  if (days < 0) return { text: `Expired ${formatDate(value)}`, tone: 'danger' };
  if (days === 0) return { text: 'Expires today', tone: 'danger' };
  if (days === 1) return { text: 'Expires tomorrow', tone: 'warn' };
  if (days <= 30) return { text: `Expires in ${days} days`, tone: 'warn' };
  return { text: `Expires ${formatDate(value)}`, tone: 'muted' };
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Value for <input type="date"> from an ISO date. */
export function toDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Value for <input type="datetime-local"> in local time. */
export function toDateTimeInput(value) {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A date-input value ("2030-05-01") as an ISO timestamp at local midday, avoiding timezone day-shifts. */
export function fromDateInput(value) {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).toISOString();
}

export function fileExtension(name) {
  const match = /\.([a-z0-9]{1,8})$/i.exec(name || '');
  return match ? match[1].toLowerCase() : '';
}

export function initials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}
