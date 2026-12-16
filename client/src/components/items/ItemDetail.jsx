import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Archive, ArchiveRestore, BellPlus, Check, Copy, Download, ExternalLink, Eye, FileQuestion, MapPin, Paperclip,
  Pencil, Repeat, RotateCcw, Star, Trash2,
} from 'lucide-react';
import { ITEM_TYPES } from '../../lib/constants';
import { expiryLabel, formatBytes, formatDate, formatDateTime } from '../../lib/format';
import { itemsApi, attachmentsApi, remindersApi } from '../../api/endpoints';
import { errorMessage } from '../../api/client';
import { useUiStore } from '../../stores/uiStore';
import { toast } from '../../stores/toastStore';
import { confirm } from '../../stores/confirmStore';
import { useItemActions } from '../../hooks/useItemActions';
import { Modal } from '../ui/Modal';
import { Button, IconButton } from '../ui/Button';
import { Badge, EmptyState, PageSpinner } from '../ui/Feedback';
import { Dropzone } from './Dropzone';
import { FilePreview, canPreview, downloadAttachment } from './FilePreview';
import { CategoryChip, TypeIcon } from './ItemViews';
import { ReminderForm } from '../reminders/ReminderForm';

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      icon={copied ? Check : Copy}
      size="sm"
      label={copied ? 'Copied' : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error('Copying is blocked by the browser.');
        }
      }}
    />
  );
}

