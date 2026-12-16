import { useNavigate, useLocation } from 'react-router-dom';
import {
  Archive, ArchiveRestore, EllipsisVertical, MapPin, Paperclip, Pencil, RotateCcw, Star, Trash2, CalendarDays,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { ITEM_TYPES, CATEGORY_ICONS } from '../../lib/constants';
import { expiryLabel, formatDate, timeAgo } from '../../lib/format';
import { useUiStore } from '../../stores/uiStore';
import { useItemActions } from '../../hooks/useItemActions';
import { Menu } from '../ui/Menu';
import { Badge } from '../ui/Feedback';

export function TypeIcon({ type, className = 'size-4' }) {
  const Icon = ITEM_TYPES[type]?.icon || ITEM_TYPES.document.icon;
  return <Icon className={className} aria-hidden />;
}

export function CategoryChip({ category, className }) {
  if (!category) return null;
  const Icon = CATEGORY_ICONS[category.icon] || CATEGORY_ICONS.folder;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs text-muted', className)}>
      <Icon className="size-3.5 shrink-0" style={{ color: category.color }} aria-hidden />
      <span className="truncate">{category.name}</span>
    </span>
  );
}

/** One line that tells you the most useful thing about the item, by type. */
function excerpt(item) {
  if (item.type === 'link' && item.url) {
    try {
      return new URL(item.url).host;
    } catch {
      return item.url;
    }
  }
  if (item.type === 'date' && item.eventDate) return formatDate(item.eventDate, { weekday: 'short' });
  if (item.type === 'location' && item.storageLocation) return item.storageLocation;
  if (item.type === 'code' && item.content) return item.content.split('\n').find((l) => l.trim()) || '';
  return item.description || item.content || '';
}

function useOpenItem() {
  const navigate = useNavigate();
  const location = useLocation();
  return (item) => {
    const params = new URLSearchParams(location.search);
    params.set('item', item.id);
    navigate({ pathname: location.pathname, search: params.toString() });
  };
}

function ItemMenu({ item }) {
  const actions = useItemActions();
  const openEdit = useUiStore((s) => s.openEdit);
  const trashed = Boolean(item.deletedAt);
  return (
    <Menu
      trigger={(props) => (
        <button
          className="rounded-md p-1.5 text-faint hover:bg-sunken hover:text-ink"
          aria-label={`Actions for ${item.title}`}
          {...props}
        >
          <EllipsisVertical className="size-4" />
        </button>
      )}
      items={
        trashed
          ? [
              { label: 'Restore', icon: RotateCcw, onClick: () => actions.restore(item) },
              { label: 'Delete permanently', icon: Trash2, tone: 'danger', onClick: () => actions.destroy(item) },
            ]
          : [
              { label: 'Edit', icon: Pencil, onClick: () => openEdit(item) },
              { label: item.isFavorite ? 'Remove from favourites' : 'Add to favourites', icon: Star, onClick: () => actions.toggleFavorite(item) },
              item.isArchived
                ? { label: 'Unarchive', icon: ArchiveRestore, onClick: () => actions.unarchive(item) }
                : { label: 'Archive', icon: Archive, onClick: () => actions.archive(item) },
              { divider: true, key: 'd' },
              { label: 'Move to trash', icon: Trash2, tone: 'danger', onClick: () => actions.trash(item) },
            ]
      }
    />
  );
}

function FavoriteButton({ item, className }) {
  const actions = useItemActions();
  if (item.deletedAt) return null;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        actions.toggleFavorite(item);
      }}
      className={cn('rounded-md p-1.5 hover:bg-sunken', item.isFavorite ? 'text-brass' : 'text-faint hover:text-ink', className)}
      aria-label={item.isFavorite ? `Remove ${item.title} from favourites` : `Add ${item.title} to favourites`}
      aria-pressed={item.isFavorite}
    >
      <Star className="size-4" fill={item.isFavorite ? 'currentColor' : 'none'} />
    </button>
  );
}

