import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, LayoutGrid, List, Plus, RotateCw, SearchX, SlidersHorizontal, Trash2, TriangleAlert, X } from 'lucide-react';
import { itemsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { cn } from '../lib/cn';
import { CATEGORY_ICONS, DATE_FIELD_OPTIONS, FILE_TYPE_OPTIONS, ITEM_TYPES, ITEM_TYPE_KEYS, SORT_OPTIONS } from '../lib/constants';
import { pluralize } from '../lib/format';
import { useUiStore } from '../stores/uiStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useItemActions } from '../hooks/useItemActions';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ItemCollection } from '../components/items/ItemViews';
import { Button, IconButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Field';
import { EmptyState, Skeleton } from '../components/ui/Feedback';

const FILTER_KEYS = ['type', 'categoryId', 'tag', 'fileType', 'dateFrom', 'dateTo'];

function FiltersPanel({ params, update, fixed, byCategory, tags }) {
  const categories = useCategoryStore((s) => s.categories);
  const value = (k) => params.get(k) || '';
  return (
    <div className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
      {!fixed.type && (
        <Select label="Type" value={value('type')} onChange={(e) => update({ type: e.target.value })}>
          <option value="">All types</option>
          {ITEM_TYPE_KEYS.map((t) => (
            <option key={t} value={t}>
              {ITEM_TYPES[t].plural}
            </option>
          ))}
        </Select>
      )}
      {!byCategory && (
        <Select label="Category" value={value('categoryId')} onChange={(e) => update({ categoryId: e.target.value })}>
          <option value="">All categories</option>
          <option value="none">Uncategorised</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      )}
      <Select label="Tag" value={value('tag')} onChange={(e) => update({ tag: e.target.value })}>
        <option value="">Any tag</option>
        {tags.map((t) => (
          <option key={t.name} value={t.name}>
            #{t.name} ({t.count})
          </option>
        ))}
      </Select>
      <Select label="Files" value={value('fileType')} onChange={(e) => update({ fileType: e.target.value })}>
        {FILE_TYPE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <Select label="Date" value={value('dateField') || 'created'} onChange={(e) => update({ dateField: e.target.value === 'created' ? '' : e.target.value })}>
        {DATE_FIELD_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <Input label="From" type="date" value={value('dateFrom')} onChange={(e) => update({ dateFrom: e.target.value })} />
      <Input label="To" type="date" value={value('dateTo')} onChange={(e) => update({ dateTo: e.target.value })} />
    </div>
  );
}

function ActiveFilters({ params, update, clearAll }) {
  const categories = useCategoryStore((s) => s.categories);
  const chips = [];
  const q = params.get('q');
  if (q) chips.push({ key: 'q', label: `"${q}"` });
  for (const key of FILTER_KEYS) {
    const v = params.get(key);
    if (!v) continue;
    let label = v;
    if (key === 'type') label = ITEM_TYPES[v]?.plural || v;
    if (key === 'categoryId') label = v === 'none' ? 'Uncategorised' : categories.find((c) => c.id === v)?.name || 'Category';
    if (key === 'tag') label = `#${v}`;
    if (key === 'fileType') label = FILE_TYPE_OPTIONS.find((o) => o.value === v)?.label || v;
    if (key === 'dateFrom') label = `From ${v}`;
    if (key === 'dateTo') label = `To ${v}`;
    chips.push({ key, label });
  }
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <button
          key={c.key}
          onClick={() => update({ [c.key]: '' })}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface py-1 pl-3 pr-2 text-sm text-ink hover:border-line-strong"
          aria-label={`Remove filter ${c.label}`}
        >
          {c.label}
          <X className="size-3.5 text-faint" aria-hidden />
        </button>
      ))}
      <button onClick={clearAll} className="text-sm text-spruce hover:underline">
        Clear all
      </button>
    </div>
  );
}

function GridSkeleton({ viewMode }) {
  if (viewMode === 'list') {
    return (
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0">
            <Skeleton className="size-8" />
            <Skeleton className="h-4 flex-1" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-busy="true">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="mt-2.5 h-44" />
      ))}
    </div>
  );
}

