import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Archive, FileText, Image, Layers, Link, Star, StickyNote, Trash2 } from 'lucide-react';
import { useAuthStore } from './stores/authStore';
import { applyTheme, useUiStore } from './stores/uiStore';
import { AppLayout } from './components/layout/AppLayout';
import { ConfirmDialog, PageSpinner, Toaster } from './components/ui/Feedback';
import { LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { ItemsPage } from './pages/ItemsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { RemindersPage } from './pages/RemindersPage';
import { SettingsPage } from './pages/SettingsPage';
import { BillingPage } from './pages/BillingPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Each sidebar section is the same items page with a fixed filter. */
const PRESETS = {
  all: { title: 'All items', icon: Layers, emptyTitle: 'Your vault is empty', emptyText: 'Save your first document, note or link. Everything you add is encrypted.' },
  documents: { title: 'Documents', icon: FileText, fixed: { type: 'document' }, createType: 'document', emptyTitle: 'No documents yet', emptyText: 'Add certificates, IDs, contracts and scans. Drop the files in and they are encrypted on arrival.' },
  notes: { title: 'Notes', icon: StickyNote, fixed: { type: 'note' }, createType: 'note', emptyTitle: 'No notes yet', emptyText: 'Keep private notes, records and anything you need to remember.' },
  links: { title: 'Links', icon: Link, fixed: { type: 'link' }, createType: 'link', emptyTitle: 'No links yet', emptyText: 'Save the websites and accounts you use, with notes on each.' },
  images: { title: 'Images', icon: Image, fixed: { type: 'image' }, createType: 'image', emptyTitle: 'No images yet', emptyText: 'Store photos and scans you want to keep private.' },
  favourites: { title: 'Favourites', icon: Star, fixed: { favorite: 'true' }, emptyTitle: 'No favourites yet', emptyText: 'Star the items you reach for most and they will collect here.' },
  archive: { title: 'Archive', icon: Archive, fixed: { view: 'archived' }, emptyTitle: 'Nothing archived', emptyText: 'Archive items you want to keep but no longer need day to day.', noCreate: true },
  trash: { title: 'Trash', icon: Trash2, fixed: { view: 'trash' }, emptyTitle: 'The trash is empty', emptyText: 'Deleted items stay here for 30 days before they are erased for good.', noCreate: true },
};

function RequireAuth({ children }) {
  const status = useAuthStore((s) => s.status);
  const location = useLocation();
  if (status === 'loading') return <PageSpinner />;
  if (status !== 'authenticated') return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

function GuestOnly({ children }) {
  const status = useAuthStore((s) => s.status);
  if (status === 'loading') return <PageSpinner />;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  return children;
}

export function App() {
  const init = useAuthStore((s) => s.init);
  const theme = useUiStore((s) => s.theme);

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return undefined;
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media?.addEventListener('change', onChange);
    return () => media?.removeEventListener('change', onChange);
  }, [theme]);

  return (
    <>
      <Routes>
        <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
        <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
        <Route path="/forgot-password" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
          <Route index element={<DashboardPage />} />
          <Route path="items" element={<ItemsPage key="all" preset={PRESETS.all} />} />
          <Route path="documents" element={<ItemsPage key="documents" preset={PRESETS.documents} />} />
          <Route path="notes" element={<ItemsPage key="notes" preset={PRESETS.notes} />} />
          <Route path="links" element={<ItemsPage key="links" preset={PRESETS.links} />} />
          <Route path="images" element={<ItemsPage key="images" preset={PRESETS.images} />} />
          <Route path="favourites" element={<ItemsPage key="favourites" preset={PRESETS.favourites} />} />
          <Route path="archive" element={<ItemsPage key="archive" preset={PRESETS.archive} />} />
          <Route path="trash" element={<ItemsPage key="trash" preset={PRESETS.trash} />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="categories/:categoryId" element={<ItemsPage key="category" preset={PRESETS.all} byCategory />} />
          <Route path="reminders" element={<RemindersPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="billing" element={<BillingPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      <Toaster />
      <ConfirmDialog />
    </>
  );
}