function Section({ title, children, action }) {
  return (
    <section className="border-t border-line py-5 first:border-t-0 first:pt-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const REPEAT_TEXT = { daily: 'daily', weekly: 'weekly', monthly: 'monthly', yearly: 'yearly' };

/** Drawer that shows everything about one item. Opened with ?item=<id>. */
export function ItemDetail() {
  const location = useLocation();
  const navigate = useNavigate();
  const itemId = new URLSearchParams(location.search).get('item');
  const { itemsVersion, openEdit, bumpItems } = useUiStore();
  const actions = useItemActions();
  const [item, setItem] = useState(null);
  const [error, setError] = useState(null);
  const [reminders, setReminders] = useState([]);
  const [newFiles, setNewFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reminderForm, setReminderForm] = useState(null);

  const close = useCallback(() => {
    const params = new URLSearchParams(location.search);
    params.delete('item');
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
  }, [location, navigate]);

  const load = useCallback(async () => {
    if (!itemId) return;
    try {
      const [loaded, rem] = await Promise.all([itemsApi.get(itemId), remindersApi.list({ itemId, status: 'all' })]);
      setItem(loaded);
      setReminders(rem);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, 'This item could not be loaded.'));
    }
  }, [itemId]);

  useEffect(() => {
    setItem(null);
    setError(null);
    setNewFiles([]);
  }, [itemId]);

  useEffect(() => {
    load();
  }, [load, itemsVersion]);

  if (!itemId) return null;

  const upload = async () => {
    setUploading(true);
    try {
      await attachmentsApi.upload(item.id, newFiles);
      toast.success(newFiles.length === 1 ? 'File added' : `${newFiles.length} files added`);
      setNewFiles([]);
      bumpItems();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const removeFile = async (a) => {
    if (!(await confirm({ title: 'Remove this file?', message: `"${a.name}" will be deleted permanently.`, confirmLabel: 'Remove file', tone: 'danger' }))) return;
    try {
      await attachmentsApi.remove(a.id);
      toast.success('File removed');
      bumpItems();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const completeReminder = async (r) => {
    try {
      await remindersApi.complete(r.id);
      toast.success(r.repeat === 'none' ? 'Reminder done' : 'Moved to the next date');
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const deleteReminder = async (r) => {
    try {
      await remindersApi.remove(r.id);
      toast.success('Reminder deleted');
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const trashed = Boolean(item?.deletedAt);
  const expiry = item && expiryLabel(item.expiresAt);

  return (
    <>
      <Modal open onClose={close} variant="drawer" title={item ? item.title : 'Loading…'} description={item ? ITEM_TYPES[item.type]?.label : undefined}>
        {error && <EmptyState icon={FileQuestion} title="Item not available">{error}</EmptyState>}
        {!item && !error && <PageSpinner />}
        {item && (
          <div className="flex flex-col">
            <div className="mb-5 flex flex-wrap gap-2">
              {trashed ? (
                <>
                  <Button icon={RotateCcw} size="sm" onClick={() => actions.restore(item)}>
                    Restore
                  </Button>
                  <Button icon={Trash2} size="sm" variant="danger-ghost" onClick={async () => (await actions.destroy(item)) && close()}>
                    Delete permanently
                  </Button>
                </>
              ) : (
                <>
                  <Button icon={Pencil} size="sm" onClick={() => openEdit(item)}>
                    Edit
                  </Button>
                  <Button icon={Star} size="sm" variant="secondary" onClick={() => actions.toggleFavorite(item)} aria-pressed={item.isFavorite}>
                    {item.isFavorite ? 'Favourited' : 'Favourite'}
                  </Button>
                  {item.isArchived ? (
                    <Button icon={ArchiveRestore} size="sm" variant="secondary" onClick={() => actions.unarchive(item)}>
                      Unarchive
                    </Button>
                  ) : (
                    <Button icon={Archive} size="sm" variant="secondary" onClick={() => actions.archive(item)}>
                      Archive
                    </Button>
                  )}
                  <Button icon={Trash2} size="sm" variant="danger-ghost" onClick={async () => (await actions.trash(item)) && close()}>
                    Move to trash
                  </Button>
                </>
              )}
            </div>

            <dl className="mb-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-muted">Type</dt>
              <dd className="flex items-center gap-1.5">
                <TypeIcon type={item.type} className="size-3.5 text-muted" /> {ITEM_TYPES[item.type]?.label}
              </dd>
              {item.category && (
                <>
                  <dt className="text-muted">Category</dt>
                  <dd>
                    <CategoryChip category={item.category} className="text-sm text-ink" />
                  </dd>
                </>
              )}
              {item.eventDate && (
                <>
                  <dt className="text-muted">Date</dt>
                  <dd>{formatDate(item.eventDate, { weekday: 'long' })}</dd>
                </>
              )}
              {expiry && (
                <>
                  <dt className="text-muted">Expires</dt>
                  <dd className="flex items-center gap-2">
                    {formatDate(item.expiresAt)} <Badge tone={expiry.tone}>{expiry.text}</Badge>
                  </dd>
                </>
              )}
              <dt className="text-muted">Added</dt>
              <dd className="tabular">{formatDateTime(item.createdAt)}</dd>
              <dt className="text-muted">Updated</dt>
              <dd className="tabular">{formatDateTime(item.updatedAt)}</dd>
              {item.tags.length > 0 && (
                <>
                  <dt className="text-muted">Tags</dt>
                  <dd className="flex flex-wrap gap-1.5">
                    {item.tags.map((t) => (
                      <button key={t} onClick={() => navigate(`/items?tag=${encodeURIComponent(t)}`)} className="rounded-md">
                        <Badge tone="spruce">#{t}</Badge>
                      </button>
                    ))}
                  </dd>
                </>
              )}
            </dl>

            {item.url && (
              <Section title="Link">
                <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-sm text-spruce underline-offset-2 hover:underline">
                    {item.url}
                  </a>
                  <CopyButton text={item.url} label="Copy link" />
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="rounded-md p-2 text-muted hover:bg-sunken hover:text-ink" aria-label="Open link in a new tab">
                    <ExternalLink className="size-4" />
                  </a>
                </div>
              </Section>
            )}

            {item.storageLocation && (
              <Section title="Kept at">
                <p className="flex items-start gap-2 text-sm">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
                  {item.storageLocation}
                </p>
              </Section>
            )}

            {item.description && (
              <Section title="Description">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{item.description}</p>
              </Section>
            )}

            {item.content && (
              <Section title={item.type === 'code' ? `Code${item.language ? ` (${item.language})` : ''}` : 'Note'} action={<CopyButton text={item.content} label="Copy" />}>
                {item.type === 'code' ? (
                  <pre className="overflow-x-auto rounded-lg bg-sunken p-4 font-mono text-[13px] leading-relaxed text-ink">{item.content}</pre>
                ) : (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{item.content}</p>
                )}
              </Section>
            )}

            <Section title={`Files (${item.attachments.length})`}>
              {item.attachments.length > 0 && (
                <ul className="mb-3 divide-y divide-line rounded-xl border border-line">
                  {item.attachments.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 px-3 py-2">
                      <Paperclip className="size-4 shrink-0 text-faint" aria-hidden />
                      <button className="min-w-0 flex-1 truncate text-left text-sm hover:underline" onClick={() => (canPreview(a.mimeType) ? setPreview(a) : downloadAttachment(a))}>
                        {a.name}
                      </button>
                      <span className="tabular hidden text-xs text-faint sm:inline">{formatBytes(a.size)}</span>
                      {canPreview(a.mimeType) && <IconButton icon={Eye} size="sm" label={`Preview ${a.name}`} onClick={() => setPreview(a)} />}
                      <IconButton icon={Download} size="sm" label={`Download ${a.name}`} onClick={() => downloadAttachment(a)} />
                      {!trashed && <IconButton icon={Trash2} size="sm" label={`Remove ${a.name}`} onClick={() => removeFile(a)} className="hover:text-danger" />}
                    </li>
                  ))}
                </ul>
              )}
              {!trashed && (
                <div className="flex flex-col gap-2">
                  <Dropzone files={newFiles} onChange={setNewFiles} compact disabled={uploading} />
                  {newFiles.length > 0 && (
                    <Button size="sm" onClick={upload} loading={uploading} className="self-end">
                      Upload {newFiles.length} file{newFiles.length === 1 ? '' : 's'}
                    </Button>
                  )}
                </div>
              )}
            </Section>

            {!trashed && (
              <Section
                title="Reminders"
                action={
                  <Button size="sm" variant="ghost" icon={BellPlus} onClick={() => setReminderForm({})}>
                    Add reminder
                  </Button>
                }
              >
                {reminders.length === 0 ? (
                  <p className="text-sm text-muted">
                    No reminders yet{item.expiresAt ? '. Add one to renew this before it expires.' : '.'}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {reminders.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-sm ${r.isDone ? 'text-faint line-through' : 'text-ink'}`}>{r.title}</p>
                          <p className="tabular flex items-center gap-1 text-xs text-muted">
                            {formatDateTime(r.remindAt)}
                            {r.repeat !== 'none' && (
                              <>
                                <Repeat className="ml-1 size-3" aria-hidden /> {REPEAT_TEXT[r.repeat]}
                              </>
                            )}
                          </p>
                        </div>
                        {!r.isDone && <IconButton icon={Check} size="sm" label="Mark done" onClick={() => completeReminder(r)} />}
                        <IconButton icon={Pencil} size="sm" label="Edit reminder" onClick={() => setReminderForm({ reminder: r })} />
                        <IconButton icon={Trash2} size="sm" label="Delete reminder" onClick={() => deleteReminder(r)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}
          </div>
        )}
      </Modal>
      <FilePreview attachment={preview} onClose={() => setPreview(null)} />
      <ReminderForm open={Boolean(reminderForm)} onClose={() => setReminderForm(null)} reminder={reminderForm?.reminder} item={item} onSaved={load} />
    </>
  );
}
