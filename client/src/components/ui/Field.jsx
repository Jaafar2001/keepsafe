import { forwardRef, useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '../../lib/cn';

/** Label + control + hint/error, wired up with ids for screen readers. */
export function Field({ label, hint, error, children, className, optional = false, id: givenId }) {
  const autoId = useId();
  const id = givenId || autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {optional && <span className="ml-1.5 font-normal text-faint">optional</span>}
        </label>
      )}
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : undefined })}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef(function Input({ label, hint, error, optional, className, inputClassName, ...props }, ref) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className} id={props.id}>
      {(a11y) => <input ref={ref} className={cn('field h-10', inputClassName)} {...a11y} {...props} />}
    </Field>
  );
});

export const PasswordInput = forwardRef(function PasswordInput({ label, hint, error, className, ...props }, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(a11y) => (
        <div className="relative">
          <input ref={ref} type={visible ? 'text' : 'password'} className="field h-10 pr-11" {...a11y} {...props} />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-faint hover:text-ink"
            aria-label={visible ? 'Hide password' : 'Show password'}
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      )}
    </Field>
  );
});

export const Textarea = forwardRef(function Textarea({ label, hint, error, optional, className, inputClassName, ...props }, ref) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(a11y) => <textarea ref={ref} className={cn('field min-h-24 resize-y py-2.5', inputClassName)} {...a11y} {...props} />}
    </Field>
  );
});

export const Select = forwardRef(function Select({ label, hint, error, optional, className, children, inputClassName, ...props }, ref) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} className={className}>
      {(a11y) => (
        <select ref={ref} className={cn('field h-10 pr-8', inputClassName)} {...a11y} {...props}>
          {children}
        </select>
      )}
    </Field>
  );
});

export function Switch({ checked, onChange, label, description, disabled }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50',
          checked ? 'border-spruce bg-spruce' : 'border-line-strong bg-sunken',
        )}
      >
        <span
          className={cn(
            'inline-block size-4 rounded-full bg-white shadow-sm transition-transform',
            checked ? 'translate-x-[19px]' : 'translate-x-[3px]',
          )}
        />
      </button>
    </div>
  );
}
