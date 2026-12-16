import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bell, BellPlus, Check, Pencil, Repeat, RotateCcw, Trash2 } from 'lucide-react';
import { remindersApi, itemsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { daysUntil, formatDate } from '../lib/format';
import { cn } from '../lib/cn';
import { toast } from '../stores/toastStore';
import { confirm } from '../stores/confirmStore';
import { useUiStore } from '../stores/uiStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useOpenItem } from '../components/items/ItemViews';
import { ReminderForm } from '../components/reminders/ReminderForm';
import { Button, IconButton } from '../components/ui/Button';
import { Badge, EmptyState, PageSpinner } from '../components/ui/Feedback';

const TABS = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Done' },
];

/** Group reminders under human date headings: Today, Tomorrow, This week, then by month. */
function groupByWhen(reminders, status) {
  const groups = new Map();
  for (const r of reminders) {
    const d = daysUntil(r.remindAt);
    let key;
    if (status === 'done') key = new Date(r.remindAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    else if (d < 0) key = 'Overdue';
    else if (d === 0) key = 'Today';
    else if (d === 1) key = 'Tomorrow';
    else if (d <= 7) key = 'Next 7 days';
    else key = new Date(r.remindAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()];
}

export function RemindersPage() {
  useDocumentTitle('Reminders');
  const [params, setParams] = useSearchParams();
  const status = TABS.some((t) => t.value === params.get('status')) ? params.get('status') : 'upcoming';
  const itemsVersion = useUiStore((s) => s.itemsVersion);
  const openItem = useOpenItem();
  const [reminders, setReminders] = useState(null);
  const [counts, setCounts] = useState({});
  const [form, setForm] = useState(null);
  const [itemOptions, setItemOptions] = useState([]);

  const load = useCallback(async () => {
    try {
      const [list, overdue] = await Promise.all([remindersApi.list({ status }), remindersApi.list({ status: 'overdue' })]);
      setReminders(list);
      setCounts({ overdue: overdue.length });
    } catch (err) {
      toast.error(errorMessage(err));
      setReminders([]);
    }
  }, [status]);

  useEffect(() => {
    setReminders(null);
    load();
  }, [load, itemsVersion]);

  const openForm = async (reminder) => {
    if (!itemOptions.length) {
      itemsApi.list({ pageSize: 100, sort: 'title_asc' }).then((r) => setItemOptions(r.items)).catch(() => {});
    }
    setForm({ reminder });
  };

  const act = async (fn, message) => {
    try {
      await fn();
      toast.success(message);
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const groups = useMemo(() => (reminders ? groupByWhen(reminders, status) : []), [reminders, status]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reminders</h1>
          <p className="text-sm text-muted">Get notified about renewals, deadlines and dates that matter. Expiry alerts are automatic.</p>
        </div>
        <Button icon={BellPlus} onClick={() => openForm(null)}>
          New reminder
        </Button>
      </header>

      <div className="flex gap-1 border-b border-line" role="tablist" aria-label="Reminder status">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={status === t.value}
            onClick={() => setParams(t.value === 'upcoming' ? {} : { status: t.value }, { replace: true })}
            className={cn(
              '-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm',
              status === t.value ? 'border-spruce font-medium text-ink' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {t.label}
            {t.value === 'overdue' && counts.overdue > 0 && <Badge tone="danger">{counts.overdue}</Badge>}
          </button>
        ))}
      </div>

      {!reminders && <PageSpinner />}
      {reminders && reminders.length === 0 && (
        <EmptyState
          icon={Bell}
          title={status === 'overdue' ? 'Nothing overdue' : status === 'done' ? 'No completed reminders' : 'No upcoming reminders'}
          action={status === 'upcoming' && <Button icon={BellPlus} onClick={() => openForm(null)}>Set a reminder</Button>}
        >
          {status === 'upcoming' ? 'Remind yourself to renew a passport, pay a licence fee or call about a warranty.' : null}
        </EmptyState>
      )}

      {groups.map(([heading, list]) => (
        <section key={heading} aria-label={heading}>
          <h2 className={cn('mb-2 text-sm font-semibold', heading === 'Overdue' ? 'text-danger' : 'text-muted')}>{heading}</h2>
          <ul className="overflow-hidden rounded-xl border border-line bg-surface">
            {list.map((r) => {
              const overdue = !r.isDone && new Date(r.remindAt) < new Date();
              return (
                <li key={r.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="tabular w-14 shrink-0 text-center">
                    <p className={cn('text-xs', overdue ? 'text-danger' : 'text-muted')}>{new Date(r.remindAt).toLocaleDateString(undefined, { month: 'short' })}</p>
                    <p className={cn('text-xl font-semibold leading-tight', r.isDone ? 'text-faint' : 'text-ink')}>{new Date(r.remindAt).getDate()}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate font-medium', r.isDone ? 'text-faint line-through' : 'text-ink')}>{r.title}</p>
                    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                      <span className="tabular">
                        {formatDate(r.remindAt, { weekday: 'short' })}, {new Date(r.remindAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {r.repeat !== 'none' && (
                        <span className="inline-flex items-center gap-1">
                          <Repeat className="size-3.5" aria-hidden /> {r.repeat}
                        </span>
                      )}
                      {r.item && (
                        <button onClick={() => openItem(r.item)} className="truncate text-spruce hover:underline">
                          {r.item.title}
                        </button>
                      )}
                    </p>
                    {r.note && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{r.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center">
                    {r.isDone ? (
                      <IconButton icon={RotateCcw} size="sm" label="Mark not done" onClick={() => act(() => remindersApi.reopen(r.id), 'Reminder reopened')} />
                    ) : (
                      <IconButton icon={Check} size="sm" label="Mark done" onClick={() => act(() => remindersApi.complete(r.id), r.repeat === 'none' ? 'Reminder done' : 'Moved to the next date')} />
                    )}
                    <IconButton icon={Pencil} size="sm" label="Edit reminder" onClick={() => openForm(r)} />
                    <IconButton
                      icon={Trash2}
                      size="sm"
                      label="Delete reminder"
                      onClick={async () => {
                        if (await confirm({ title: 'Delete this reminder?', message: `"${r.title}" will be removed.`, confirmLabel: 'Delete reminder', tone: 'danger' })) {
                          act(() => remindersApi.remove(r.id), 'Reminder deleted');
                        }
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <ReminderForm open={Boolean(form)} onClose={() => setForm(null)} reminder={form?.reminder} items={itemOptions} onSaved={load} />
    </div>
  );
}
