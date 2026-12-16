import { useCallback } from 'react';
import { itemsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { toast } from '../stores/toastStore';
import { confirm } from '../stores/confirmStore';
import { useUiStore } from '../stores/uiStore';

/**
 * Item actions with consistent wording, confirmation and refresh.
 * Each returns the updated item (or null) so callers can update local state.
 */
export function useItemActions() {
  const bumpItems = useUiStore((s) => s.bumpItems);

  const run = useCallback(
    async (fn, success) => {
      try {
        const result = await fn();
        if (success) toast.success(success);
        bumpItems();
        return result ?? true;
      } catch (err) {
        toast.error(errorMessage(err));
        return null;
      }
    },
    [bumpItems],
  );

  return {
    toggleFavorite: (item) =>
      run(() => itemsApi.favorite(item.id, !item.isFavorite), item.isFavorite ? 'Removed from favourites' : 'Added to favourites'),
    archive: (item) => run(() => itemsApi.archive(item.id), `Archived "${item.title}"`),
    unarchive: (item) => run(() => itemsApi.unarchive(item.id), `Moved "${item.title}" back to your items`),
    trash: (item) => run(() => itemsApi.trash(item.id), `Moved "${item.title}" to the trash`),
    restore: (item) => run(() => itemsApi.restore(item.id), `Restored "${item.title}"`),
    destroy: async (item) => {
      const ok = await confirm({
        title: 'Delete permanently?',
        message: `"${item.title}" and its files will be erased. This can't be undone.`,
        confirmLabel: 'Delete permanently',
        tone: 'danger',
      });
      return ok ? run(() => itemsApi.destroy(item.id), `Deleted "${item.title}" permanently`) : null;
    },
    emptyTrash: async (count) => {
      const ok = await confirm({
        title: 'Empty the trash?',
        message: `${count} item${count === 1 ? '' : 's'} and their files will be erased. This can't be undone.`,
        confirmLabel: 'Empty trash',
        tone: 'danger',
      });
      return ok ? run(() => itemsApi.emptyTrash(), 'Trash emptied') : null;
    },
  };
}
