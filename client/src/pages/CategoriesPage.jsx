import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EllipsisVertical, FolderOpen, FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { CATEGORY_COLORS, CATEGORY_ICONS } from '../lib/constants';
import { pluralize } from '../lib/format';
import { cn } from '../lib/cn';
import { errorMessage, fieldErrors } from '../api/client';
import { useCategoryStore } from '../stores/categoryStore';
import { useUiStore } from '../stores/uiStore';
import { toast } from '../stores/toastStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Field';
import { EmptyState, PageSpinner } from '../components/ui/Feedback';
import { Menu } from '../components/ui/Menu';

function CategoryForm({ open, category, onClose }) {
  const { create, update } = useCategoryStore();
  const [form, setForm] = useState({ name: '', color: CATEGORY_COLORS[0], icon: 'folder' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(category ? { name: category.name, color: category.color, icon: category.icon } : { name: '', color: CATEGORY_COLORS[0], icon: 'folder' });
      setErrors({});
    }
  }, [open, category]);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return setErrors({ name: 'Give the category a name' });
    setSaving(true);
    try {
      const body = { ...form, name: form.name.trim() };
      if (category) await update(category.id, body);
      else await create(body);
      toast.success(category ? 'Category updated' : `Created "${body.name}"`);
      onClose();
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const Icon = CATEGORY_ICONS[form.icon] || CATEGORY_ICONS.folder;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={category ? 'Edit category' : 'New category'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="category-form" loading={saving}>
            {category ? 'Save category' : 'Create category'}
          </Button>
        </>
      }
    >
      <form id="category-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <div className="folder flex items-center gap-3 p-4" style={{ '--tab': form.color }} aria-hidden>
          <span className="flex size-10 items-center justify-center rounded-lg bg-sunken" style={{ color: form.color }}>
            <Icon className="size-5" />
          </span>
          <span className="font-semibold">{form.name || 'Category name'}</span>
        </div>
        <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} maxLength={50} data-autofocus />
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Colour</legend>
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORY_COLORS.map((c) => (
              <label key={c} className="relative cursor-pointer">
                <input type="radio" name="color" value={c} checked={form.color === c} onChange={() => setForm({ ...form, color: c })} className="peer sr-only" />
                <span
                  className="block size-8 rounded-full ring-offset-2 ring-offset-surface peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:ring-2 peer-focus-visible:ring-brass"
                  style={{ background: c }}
                />
                <span className="sr-only">{c}</span>
              </label>
            ))}
            <label className="ml-1 flex items-center gap-2 text-sm text-muted">
              Custom
              <input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className="size-8 cursor-pointer rounded border border-line bg-transparent" />
            </label>
          </div>
          {errors.color && <p className="mt-1 text-sm text-danger">{errors.color}</p>}
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Icon</legend>
          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-10">
            {Object.entries(CATEGORY_ICONS).map(([key, IconOption]) => (
              <label key={key} title={key.replace(/-/g, ' ')} className="cursor-pointer">
                <input type="radio" name="icon" value={key} checked={form.icon === key} onChange={() => setForm({ ...form, icon: key })} className="peer sr-only" />
                <span className="flex size-9 items-center justify-center rounded-lg border border-transparent text-muted hover:bg-sunken peer-checked:border-spruce peer-checked:bg-spruce-soft peer-checked:text-spruce peer-focus-visible:ring-2 peer-focus-visible:ring-brass">
                  <IconOption className="size-[18px]" aria-hidden />
                </span>
                <span className="sr-only">{key.replace(/-/g, ' ')}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function DeleteCategoryDialog({ category, onClose }) {
  const { categories, remove } = useCategoryStore();
  const bumpItems = useUiStore((s) => s.bumpItems);
  const [moveTo, setMoveTo] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setMoveTo(''), [category]);
  if (!category) return null;

  const confirmDelete = async () => {
    setBusy(true);
    try {
      await remove(category.id, moveTo || undefined);
      bumpItems();
      toast.success(`Deleted "${category.name}"`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Delete "${category.name}"?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirmDelete} loading={busy}>
            Delete category
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm text-muted">
        <p>Items are never deleted with a category. {category.itemCount > 0 ? `Choose where its ${pluralize(category.itemCount, 'item')} should go.` : 'It has no items.'}</p>
        {category.itemCount > 0 && (
          <Select label="Move items to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">No category</option>
            {categories
              .filter((c) => c.id !== category.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        )}
      </div>
    </Modal>
  );
}

export function CategoriesPage() {
  useDocumentTitle('Categories');
  const navigate = useNavigate();
  const { categories, loaded, fetch } = useCategoryStore();
  const itemsVersion = useUiStore((s) => s.itemsVersion);
  const [editing, setEditing] = useState(null); // {} for new, category for edit
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    fetch({ force: true });
  }, [fetch, itemsVersion]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Categories</h1>
          <p className="text-sm text-muted">Group items your way. Colours carry through to every item in the category.</p>
        </div>
        <Button icon={FolderPlus} onClick={() => setEditing({})}>
          New category
        </Button>
      </header>

      {!loaded && <PageSpinner />}
      {loaded && categories.length === 0 && (
        <EmptyState icon={FolderOpen} title="No categories yet" action={<Button icon={FolderPlus} onClick={() => setEditing({})}>Create a category</Button>}>
          Categories help you find things fast, for example Identification, Medical or Car.
        </EmptyState>
      )}
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {categories.map((c) => {
          const Icon = CATEGORY_ICONS[c.icon] || CATEGORY_ICONS.folder;
          return (
            <article key={c.id} className="folder relative flex items-center gap-3 p-4 transition-colors hover:border-line-strong" style={{ '--tab': c.color }}>
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-sunken" style={{ color: c.color }}>
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-semibold">
                  <button onClick={() => navigate(`/categories/${c.id}`)} className="text-left outline-none after:absolute after:inset-0 focus-visible:underline">
                    {c.name}
                  </button>
                </h2>
                <p className={cn('tabular text-sm', c.itemCount ? 'text-muted' : 'text-faint')}>{c.itemCount ? pluralize(c.itemCount, 'item') : 'Empty'}</p>
              </div>
              <div className="relative z-10">
                <Menu
                  trigger={(props) => (
                    <button className="rounded-md p-1.5 text-faint hover:bg-sunken hover:text-ink" aria-label={`Actions for ${c.name}`} {...props}>
                      <EllipsisVertical className="size-4" />
                    </button>
                  )}
                  items={[
                    { label: 'Edit', icon: Pencil, onClick: () => setEditing(c) },
                    { label: 'Delete', icon: Trash2, tone: 'danger', onClick: () => setDeleting(c) },
                  ]}
                />
              </div>
            </article>
          );
        })}
      </div>
      <CategoryForm open={Boolean(editing)} category={editing?.id ? editing : null} onClose={() => setEditing(null)} />
      <DeleteCategoryDialog category={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
