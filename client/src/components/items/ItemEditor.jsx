import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Paperclip, Trash2 } from 'lucide-react';
import { cn } from '../../lib/cn';
import { ITEM_TYPES, ITEM_TYPE_KEYS } from '../../lib/constants';
import { formatBytes, fromDateInput, toDateInput } from '../../lib/format';
import { itemsApi, attachmentsApi } from '../../api/endpoints';
import { errorMessage, fieldErrors } from '../../api/client';
import { useUiStore } from '../../stores/uiStore';
import { useCategoryStore } from '../../stores/categoryStore';
import { toast } from '../../stores/toastStore';
import { confirm } from '../../stores/confirmStore';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Select, Switch, Textarea } from '../ui/Field';
import { TagInput } from './TagInput';
import { Dropzone } from './Dropzone';

const emptyForm = (preset = {}) => ({
  type: preset.type || 'document',
  title: '',
  description: '',
  content: '',
  url: '',
  storageLocation: '',
  language: '',
  categoryId: preset.categoryId || '',
  tags: [],
  eventDate: '',
  expiresAt: '',
  isFavorite: false,
});

const fromItem = (item) => ({
  type: item.type,
  title: item.title,
  description: item.description || '',
  content: item.content || '',
  url: item.url || '',
  storageLocation: item.storageLocation || '',
  language: item.language || '',
  categoryId: item.category?.id || '',
  tags: item.tags || [],
  eventDate: toDateInput(item.eventDate),
  expiresAt: toDateInput(item.expiresAt),
  isFavorite: item.isFavorite,
});

