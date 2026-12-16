import { useId, useState } from 'react';
import { X } from 'lucide-react';

const TAG_PATTERN = /^[\p{L}\p{N} _.+#-]+$/u;

export function normaliseTag(raw) {
  return raw.trim().toLowerCase().replace(/^#/, '').slice(0, 40);
}

/** Chips input: Enter or comma adds a tag, Backspace on empty removes the last one. */
export function TagInput({ value, onChange, suggestions = [], label = 'Tags', max = 20 }) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const id = useId();
  const listId = `${id}-suggestions`;

  const add = (raw) => {
    const tag = normaliseTag(raw);
    if (!tag) return;
    if (!TAG_PATTERN.test(tag)) {
      setError('Tags may contain letters, numbers, spaces and - _ . + #');
      return;
    }
    if (value.length >= max) {
      setError(`You can add up to ${max} tags`);
      return;
    }
    setError('');
    if (!value.includes(tag)) onChange([...value, tag]);
    setDraft('');
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label} <span className="font-normal text-faint">optional</span>
      </label>
      <div className="field flex min-h-10 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-spruce focus-within:ring-2 focus-within:ring-spruce/20">
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-spruce-soft py-0.5 pl-2 pr-1 text-sm text-spruce">
            #{tag}
            <button type="button" onClick={() => onChange(value.filter((t) => t !== tag))} className="rounded p-0.5 hover:bg-spruce/15" aria-label={`Remove tag ${tag}`}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => draft && add(draft)}
          list={listId}
          placeholder={value.length ? '' : 'Type a tag and press Enter'}
          className="min-w-32 flex-1 bg-transparent py-0.5 outline-none placeholder:text-faint"
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <datalist id={listId}>
          {suggestions.filter((s) => !value.includes(s)).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
