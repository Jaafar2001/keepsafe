import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, CheckCheck, LogOut, Menu as MenuIcon, Monitor, Moon, Plus, Search, Settings, Sun, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { initials, timeAgo } from '../../lib/format';
import { useAuthStore } from '../../stores/authStore';
import { useUiStore } from '../../stores/uiStore';
import { useNotificationStore } from '../../stores/notificationStore';
import { settingsApi } from '../../api/endpoints';
import { Button, IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';

const ITEM_PAGES = ['/items', '/documents', '/notes', '/links', '/images', '/favourites', '/archive', '/trash'];

function GlobalSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const onItemPage = ITEM_PAGES.includes(location.pathname) || location.pathname.startsWith('/categories/');
  const [value, setValue] = useState(onItemPage ? params.get('q') || '' : '');
  const inputRef = useRef(null);

  // Keep the box in sync when navigating.
  useEffect(() => {
    setValue(onItemPage ? params.get('q') || '' : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // Live search on item pages (debounced).
  useEffect(() => {
    if (!onItemPage) return undefined;
    const t = setTimeout(() => {
      const current = params.get('q') || '';
      if (current === value.trim()) return;
      const next = new URLSearchParams(params);
      if (value.trim()) next.set('q', value.trim());
      else next.delete('q');
      next.delete('page');
      setParams(next, { replace: true });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // "/" focuses search from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const submit = (e) => {
    e.preventDefault();
    if (!onItemPage) navigate(`/items${value.trim() ? `?q=${encodeURIComponent(value.trim())}` : ''}`);
  };

  return (
    <form role="search" onSubmit={submit} className="relative w-full max-w-xl">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search your vault…"
        aria-label="Search your vault"
        className="field h-10 pl-9 pr-16"
      />
      {value ? (
        <button type="button" onClick={() => setValue('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-faint hover:text-ink" aria-label="Clear search">
          <X className="size-4" />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 text-xs text-faint sm:block">/</kbd>
      )}
    </form>
  );
}

function NotificationsMenu() {
  const { notifications, unread, fetch, markRead, markAllRead, clearRead } = useNotificationStore();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return undefined;
    fetch();
    const onDown = (e) => !rootRef.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, fetch]);

  const openNotification = async (n) => {
    if (!n.readAt) await markRead(n.id).catch(() => {});
    setOpen(false);
    if (n.itemId) navigate(`?item=${n.itemId}`);
    else navigate('/reminders');
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex size-10 items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-ink"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="tabular absolute right-1.5 top-1.5 min-w-4 rounded-full bg-brass px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="animate-pop absolute right-0 z-40 mt-1 w-[min(92vw,380px)] rounded-xl border border-line bg-surface shadow-xl shadow-ink/10">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Notifications</h2>
            <div className="flex gap-1">
              {unread > 0 && (
                <button onClick={markAllRead} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-sunken hover:text-ink">
                  <CheckCheck className="size-3.5" /> Mark all read
                </button>
              )}
              {notifications.some((n) => n.readAt) && (
                <button onClick={clearRead} className="rounded-md px-2 py-1 text-xs text-muted hover:bg-sunken hover:text-ink">
                  Clear read
                </button>
              )}
            </div>
          </div>
          <ul className="max-h-96 overflow-y-auto py-1">
            {notifications.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted">
                Nothing new. Reminders and expiry alerts will show up here.
              </li>
            )}
            {notifications.map((n) => (
              <li key={n.id}>
                <button onClick={() => openNotification(n)} className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-sunken">
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : n.type === 'expiry' ? 'bg-warn' : 'bg-brass')} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">{n.title}</span>
                    <span className="block text-sm text-muted">{n.message}</span>
                    <span className="mt-0.5 block text-xs text-faint">{timeAgo(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Match system', icon: Monitor },
];

export function Topbar() {
  const navigate = useNavigate();
  const { user, logout, setUser } = useAuthStore();
  const { theme, setTheme, setMobileNav, openCreate } = useUiStore();
  const current = THEMES.find((t) => t.value === theme) || THEMES[2];

  const changeTheme = (value) => {
    setTheme(value);
    settingsApi.preferences({ theme: value }).then(setUser).catch(() => {});
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-paper/90 px-3 backdrop-blur sm:gap-3 sm:px-6">
      <IconButton icon={MenuIcon} label="Open menu" onClick={() => setMobileNav(true)} className="lg:hidden" />
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <Button icon={Plus} onClick={() => openCreate()} className="max-sm:w-10 max-sm:px-0" aria-label="New item">
          <span className="max-sm:sr-only">New item</span>
        </Button>
        <NotificationsMenu />
        <Menu
          className="max-sm:hidden"
          trigger={(props) => <IconButton icon={current.icon} label={`Theme: ${current.label}`} {...props} />}
          items={THEMES.map((t) => ({ label: t.label, icon: t.icon, onClick: () => changeTheme(t.value) }))}
        />
        <Menu
          trigger={(props) => (
            <button
              className="flex size-9 items-center justify-center rounded-full bg-spruce-soft text-sm font-semibold text-spruce hover:ring-2 hover:ring-spruce/30"
              aria-label="Account menu"
              {...props}
            >
              {initials(user?.name) || '?'}
            </button>
          )}
          items={[
            { label: user?.email || 'Account', onClick: () => navigate('/settings') },
            { divider: true, key: 'd1' },
            { label: 'Settings', icon: Settings, onClick: () => navigate('/settings') },
            { label: 'Sign out', icon: LogOut, onClick: () => logout().then(() => navigate('/login')) },
          ]}
        />
      </div>
    </header>
  );
}
