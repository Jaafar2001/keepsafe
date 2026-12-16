import { useState } from 'react';
import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { useToastStore } from '../../stores/toastStore';
import { useConfirmStore } from '../../stores/confirmStore';
import { Modal } from './Modal';
import { Button } from './Button';
import { Input } from './Field';

export function Spinner({ className, label = 'Loading' }) {
  return (
    <span role="status" className={cn('inline-flex items-center gap-2 text-muted', className)}>
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PageSpinner() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <Spinner />
    </div>
  );
}

/** Empty states always offer the next step. */
export function EmptyState({ icon: Icon, title, children, action, className }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      {Icon && (
        <div className="mb-4 flex size-12 items-center justify-center rounded-xl border border-dashed border-line-strong text-faint">
          <Icon className="size-6" aria-hidden />
        </div>
      )}
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {children && <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }) {
  return <div className={cn('animate-pulse rounded-lg bg-sunken', className)} aria-hidden />;
}

const TOAST_STYLES = {
  success: { icon: CircleCheck, className: 'text-ok' },
  error: { icon: CircleX, className: 'text-danger' },
  info: { icon: Info, className: 'text-spruce' },
};

export function Toaster() {
  const { toasts, dismiss } = useToastStore();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end" aria-live="polite">
      {toasts.map((t) => {
        const style = TOAST_STYLES[t.type] || TOAST_STYLES.info;
        const Icon = style.icon;
        return (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className="animate-toast pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink shadow-lg shadow-ink/5"
          >
            <Icon className={cn('mt-0.5 size-[18px] shrink-0', style.className)} aria-hidden />
            <p className="flex-1">{t.message}</p>
            <button onClick={() => dismiss(t.id)} className="text-faint hover:text-ink" aria-label="Dismiss notification">
              <X className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Global confirmation dialog driven by `confirm()` from stores/confirmStore. */
export function ConfirmDialog() {
  const { request, settle } = useConfirmStore();
  const [typed, setTyped] = useState('');
  const close = (value) => {
    setTyped('');
    settle(value);
  };
  const needsTyping = Boolean(request?.requireText);
  const danger = request?.tone === 'danger';
  return (
    <Modal
      open={Boolean(request)}
      onClose={() => close(false)}
      size="sm"
      title={request?.title}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)}>
            {request?.cancelLabel || 'Cancel'}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => close(true)}
            disabled={needsTyping && typed !== request.requireText}
            data-autofocus={!needsTyping || undefined}
          >
            {request?.confirmLabel || 'Confirm'}
          </Button>
        </>
      }
    >
      <div className="flex gap-3">
        {danger && <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />}
        <div className="space-y-3 text-sm text-muted">
          {request?.message && <p>{request.message}</p>}
          {needsTyping && (
            <Input
              label={`Type "${request.requireText}" to confirm`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              data-autofocus
              autoComplete="off"
            />
          )}
        </div>
      </div>
    </Modal>
  );
}

export function Badge({ children, tone = 'neutral', className }) {
  const tones = {
    neutral: 'bg-sunken text-muted',
    spruce: 'bg-spruce-soft text-spruce',
    brass: 'bg-brass-soft text-brass',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
    ok: 'bg-ok-soft text-ok',
    muted: 'bg-sunken text-muted',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium', tones[tone], className)}>
      {children}
    </span>
  );
}
