import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { useCategoryStore } from '../../stores/categoryStore';
import { useNotificationStore } from '../../stores/notificationStore';
import { toast } from '../../stores/toastStore';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { ItemEditor } from '../items/ItemEditor';
import { ItemDetail } from '../items/ItemDetail';

const POLL_MS = 60_000;

export function AppLayout() {
  const fetchCategories = useCategoryStore((s) => s.fetch);
  const fetchNotifications = useNotificationStore((s) => s.fetch);

  useEffect(() => {
    fetchCategories();
    fetchNotifications();
    // Background polling is flagged so it never extends an idle session.
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const { newCount } = await fetchNotifications({ background: true });
      if (newCount > 0) toast.info(newCount === 1 ? 'You have a new notification.' : `You have ${newCount} new notifications.`);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [fetchCategories, fetchNotifications]);

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2">
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
      <ItemEditor />
      <ItemDetail />
    </div>
  );
}
