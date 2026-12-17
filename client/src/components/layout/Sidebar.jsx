import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Archive, Bell, CreditCard, FileText, FolderOpen, Image, Layers, LayoutDashboard, Link, PanelLeftClose, PanelLeftOpen,
  Settings, Star, StickyNote, Trash2, X,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { formatBytes } from '../../lib/format';
import { useUiStore } from '../../stores/uiStore';
import { attachmentsApi } from '../../api/endpoints';
import { useAuthStore } from '../../stores/authStore';
import { Logo } from './Logo';

const GROUPS = [
  [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/items', label: 'All items', icon: Layers },
    { to: '/documents', label: 'Documents', icon: FileText },
    { to: '/notes', label: 'Notes', icon: StickyNote },
    { to: '/links', label: 'Links', icon: Link },
    { to: '/images', label: 'Images', icon: Image },
  ],
  [
    { to: '/favourites', label: 'Favourites', icon: Star },
    { to: '/categories', label: 'Categories', icon: FolderOpen },
    { to: '/reminders', label: 'Reminders', icon: Bell },
  ],
  [
    { to: '/archive', label: 'Archive', icon: Archive },
    { to: '/trash', label: 'Trash', icon: Trash2 },
  ],
];

function StorageGauge({ collapsed }) {
  const billingEnabled = useAuthStore((s) => s.limits.billingEnabled);
  const [usage, setUsage] = useState(null);
  const itemsVersion = useUiStore((s) => s.itemsVersion);
  useEffect(() => {
    attachmentsApi.usage().then(setUsage).catch(() => {});
  }, [itemsVersion]);
  if (!usage) return null;
  const pct = Math.min(100, (usage.used / usage.quota) * 100);
  const label = `${formatBytes(usage.used)} of ${formatBytes(usage.quota)} used`;
  if (collapsed) {
    return (
      <div className="mx-auto h-10 w-1.5 overflow-hidden rounded-full bg-sunken" title={label} aria-label={label}>
        <div className="w-full rounded-full bg-spruce" style={{ height: `${Math.max(pct, 3)}%`, marginTop: `${100 - Math.max(pct, 3)}%` }} />
      </div>
    );
  }
  return (
    <div className="px-3">
      <div className="flex items-baseline justify-between text-xs text-muted">
        <span>Storage</span>
        <span className="tabular">{Math.round(pct)}%</span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Storage used"
      >
        <div className={cn('h-full rounded-full', pct > 90 ? 'bg-danger' : 'bg-spruce')} style={{ width: `${Math.max(pct, 1.5)}%` }} />
      </div>
      <p className="tabular mt-1.5 text-xs text-faint">{label}</p>
      {billingEnabled && pct >= 70 && (
        <NavLink to="/billing" className="mt-1 inline-block text-xs font-medium text-spruce hover:underline">
          Get more space
        </NavLink>
      )}
    </div>
  );
}

function NavItems({ collapsed, onNavigate }) {
  return GROUPS.map((group, i) => (
    <div key={i} className={cn('flex flex-col gap-0.5', i > 0 && 'mt-3 border-t border-line pt-3')}>
      {group.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          title={collapsed ? label : undefined}
          className={({ isActive }) =>
            cn(
              'group relative flex h-9 items-center gap-3 rounded-lg text-[14.5px] transition-colors',
              collapsed ? 'justify-center px-0' : 'px-3',
              isActive ? 'bg-spruce-soft font-medium text-spruce' : 'text-muted hover:bg-sunken hover:text-ink',
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-brass" aria-hidden />}
              <Icon className="size-[18px] shrink-0" aria-hidden />
              <span className={cn(collapsed && 'sr-only')}>{label}</span>
            </>
          )}
        </NavLink>
      ))}
    </div>
  ));
}

export function Sidebar() {
  const { sidebarCollapsed: collapsed, toggleSidebar, mobileNavOpen, setMobileNav } = useUiStore();
  const billingEnabled = useAuthStore((s) => s.limits.billingEnabled);

  const footerLink = (to, label, Icon, isCollapsed, onNavigate) => (
    <NavLink
      to={to}
      onClick={onNavigate}
      title={isCollapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          'flex h-9 items-center gap-3 rounded-lg text-[14.5px] transition-colors',
          isCollapsed ? 'justify-center' : 'px-3',
          isActive ? 'bg-spruce-soft font-medium text-spruce' : 'text-muted hover:bg-sunken hover:text-ink',
        )
      }
    >
      <Icon className="size-[18px]" aria-hidden />
      <span className={cn(isCollapsed && 'sr-only')}>{label}</span>
    </NavLink>
  );

  const settingsLink = (isCollapsed, onNavigate) => (
    <>
      {billingEnabled && footerLink('/billing', 'Plan and billing', CreditCard, isCollapsed, onNavigate)}
      {footerLink('/settings', 'Settings', Settings, isCollapsed, onNavigate)}
    </>
  );

  return (
    <>
      {/* Desktop */}
      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[72px]' : 'w-[248px]',
        )}
        aria-label="Main navigation"
      >
        <div className={cn('flex h-16 items-center', collapsed ? 'justify-center' : 'justify-between px-4')}>
          <Logo compact={collapsed} />
          {!collapsed && (
            <button onClick={toggleSidebar} className="rounded-md p-1.5 text-faint hover:bg-sunken hover:text-ink" aria-label="Collapse sidebar" title="Collapse sidebar">
              <PanelLeftClose className="size-[18px]" />
            </button>
          )}
        </div>
        <nav className={cn('flex-1 overflow-y-auto pb-4', collapsed ? 'px-3' : 'px-3')}>
          <NavItems collapsed={collapsed} />
        </nav>
        <div className="flex flex-col gap-3 border-t border-line px-3 py-4">
          <StorageGauge collapsed={collapsed} />
          {settingsLink(collapsed)}
          {collapsed && (
            <button onClick={toggleSidebar} className="mx-auto rounded-md p-2 text-faint hover:bg-sunken hover:text-ink" aria-label="Expand sidebar" title="Expand sidebar">
              <PanelLeftOpen className="size-[18px]" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setMobileNav(false)} aria-hidden />
          <aside className="animate-drawer absolute inset-y-0 left-0 flex w-[280px] flex-col border-r border-line bg-surface" aria-label="Main navigation">
            <div className="flex h-16 items-center justify-between px-4">
              <Logo />
              <button onClick={() => setMobileNav(false)} className="rounded-md p-1.5 text-faint hover:bg-sunken" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 pb-4">
              <NavItems collapsed={false} onNavigate={() => setMobileNav(false)} />
            </nav>
            <div className="flex flex-col gap-3 border-t border-line px-3 py-4">
              <StorageGauge collapsed={false} />
              {settingsLink(false, () => setMobileNav(false))}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
