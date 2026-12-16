import { useEffect, useState } from 'react';
import { REPEAT_OPTIONS } from '../../lib/constants';
import { toDateTimeInput } from '../../lib/format';
import { remindersApi } from '../../api/endpoints';
import { errorMessage, fieldErrors } from '../../api/client';
import { toast } from '../../stores/toastStore';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input, Select, Textarea } from '../ui/Field';

function defaultTime(item) {
  // Suggest a sensible default: a week before expiry, or tomorrow at 9:00.
  const base = item?.expiresAt ? new Date(new Date(item.expiresAt).getTime() - 7 * 86400000) : null;
  const d = base && base > new Date() ? base : new Date(Date.now() + 86400000);
  d.setHours(9, 0, 0, 0);
  return toDateTimeInput(d);
}

/** Create or edit a reminder. Pass `item` to attach it to an item. */
export function ReminderForm({ open, onClose, onSaved, reminder, item, items = [] }) {
  const [form, setForm] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(
      reminder
        ? { title: reminder.title, note: reminder.note || '', remindAt: toDateTimeInput(reminder.remindAt), repeat: reminder.repeat, itemId: reminder.item?.id || '' }
        : {
            title: item ? (item.expiresAt ? `Renew ${item.title}` : item.title) : '',
            note: '',
            remindAt: defaultTime(item),
            repeat: item?.type === 'date' ? 'yearly' : 'none',
            itemId: item?.id || '',
          },
    );
  }, [open, reminder, item]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title?.trim()) return setErrors({ title: 'Give the reminder a title' });
    if (!form.remindAt) return setErrors({ remindAt: 'Choose when to be reminded' });
    setSaving(true);
    try {
      const body = {
        title: form.title.trim(),
        note: form.note,
        remindAt: new Date(form.remindAt).toISOString(),
        repeat: form.repeat,
        itemId: form.itemId || null,
      };
      const saved = reminder ? await remindersApi.update(reminder.id, body) : await remindersApi.create(body);
      toast.success(reminder ? 'Reminder updated' : 'Reminder set');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={reminder ? 'Edit reminder' : 'New reminder'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="reminder-form" loading={saving}>
            {reminder ? 'Save reminder' : 'Set reminder'}
          </Button>
        </>
      }
    >
      <form id="reminder-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <Input label="Title" value={form.title || ''} onChange={set('title')} error={errors.title} maxLength={200} data-autofocus />
        <div className="grid gap-5 sm:grid-cols-2">
          <Input label="Remind me on" type="datetime-local" value={form.remindAt || ''} onChange={set('remindAt')} error={errors.remindAt} />
          <Select label="Repeat" value={form.repeat || 'none'} onChange={set('repeat')}>
            {REPEAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        {!item && items.length > 0 && (
          <Select label="Linked item" value={form.itemId || ''} onChange={set('itemId')} optional error={errors.itemId}>
            <option value="">Not linked</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}
              </option>
            ))}
          </Select>
        )}
        <Textarea label="Note" value={form.note || ''} onChange={set('note')} optional maxLength={2000} inputClassName="min-h-20" />
      </form>
    </Modal>
  );
}