function Meta({ item }) {
  const expiry = !item.deletedAt && expiryLabel(item.expiresAt);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {expiry && <Badge tone={expiry.tone}>{expiry.text}</Badge>}
      {item.attachments.length > 0 && (
        <Badge>
          <Paperclip className="size-3" aria-hidden />
          <span className="tabular">{item.attachments.length}</span>
          <span className="sr-only">attachments</span>
        </Badge>
      )}
      {item.tags.slice(0, 3).map((t) => (
        <Badge key={t} tone="spruce">
          #{t}
        </Badge>
      ))}
      {item.tags.length > 3 && <span className="text-xs text-faint">+{item.tags.length - 3}</span>}
    </div>
  );
}

/** Grid view: each item is a folder whose tab carries its category colour. */
export function ItemCard({ item }) {
  const open = useOpenItem();
  const text = excerpt(item);
  return (
    <article
      className="folder group flex min-h-44 cursor-pointer flex-col p-4 transition-colors hover:border-line-strong"
      style={{ '--tab': item.category?.color }}
      onClick={() => open(item)}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-muted">
          <TypeIcon type={item.type} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 font-semibold leading-snug text-ink">
            <button
              className="text-left outline-none after:absolute after:inset-0 focus-visible:underline"
              onClick={(e) => {
                e.stopPropagation();
                open(item);
              }}
            >
              {item.title}
            </button>
          </h3>
          <p className="mt-0.5 text-xs text-faint">{ITEM_TYPES[item.type]?.label}</p>
        </div>
        <div className="relative z-10 -mr-1.5 -mt-1 flex items-center">
          <FavoriteButton item={item} />
          <ItemMenu item={item} />
        </div>
      </div>
      {text && (
        <p className={cn('mt-3 line-clamp-2 text-sm text-muted', item.type === 'code' && 'font-mono text-[13px]')}>
          {item.type === 'location' && <MapPin className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />}
          {item.type === 'date' && <CalendarDays className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />}
          {text}
        </p>
      )}
      <div className="mt-auto flex flex-col gap-2.5 pt-4">
        <Meta item={item} />
        <div className="flex items-center justify-between gap-2 text-xs text-faint">
          <CategoryChip category={item.category} />
          <span className="tabular ml-auto shrink-0">
            {item.deletedAt ? `Trashed ${timeAgo(item.deletedAt)}` : timeAgo(item.updatedAt)}
          </span>
        </div>
      </div>
    </article>
  );
}

/** List view: a dense row per item. */
export function ItemRow({ item }) {
  const open = useOpenItem();
  const text = excerpt(item);
  return (
    <li
      className="group relative flex cursor-pointer items-center gap-3 border-b border-line px-3 py-3 last:border-b-0 hover:bg-sunken/60 sm:px-4"
      onClick={() => open(item)}
    >
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: item.category?.color || 'var(--color-line-strong)' }} aria-hidden />
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-muted">
        <TypeIcon type={item.type} />
      </span>
      <div className="min-w-0 flex-1">
        <button
          className="block max-w-full truncate text-left font-medium text-ink outline-none after:absolute after:inset-0 focus-visible:underline"
          onClick={(e) => {
            e.stopPropagation();
            open(item);
          }}
        >
          {item.title}
        </button>
        {text && <p className={cn('truncate text-sm text-muted', item.type === 'code' && 'font-mono text-[13px]')}>{text}</p>}
      </div>
      <div className="hidden w-40 shrink-0 md:block">
        <CategoryChip category={item.category} />
      </div>
      <div className="hidden max-w-56 shrink-0 lg:block">
        <Meta item={item} />
      </div>
      <span className="tabular hidden w-24 shrink-0 text-right text-xs text-faint sm:block">{timeAgo(item.updatedAt)}</span>
      <div className="relative z-10 flex shrink-0 items-center">
        <FavoriteButton item={item} />
        <ItemMenu item={item} />
      </div>
    </li>
  );
}

export function ItemCollection({ items, viewMode }) {
  if (viewMode === 'list') {
    return (
      <ul className="overflow-hidden rounded-xl border border-line bg-surface">
        {items.map((item) => (
          <ItemRow key={item.id} item={item} />
        ))}
      </ul>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
    </div>
  );
}

export { useOpenItem };