export function ItemsPage({ preset, byCategory = false }) {
  const { categoryId } = useParams();
  const [params, setParams] = useSearchParams();
  const { viewMode, setViewMode, itemsVersion, openCreate } = useUiStore();
  const categories = useCategoryStore((s) => s.categories);
  const actions = useItemActions();
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tags, setTags] = useState([]);
  const fixed = preset.fixed || {};
  const category = byCategory ? categories.find((c) => c.id === categoryId) : null;
  const [showFilters, setShowFilters] = useState(() => FILTER_KEYS.some((k) => k !== 'type' && params.get(k)));

  const title = byCategory ? category?.name || 'Category' : preset.title;
  useDocumentTitle(title);

  // Build the API query from the URL. Keyed by content so opening an item (?item=) doesn't refetch.
  const queryObject = { ...fixed, pageSize: 24 };
  for (const key of ['q', 'sort', 'page', 'dateField', ...FILTER_KEYS]) {
    const v = params.get(key);
    if (v && !(key in fixed)) queryObject[key] = v;
  }
  if (byCategory) queryObject.categoryId = categoryId;
  const queryKey = JSON.stringify(queryObject);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const query = useMemo(() => queryObject, [queryKey]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setResult(await itemsApi.list(query));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load, itemsVersion]);

  useEffect(() => {
    itemsApi.tags().then(setTags).catch(() => {});
  }, [itemsVersion]);

  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: !('page' in changes) });
  };
  const clearAll = () => {
    const next = new URLSearchParams();
    if (params.get('item')) next.set('item', params.get('item'));
    if (params.get('sort')) next.set('sort', params.get('sort'));
    setParams(next, { replace: true });
  };

  const hasFilters = ['q', ...FILTER_KEYS].some((k) => params.get(k));
  const isTrash = fixed.view === 'trash';
  const page = result?.page || 1;
  const CategoryIcon = category ? CATEGORY_ICONS[category.icon] || CATEGORY_ICONS.folder : null;
  const Icon = CategoryIcon || preset.icon;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface"
            style={category ? { color: category.color } : undefined}
          >
            <Icon className={cn('size-5', !category && 'text-spruce')} aria-hidden />
          </span>
          <div>
            {byCategory && (
              <Link to="/categories" className="text-sm text-muted hover:text-ink">
                Categories
              </Link>
            )}
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="tabular text-sm text-muted" aria-live="polite">
              {result ? pluralize(result.total, 'item') : ' '}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Sort by" value={params.get('sort') || 'newest'} onChange={(e) => update({ sort: e.target.value === 'newest' ? '' : e.target.value })} inputClassName="h-9 py-1 text-sm">
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          <Button variant="secondary" size="sm" icon={SlidersHorizontal} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} className="h-9">
            Filters
          </Button>
          <div className="flex rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="View">
            <IconButton icon={LayoutGrid} size="sm" label="Grid view" active={viewMode === 'grid'} aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')} />
            <IconButton icon={List} size="sm" label="List view" active={viewMode === 'list'} aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')} />
          </div>
          {isTrash && result?.total > 0 && (
            <Button variant="danger-ghost" size="sm" icon={Trash2} className="h-9" onClick={() => actions.emptyTrash(result.total)}>
              Empty trash
            </Button>
          )}
          {!preset.noCreate && (
            <Button size="sm" icon={Plus} className="h-9" onClick={() => openCreate({ type: preset.createType, categoryId: byCategory ? categoryId : undefined })}>
              Add
            </Button>
          )}
        </div>
      </header>

      {isTrash && <p className="rounded-lg bg-sunken px-4 py-2.5 text-sm text-muted">Items in the trash are erased for good after 30 days. Restore an item to use it again.</p>}

      {showFilters && <FiltersPanel params={params} update={update} fixed={fixed} byCategory={byCategory} tags={tags} />}
      <ActiveFilters params={params} update={update} clearAll={clearAll} />

      {error && !loading && (
        <EmptyState icon={TriangleAlert} title="Your items didn't load" action={<Button icon={RotateCw} onClick={load}>Try again</Button>}>
          {error}
        </EmptyState>
      )}
      {loading && !result && <GridSkeleton viewMode={viewMode} />}
      {result && !error && result.items.length === 0 && (
        hasFilters ? (
          <EmptyState icon={SearchX} title="No items match" action={<Button variant="secondary" onClick={clearAll}>Clear search and filters</Button>}>
            Try fewer words, or remove a filter.
          </EmptyState>
        ) : (
          <EmptyState
            icon={Icon}
            title={byCategory ? `Nothing in ${title} yet` : preset.emptyTitle}
            action={!preset.noCreate && <Button icon={Plus} onClick={() => openCreate({ type: preset.createType, categoryId: byCategory ? categoryId : undefined })}>Add {preset.createType ? ITEM_TYPES[preset.createType].label.toLowerCase() : 'an item'}</Button>}
          >
            {byCategory ? 'Items you file under this category will appear here.' : preset.emptyText}
          </EmptyState>
        )
      )}
      {result && result.items.length > 0 && (
        <div className={cn('transition-opacity', loading && 'opacity-60')}>
          <ItemCollection items={result.items} viewMode={viewMode} />
        </div>
      )}

      {result && result.totalPages > 1 && (
        <nav className="flex items-center justify-between gap-4" aria-label="Pagination">
          <Button variant="secondary" size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </Button>
          <span className="tabular text-sm text-muted">
            Page {page} of {result.totalPages}
          </span>
          <Button variant="secondary" size="sm" disabled={page >= result.totalPages} onClick={() => update({ page: String(page + 1) })}>
            Next <ChevronRight className="size-4" aria-hidden />
          </Button>
        </nav>
      )}
    </div>
  );
}
