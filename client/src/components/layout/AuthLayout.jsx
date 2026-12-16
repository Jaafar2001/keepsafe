import { LogoMark } from './Logo';

/** Quiet, centred frame for sign-in pages. */
export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex items-center gap-3">
          <LogoMark className="size-10" />
          <span className="text-xl font-semibold tracking-tight">KeepSafe</span>
        </div>
        <div className="folder p-6 sm:p-8" style={{ '--tab': 'var(--color-spruce)' }}>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {subtitle && <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
        {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}
