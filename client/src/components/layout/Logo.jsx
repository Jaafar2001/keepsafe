import { Link } from 'react-router-dom';

/** The mark: a folder with a brass keyhole. */
export function LogoMark({ className = 'size-8' }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" className="fill-spruce" />
      <path d="M8 11.5h6l2 2h8v9.5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" className="fill-paper" />
      <circle cx="16" cy="18.5" r="2.2" className="fill-brass" />
    </svg>
  );
}

export function Logo({ compact = false }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-lg" aria-label="KeepSafe home">
      <LogoMark />
      {!compact && <span className="text-[17px] font-semibold tracking-tight text-ink">KeepSafe</span>}
    </Link>
  );
}