function TypePicker({ value, onChange }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-ink">What are you saving?</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ITEM_TYPE_KEYS.map((key) => {
          const { label, icon: Icon } = ITEM_TYPES[key];
          const selected = value === key;
          return (
            <label
              key={key}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
                'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brass',
                selected ? 'border-spruce bg-spruce-soft font-medium text-spruce' : 'border-line text-muted hover:border-line-strong hover:text-ink',
              )}
            >
              <input type="radio" name="item-type" value={key} checked={selected} onChange={() => onChange(key)} className="sr-only" />
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Create / edit form for any item type. Lives in AppLayout, opened via uiStore. */
export function ItemEditor() {
  const { editor, closeEditor, bumpItems } = useUiStore();
  const { categories, fetch: fetchCategories } = useCategoryStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState(emptyForm());
  const [files, setFiles] = useState([]);
  const [existingFiles, setExistingFiles] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(null);
  const [tagSuggestions, setTagSuggestions] = useState([]);
  const isEdit = editor?.mode === 'edit';

  useEffect(() => {
    if (!editor) return;
    setForm(isEdit ? fromItem(editor.item) : emptyForm(editor));
    setExistingFiles(isEdit ? editor.item.attachments : []);
    setFiles([]);
    setErrors({});
    setProgress(null);
    fetchCategories();
    itemsApi.tags().then((t) => setTagSuggestions(t.map((x) => x.name))).catch(() => {});
  }, [editor, isEdit, fetchCategories]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e?.target ? e.target.value : e }));
  const dirty = isEdit ? JSON.stringify(fromItem(editor.item)) !== JSON.stringify(form) || files.length > 0 : form.title || files.length > 0;

  const requestClose = async () => {
    if (saving) return;
    if (dirty && !(await confirm({ title: 'Discard changes?', message: "What you've entered will be lost.", confirmLabel: 'Discard', tone: 'danger' }))) return;
    closeEditor();
  };

  const removeExisting = async (attachment) => {
    const ok = await confirm({ title: 'Remove this file?', message: `"${attachment.name}" will be deleted.`, confirmLabel: 'Remove file', tone: 'danger' });
    if (!ok) return;
    try {
      await attachmentsApi.remove(attachment.id);
      setExistingFiles((list) => list.filter((a) => a.id !== attachment.id));
      bumpItems();
      toast.success('File removed');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    if (!form.title.trim()) local.title = 'Give this item a title';
    if (form.type === 'link' && !form.url.trim()) local.url = 'A link needs a URL';
    if (form.type === 'date' && !form.eventDate) local.eventDate = 'Choose the date to remember';
    if (form.type === 'location' && !form.storageLocation.trim()) local.storageLocation = 'Describe where the item is kept';
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }

    const body = {
      type: form.type,
      title: form.title.trim(),
      description: form.description,
      content: ['note', 'code'].includes(form.type) ? form.content : isEdit ? '' : undefined,
      url: form.type === 'link' ? form.url.trim() : isEdit ? '' : undefined,
      storageLocation: form.storageLocation,
      language: form.type === 'code' ? form.language.trim() || null : null,
      categoryId: form.categoryId || null,
      tags: form.tags,
      eventDate: form.type === 'date' ? fromDateInput(form.eventDate) : null,
      expiresAt: fromDateInput(form.expiresAt),
      isFavorite: form.isFavorite,
    };

    setSaving(true);
    setErrors({});
    let saved;
    try {
      saved = isEdit ? await itemsApi.update(editor.item.id, body) : await itemsApi.create(body);
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(errorMessage(err));
      setSaving(false);
      return;
    }

    if (files.length) {
      try {
        setProgress(0);
        await attachmentsApi.upload(saved.id, files, setProgress);
      } catch (err) {
        toast.error(`Item saved, but the files weren't uploaded: ${errorMessage(err)}`);
      }
    }
    setSaving(false);
    bumpItems();
    closeEditor();
    toast.success(isEdit ? 'Changes saved' : `Saved "${saved.title}"`);
    if (!isEdit) {
      const params = new URLSearchParams(location.search);
      params.set('item', saved.id);
      navigate({ pathname: location.pathname, search: params.toString() });
    }
  };

  const type = form.type;
  return (
    <Modal
      open={Boolean(editor)}
      onClose={requestClose}
      closeOnBackdrop={false}
      size="lg"
      title={isEdit ? `Edit ${ITEM_TYPES[type]?.label.toLowerCase()}` : 'New item'}
      footer={
        <>
          <Button variant="secondary" onClick={requestClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="item-form" loading={saving}>
            {progress !== null && saving ? `Uploading ${progress}%` : isEdit ? 'Save changes' : 'Save item'}
          </Button>
        </>
      }
    >
      <form id="item-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {!isEdit && <TypePicker value={type} onChange={set('type')} />}

        <Input label="Title" value={form.title} onChange={set('title')} error={errors.title} maxLength={200} required data-autofocus={isEdit || undefined} placeholder={ITEM_TYPES[type]?.hint} />

        {type === 'link' && (
          <Input label="URL" type="url" inputMode="url" value={form.url} onChange={set('url')} error={errors.url} placeholder="https://" required />
        )}
        {type === 'date' && (
          <Input label="Date" type="date" value={form.eventDate} onChange={set('eventDate')} error={errors.eventDate} hint="Add a reminder after saving to be notified." required className="sm:max-w-xs" />
        )}
        {type === 'code' && (
          <Input label="Language" value={form.language} onChange={set('language')} optional placeholder="bash, python, sql…" maxLength={40} className="sm:max-w-xs" />
        )}
        {(type === 'note' || type === 'code') && (
          <Textarea
            label={type === 'code' ? 'Code' : 'Note'}
            value={form.content}
            onChange={set('content')}
            error={errors.content}
            optional
            spellCheck={type !== 'code'}
            inputClassName={cn('min-h-40', type === 'code' && 'font-mono text-[13px]')}
          />
        )}

        <Textarea label="Description" value={form.description} onChange={set('description')} error={errors.description} optional maxLength={5000} />

        <Input
          label={type === 'location' ? 'Where is it kept?' : 'Storage location'}
          value={form.storageLocation}
          onChange={set('storageLocation')}
          error={errors.storageLocation}
          optional={type !== 'location'}
          placeholder="e.g. Bedroom safe, top shelf"
          hint={type === 'location' ? undefined : 'Where the physical original is kept.'}
          maxLength={500}
        />

        <div className="grid gap-5 sm:grid-cols-2">
          <Select label="Category" value={form.categoryId} onChange={set('categoryId')} error={errors.categoryId} optional>
            <option value="">No category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Input label="Expiry date" type="date" value={form.expiresAt} onChange={set('expiresAt')} error={errors.expiresAt} optional hint="You'll be notified before it expires." />
        </div>

        <TagInput value={form.tags} onChange={set('tags')} suggestions={tagSuggestions} />

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-ink">
            Files <span className="font-normal text-faint">optional</span>
          </p>
          {existingFiles.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {existingFiles.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <Paperclip className="size-4 shrink-0 text-faint" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
                  <span className="tabular text-xs text-faint">{formatBytes(a.size)}</span>
                  <button type="button" onClick={() => removeExisting(a)} className="rounded-md p-1.5 text-faint hover:bg-danger-soft hover:text-danger" aria-label={`Remove ${a.name}`}>
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Dropzone files={files} onChange={setFiles} compact={existingFiles.length > 0} disabled={saving} />
        </div>

        <Switch checked={form.isFavorite} onChange={set('isFavorite')} label="Favourite" description="Pin it to your dashboard and Favourites." />
      </form>
    </Modal>
  );
}
