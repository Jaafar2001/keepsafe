import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { ALLOWED_EXTENSIONS } from '../../lib/constants';
import { useAuthStore } from '../../stores/authStore';
import { fileExtension, formatBytes } from '../../lib/format';

/** Validate files the same way the server will, so problems show before upload. */
export function validateFiles(files, maxMb = 25) {
  const accepted = [];
  const rejected = [];
  for (const file of files) {
    const ext = fileExtension(file.name);
    if (!ALLOWED_EXTENSIONS.includes(ext)) rejected.push(`${file.name}: this file type isn't supported`);
    else if (file.size > maxMb * 1024 * 1024) rejected.push(`${file.name}: larger than the ${maxMb} MB limit`);
    else if (file.size === 0) rejected.push(`${file.name}: the file is empty`);
    else accepted.push(file);
  }
  return { accepted, rejected };
}

function Thumb({ file }) {
  const url = useMemo(() => (file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  return url ? (
    <img src={url} alt="" className="size-10 shrink-0 rounded-md object-cover" />
  ) : (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-sunken text-muted">
      <FileText className="size-4" aria-hidden />
    </span>
  );
}

/** Drag-and-drop or click to pick files. Controlled: `files` + `onChange`. */
export function Dropzone({ files, onChange, compact = false, disabled: disabledProp = false }) {
  const { uploadsEnabled, maxUploadMb } = useAuthStore((s) => s.limits);
  const disabled = disabledProp || !uploadsEnabled;
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState([]);

  const addFiles = (list) => {
    const { accepted, rejected } = validateFiles([...list], maxUploadMb);
    setErrors(rejected);
    const key = (f) => `${f.name}:${f.size}:${f.lastModified}`;
    const existing = new Set(files.map(key));
    onChange([...files, ...accepted.filter((f) => !existing.has(key(f)))].slice(0, 10));
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) addFiles(e.dataTransfer.files);
        }}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-center transition-colors',
          compact ? 'px-4 py-4' : 'px-6 py-7',
          dragging ? 'border-spruce bg-spruce-soft' : 'border-line-strong bg-sunken/50 hover:border-spruce hover:bg-spruce-soft/50',
          disabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <Upload className={cn('text-spruce', compact ? 'size-5' : 'size-6')} aria-hidden />
        <p className="text-sm font-medium text-ink">
          {!uploadsEnabled ? "File uploads aren't set up on this server" : dragging ? 'Drop to add' : 'Drop files here or click to choose'}
        </p>
        {!compact && uploadsEnabled && (
          <p className="text-xs text-muted">
            PDF, images, Office and text files up to {maxUploadMb} MB each. Files are encrypted before they're stored.
          </p>
        )}
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept={ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',')}
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {errors.length > 0 && (
        <ul className="space-y-0.5 text-sm text-danger" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {files.map((file) => (
            <li key={`${file.name}:${file.size}:${file.lastModified}`} className="flex items-center gap-3 px-3 py-2">
              <Thumb file={file} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink">{file.name}</p>
                <p className="tabular text-xs text-faint">{formatBytes(file.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => onChange(files.filter((f) => f !== file))}
                className="rounded-md p-1.5 text-faint hover:bg-sunken hover:text-ink"
                aria-label={`Remove ${file.name}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
