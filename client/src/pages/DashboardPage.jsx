import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Repeat, RotateCw, ShieldCheck, Star, TriangleAlert } from 'lucide-react';
import { dashboardApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { ITEM_TYPES, ITEM_TYPE_KEYS } from '../lib/constants';
import { daysUntil, expiryLabel, formatBytes, formatDate, pluralize } from '../lib/format';
import { cn } from '../lib/cn';
import { useAuthStore } from '../stores/authStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useUiStore } from '../stores/uiStore';
import { ItemCard, TypeIcon, useOpenItem } from '../components/items/ItemViews';
import { Badge, EmptyState, Skeleton } from '../components/ui/Feedback';
import { Button } from '../components/ui/Button';

export const TYPE_COLORS = {
  document: '#1f5c52',
  note: '#b8862f',
  link: '#2f6fb0',
  image: '#c0397a',
  code: '#6366f1',
  date: '#e07a1f',
  location: '#65a30d',
};

function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function Panel({ title, action, children, className }) {
  return (
    <section className={cn('rounded-xl border border-line bg-surface', className)}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** One bar split by item type – how the vault is made up, at a glance. */
function Composition({ byType, total }) {
  const navigate = useNavigate();
  const parts = ITEM_TYPE_KEYS.filter((t) => byType[t]).map((t) => ({ type: t, count: byType[t] }));
  if (!total) return null;
  const route = { document: '/documents', note: '/notes', link: '/links', image: '/images' };
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-sunken" role="img" aria-label={parts.map((p) => `${p.count} ${ITEM_TYPES[p.type].plural}`).join(', ')}>
        {parts.map((p) => (
          <span key={p.type} style={{ width: `${(p.count / total) * 100}%`, background: TYPE_COLORS[p.type] }} className="h-full border-r-2 border-surface last:border-r-0" />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {parts.map((p) => (
          <li key={p.type}>
            <button onClick={() => navigate(route[p.type] || `/items?type=${p.type}`)} className="flex items-center gap-1.5 rounded text-sm text-muted hover:text-ink">
              <span className="size-2.5 rounded-sm" style={{ background: TYPE_COLORS[p.type] }} aria-hidden />
              {ITEM_TYPES[p.type].plural}
              <span className="tabular font-medium text-ink">{p.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function QuickAdd() {
  const openCreate = useUiStore((s) => s.openCreate);
  return (
    <div className="flex flex-wrap gap-2">
      {ITEM_TYPE_KEYS.map((type) => {
        const Icon = ITEM_TYPES[type].icon;
        return (
          <button
            key={type}
            onClick={() => openCreate({ type })}
            className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors hover:border-spruce hover:text-spruce"
          >
            <Icon className="size-4" style={{ color: TYPE_COLORS[type] }} aria-hidden />
            {ITEM_TYPES[type].label}
          </button>
        );
      })}
    </div>
  );
}

function AttentionList({ items, overdue }) {
  const open = useOpenItem();
  if (!items.length && !overdue) {
    return <p className="text-sm text-muted">Nothing is expiring soon.</p>;
  }
  return (
    <ul className="flex flex-col gap-1">
      {overdue > 0 && (
        <li>
          <Link to="/reminders?status=overdue" className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-sunken">
            <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden />
            <span className="flex-1 text-ink">{pluralize(overdue, 'overdue reminder')}</span>
          </Link>
        </li>
      )}
      {items.map((item) => {
        const label = expiryLabel(item.expiresAt);
        return (
          <li key={item.id}>
            <button onClick={() => open(item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-sunken">
              <TypeIcon type={item.type} className="size-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate text-ink">{item.title}</span>
              <Badge tone={label.tone}>{label.text}</Badge>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ReminderTimeline({ reminders }) {
  const open = useOpenItem();
  if (!reminders.length) {
    return (
      <p className="text-sm text-muted">
        No upcoming reminders.{' '}
        <Link to="/reminders" className="text-spruce hover:underline">
          Set one
        </Link>
      </p>
    );
  }
  return (
    <ol className="relative flex flex-col gap-4 border-l border-line pl-5">
      {reminders.map((r) => {
        const days = daysUntil(r.remindAt);
        return (
          <li key={r.id} className="relative">
            <span className={cn('absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 border-surface', days <= 1 ? 'bg-brass' : 'bg-line-strong')} aria-hidden />
            <p className="tabular text-xs text-muted">
              {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : formatDate(r.remindAt, { weekday: 'short' })},{' '}
              {new Date(r.remindAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
              {r.repeat !== 'none' && <Repeat className="ml-1.5 inline size-3" aria-label={`repeats ${r.repeat}`} />}
            </p>
            <p className="text-sm font-medium text-ink">{r.title}</p>
            {r.item && (
              <button onClick={() => open(r.item)} className="text-left text-xs text-spruce hover:underline">
                {r.item.title}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function FavouriteList({ items }) {
  const open = useOpenItem();
  return (
    <ul className="grid gap-1 sm:grid-cols-2">
      {items.map((item) => (
        <li key={item.id}>
          <button onClick={() => open(item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-sunken">
            <span className="h-6 w-1 shrink-0 rounded-full" style={{ background: item.category?.color || 'var(--color-line-strong)' }} aria-hidden />
            <TypeIcon type={item.type} className="size-4 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.title}</span>
            <Star className="size-3.5 shrink-0 text-brass" fill="currentColor" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-9 w-72" />
      <Skeleton className="h-5 w-96 max-w-full" />
      <Skeleton className="h-3 w-full" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-72 lg:col-span-2" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}

export function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const itemsVersion = useUiStore((s) => s.itemsVersion);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    dashboardApi
      .get()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useDocumentTitle('Dashboard');
  useEffect(() => {
    load();
  }, [load, itemsVersion]);

  if (error && !data) {
    return (
      <EmptyState icon={TriangleAlert} title="The dashboard didn't load" action={<Button icon={RotateCw} onClick={load}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (!data) return <DashboardSkeleton />;

  const { stats, storage, recent, favorites, expiringSoon, upcomingReminders } = data;
  const firstName = user?.name?.split(' ')[0];
  const attention = expiringSoon.length + stats.overdueReminders;

  if (stats.total === 0 && stats.archived === 0) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <h1 className="text-3xl font-semibold tracking-tight">Welcome, {firstName}</h1>
        <p className="mt-2 text-[17px] text-muted">
          Your vault is ready. Start with the thing you'd least like to lose: a passport scan, a certificate, the Wi-Fi password, where the spare keys are.
        </p>
        <div className="mt-8">
          <QuickAdd />
        </div>
        <p className="mt-8 flex items-center gap-2 text-sm text-muted">
          <ShieldCheck className="size-4 text-spruce" aria-hidden />
          Files and private details are encrypted before they're stored.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-5">
        <div>
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight">
            {greeting()}, {firstName}
          </h1>
          <p className="mt-1.5 text-[16px] text-muted">
            You're keeping <span className="tabular font-medium text-ink">{pluralize(stats.total, 'item')}</span> safe
            {stats.favorites > 0 && <>, {stats.favorites} of them favourites</>}.{' '}
            {attention > 0 ? (
              <span className="text-warn">{pluralize(attention, 'thing needs', 'things need')} your attention.</span>
            ) : (
              'Nothing needs your attention.'
            )}
          </p>
        </div>
        <Composition byType={stats.byType} total={stats.total} />
      </header>

      <section aria-labelledby="quick-add">
        <h2 id="quick-add" className="mb-3 text-[15px] font-semibold">
          Quick add
        </h2>
        <QuickAdd />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">Recently added</h2>
              <Link to="/items" className="text-sm text-spruce hover:underline">
                View all items
              </Link>
            </div>
            <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
              {recent.slice(0, 4).map((item) => (
                <ItemCard key={item.id} item={item} />
              ))}
            </div>
          </section>

          <Panel
            title="Favourites"
            action={
              favorites.length > 0 && (
                <Link to="/favourites" className="text-sm text-spruce hover:underline">
                  View all
                </Link>
              )
            }
          >
            {favorites.length ? (
              <FavouriteList items={favorites} />
            ) : (
              <p className="text-sm text-muted">Star an item to keep it within reach here.</p>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          <Panel title="Needs attention" action={<TriangleAlert className={cn('size-4', attention ? 'text-warn' : 'text-faint')} aria-hidden />}>
            <AttentionList items={expiringSoon} overdue={stats.overdueReminders} />
          </Panel>
          <Panel
            title="Upcoming reminders"
            action={
              <Link to="/reminders" className="inline-flex items-center gap-1 text-sm text-spruce hover:underline">
                <Bell className="size-3.5" aria-hidden /> All
              </Link>
            }
          >
            <ReminderTimeline reminders={upcomingReminders} />
          </Panel>
          <Panel title="Storage">
            <div className="flex items-baseline justify-between text-sm">
              <span className="tabular text-ink">{formatBytes(storage.used)}</span>
              <span className="tabular text-muted">of {formatBytes(storage.quota)}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken">
              <div className="h-full rounded-full bg-spruce" style={{ width: `${Math.max(1.5, Math.min(100, (storage.used / storage.quota) * 100))}%` }} />
            </div>
            <p className="mt-2 text-sm text-muted">
              {pluralize(storage.files, 'encrypted file')}
              {stats.archived > 0 && <>, {stats.archived} archived</>}
              {stats.trashed > 0 && <>, {stats.trashed} in trash</>}
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
