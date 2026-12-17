import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Download, LogOut, Monitor, Moon, ShieldCheck, ShieldOff, Smartphone, Sun, Upload } from 'lucide-react';
import { authApi, backupApi, settingsApi } from '../api/endpoints';
import { errorMessage, fieldErrors } from '../api/client';
import { saveBlobResponse } from '../lib/download';
import { formatDateTime, timeAgo } from '../lib/format';
import { cn } from '../lib/cn';
import { useAuthStore } from '../stores/authStore';
import { useUiStore } from '../stores/uiStore';
import { toast } from '../stores/toastStore';
import { confirm } from '../stores/confirmStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { passwordProblems } from './AuthPages';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import { Input, PasswordInput, Switch } from '../components/ui/Field';
import { Badge } from '../components/ui/Feedback';

function Section({ id, title, description, children, tone }) {
  return (
    <section id={id} className={cn('grid gap-6 border-t border-line py-8 first:border-t-0 first:pt-0 lg:grid-cols-[280px_1fr]', tone === 'danger' && 'text-ink')}>
      <div>
        <h2 className={cn('text-[17px] font-semibold', tone === 'danger' && 'text-danger')}>{title}</h2>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      <div className="flex max-w-xl flex-col gap-5">{children}</div>
    </section>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuthStore();
  const [name, setName] = useState(user.name);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      setUser(await settingsApi.profile({ name: name.trim() }));
      setError('');
      toast.success('Profile saved');
    } catch (err) {
      setError(fieldErrors(err).name || errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Section id="profile" title="Profile" description="How you appear in KeepSafe.">
      <form onSubmit={save} className="flex flex-col gap-4">
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} error={error} maxLength={80} />
        <Input label="Email" value={user.email} readOnly disabled hint="Your sign-in email can't be changed." />
        <Button type="submit" loading={saving} disabled={name.trim() === user.name || !name.trim()} className="self-start">
          Save profile
        </Button>
      </form>
    </Section>
  );
}

function PreferencesSection() {
  const { user, setUser } = useAuthStore();
  const { theme, setTheme } = useUiStore();
  const [days, setDays] = useState(String(user.expiryNoticeDays));

  const savePrefs = async (body, message = 'Preferences saved') => {
    try {
      setUser(await settingsApi.preferences(body));
      toast.success(message);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const themes = [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'Match system', icon: Monitor },
  ];

  return (
    <Section id="preferences" title="Appearance and alerts" description="Choose how KeepSafe looks and when it warns you.">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Theme</legend>
        <div className="grid grid-cols-3 gap-2">
          {themes.map(({ value, label, icon: Icon }) => (
            <label
              key={value}
              className={cn(
                'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brass',
                theme === value ? 'border-spruce bg-spruce-soft text-spruce' : 'border-line text-muted hover:border-line-strong',
              )}
            >
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={theme === value}
                onChange={() => {
                  setTheme(value);
                  savePrefs({ theme: value }, 'Theme updated');
                }}
              />
              <Icon className="size-5" aria-hidden />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          savePrefs({ expiryNoticeDays: Number(days) });
        }}
      >
        <Input label="Warn me before items expire" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} hint="Days of notice." className="w-48" />
        <Button type="submit" variant="secondary" disabled={Number(days) === user.expiryNoticeDays || !(Number(days) >= 1 && Number(days) <= 365)} className="mb-6">
          Save
        </Button>
      </form>
      <Switch
        checked={user.emailNotifications}
        onChange={(v) => savePrefs({ emailNotifications: v }, v ? 'Email alerts turned on' : 'Email alerts turned off')}
        label="Email me reminders and expiry alerts"
        description="Alerts always appear in the notifications menu as well."
      />
    </Section>
  );
}

function PasswordSection() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    const problems = passwordProblems(form.newPassword);
    if (!form.currentPassword) local.currentPassword = 'Enter your current password';
    if (problems.length) local.newPassword = `Password needs ${problems.join(' and ')}`;
    if (form.newPassword !== form.confirm) local.confirm = "Passwords don't match";
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    try {
      await settingsApi.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed. Your other devices were signed out.');
    } catch (err) {
      setErrors({ currentPassword: errorMessage(err), ...fieldErrors(err) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5" noValidate>
      <h3 className="font-semibold">Change password</h3>
      <PasswordInput label="Current password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} error={errors.currentPassword} />
      <PasswordInput label="New password" autoComplete="new-password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} error={errors.newPassword} hint="At least 10 characters, with letters and numbers." />
      <PasswordInput label="Confirm new password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} error={errors.confirm} />
      <Button type="submit" loading={saving} className="self-start">
        Change password
      </Button>
    </form>
  );
}

function RecoveryCodes({ codes }) {
  const text = codes.join('\n');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Save these recovery codes somewhere safe, away from your phone. Each one signs you in once if you lose your authenticator. They won't be shown again.
      </p>
      <ul className="tabular grid grid-cols-2 gap-2 rounded-xl bg-sunken p-4 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" icon={Copy} onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('Codes copied'), () => toast.error('Copying is blocked by the browser.'))}>
          Copy codes
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon={Download}
          onClick={() => {
            const url = URL.createObjectURL(new Blob([`KeepSafe recovery codes\n\n${text}\n`], { type: 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'keepsafe-recovery-codes.txt';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Download
        </Button>
      </div>
    </div>
  );
}

function TwoFactorSection() {
  const { user, setUser } = useAuthStore();
  const [setup, setSetup] = useState(null); // { secret, qrCodeDataUrl } | { recoveryCodes }
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [disableOpen, setDisableOpen] = useState(false);
  const [disableForm, setDisableForm] = useState({ password: '', code: '' });

  const start = async () => {
    setBusy(true);
    try {
      setSetup(await authApi.setupTwoFactor());
      setCode('');
      setError('');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const enable = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { recoveryCodes } = await authApi.enableTwoFactor({ code: code.replace(/\s/g, '') });
      setSetup({ recoveryCodes });
      setUser({ ...user, twoFactorEnabled: true });
      toast.success('Two-step verification is on');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const disable = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const value = disableForm.code.trim();
      const body = /^\d{6}$/.test(value.replace(/\s/g, '')) ? { password: disableForm.password, code: value.replace(/\s/g, '') } : { password: disableForm.password, recoveryCode: value };
      await authApi.disableTwoFactor(body);
      setUser({ ...user, twoFactorEnabled: false });
      setDisableOpen(false);
      setDisableForm({ password: '', code: '' });
      toast.success('Two-step verification is off');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            Two-step verification {user.twoFactorEnabled ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>}
          </h3>
          <p className="mt-1 text-sm text-muted">Ask for a code from an authenticator app (Google Authenticator, 1Password, Authy…) whenever you sign in.</p>
        </div>
        {user.twoFactorEnabled ? <ShieldCheck className="size-6 shrink-0 text-ok" aria-hidden /> : <ShieldOff className="size-6 shrink-0 text-faint" aria-hidden />}
      </div>
      {user.twoFactorEnabled ? (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            setError('');
            setDisableOpen(true);
          }}
        >
          Turn off
        </Button>
      ) : (
        <Button icon={Smartphone} onClick={start} loading={busy && !setup} className="self-start">
          Set up two-step verification
        </Button>
      )}

      <Modal open={Boolean(setup)} onClose={() => setSetup(null)} title={setup?.recoveryCodes ? 'Save your recovery codes' : 'Set up two-step verification'} closeOnBackdrop={false}>
        {setup?.recoveryCodes ? (
          <div className="flex flex-col gap-4">
            <RecoveryCodes codes={setup.recoveryCodes} />
            <Button onClick={() => setSetup(null)} className="self-end">
              I've saved them
            </Button>
          </div>
        ) : (
          setup && (
            <form onSubmit={enable} className="flex flex-col gap-5">
              <ol className="flex flex-col gap-4 text-sm text-muted">
                <li>
                  <p className="mb-3">1. Scan this QR code with your authenticator app.</p>
                  <img src={setup.qrCodeDataUrl} alt="QR code for your authenticator app" className="size-44 rounded-lg border border-line bg-white p-2" />
                  <p className="mt-3">
                    Can't scan it? Enter this key instead:{' '}
                    <code className="tabular break-all rounded bg-sunken px-1.5 py-0.5 font-mono text-ink">{setup.secret.match(/.{1,4}/g).join(' ')}</code>
                  </p>
                </li>
                <li>2. Enter the 6-digit code the app shows.</li>
              </ol>
              <Input
                label="Authentication code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
                inputMode="numeric"
                autoComplete="one-time-code"
                error={error}
                inputClassName="tabular text-lg tracking-[0.3em]"
                className="max-w-56"
                data-autofocus
              />
              <Button type="submit" loading={busy} disabled={code.replace(/\s/g, '').length !== 6} className="self-end">
                Turn on
              </Button>
            </form>
          )
        )}
      </Modal>

      <Modal
        open={disableOpen}
        onClose={() => setDisableOpen(false)}
        size="sm"
        title="Turn off two-step verification?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDisableOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" type="submit" form="disable-2fa" loading={busy}>
              Turn off
            </Button>
          </>
        }
      >
        <form id="disable-2fa" onSubmit={disable} className="flex flex-col gap-4">
          <p className="text-sm text-muted">Your account will be protected by your password only.</p>
          {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
          <PasswordInput label="Password" autoComplete="current-password" value={disableForm.password} onChange={(e) => setDisableForm({ ...disableForm, password: e.target.value })} data-autofocus />
          <Input label="Authentication or recovery code" value={disableForm.code} onChange={(e) => setDisableForm({ ...disableForm, code: e.target.value })} autoComplete="one-time-code" />
        </form>
      </Modal>
    </div>
  );
}

function describeAgent(ua) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function SessionsSection() {
  const navigate = useNavigate();
  const logout = useAuthStore((s) => s.logout);
  const [sessions, setSessions] = useState([]);
  const load = () => settingsApi.sessions().then(setSessions).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const revoke = async (s) => {
    try {
      await settingsApi.revokeSession(s.id);
      toast.success('Device signed out');
      load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const signOutEverywhere = async () => {
    if (!(await confirm({ title: 'Sign out everywhere?', message: 'Every device, including this one, will need to sign in again.', confirmLabel: 'Sign out everywhere' }))) return;
    await logout({ everywhere: true });
    navigate('/login');
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
      <div>
        <h3 className="font-semibold">Signed-in devices</h3>
        <p className="mt-1 text-sm text-muted">Sessions end after 30 minutes of inactivity, or after 7 days at most.</p>
      </div>
      <ul className="divide-y divide-line">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center gap-3 py-2.5">
            <Monitor className="size-4 shrink-0 text-faint" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink">
                {describeAgent(s.userAgent)} {s.current && <Badge tone="spruce">This device</Badge>}
              </p>
              <p className="tabular text-xs text-muted">
                Active {timeAgo(s.lastActiveAt)}, signed in {formatDateTime(s.createdAt)}
              </p>
            </div>
            {!s.current && (
              <Button variant="ghost" size="sm" onClick={() => revoke(s)}>
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button variant="secondary" icon={LogOut} onClick={signOutEverywhere} className="self-start">
        Sign out everywhere
      </Button>
    </div>
  );
}

function BackupSection() {
  const [exp, setExp] = useState({ password: '', passphrase: '', confirm: '' });
  const [imp, setImp] = useState({ file: null, passphrase: '' });
  const [busy, setBusy] = useState(null);
  const [errors, setErrors] = useState({});

  const doExport = async (e) => {
    e.preventDefault();
    const local = {};
    if (!exp.password) local.password = 'Enter your account password';
    if (exp.passphrase.length < 12) local.passphrase = 'Use a passphrase of at least 12 characters';
    if (exp.passphrase !== exp.confirm) local.confirm = "Passphrases don't match";
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy('export');
    try {
      const res = await backupApi.export({ password: exp.password, passphrase: exp.passphrase });
      saveBlobResponse(res, 'keepsafe-backup.ksbackup');
      setExp({ password: '', passphrase: '', confirm: '' });
      toast.success('Backup downloaded. Keep the passphrase somewhere safe – without it the backup cannot be opened.', { duration: 8000 });
    } catch (err) {
      setErrors({ password: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const { maxBackupMb } = useAuthStore((s) => s.limits);

  const doImport = async (e) => {
    e.preventDefault();
    if (!imp.file || !imp.passphrase) return setErrors({ import: 'Choose a backup file and enter its passphrase' });
    if (imp.file.size > maxBackupMb * 1024 * 1024) {
      return setErrors({ import: `This backup is larger than this server accepts (${maxBackupMb} MB). Restore it on a self-hosted KeepSafe instead.` });
    }
    setBusy('import');
    try {
      const s = await backupApi.import(imp.file, imp.passphrase);
      useUiStore.getState().bumpItems();
      setImp({ file: null, passphrase: '' });
      setErrors({});
      e.target.reset();
      toast.success(`Restored ${s.items} item${s.items === 1 ? '' : 's'}, ${s.attachments} file${s.attachments === 1 ? '' : 's'} and ${s.reminders} reminder${s.reminders === 1 ? '' : 's'}${s.skipped ? `. Skipped ${s.skipped} already in your vault` : ''}.`, { duration: 8000 });
    } catch (err) {
      setErrors({ import: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section id="backup" title="Backup and restore" description="Download an encrypted copy of everything, including files. Restore it here or on another KeepSafe server.">
      <form onSubmit={doExport} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5" noValidate>
        <h3 className="font-semibold">Export a backup</h3>
        <PasswordInput label="Account password" autoComplete="current-password" value={exp.password} onChange={(e) => setExp({ ...exp, password: e.target.value })} error={errors.password} />
        <PasswordInput label="Backup passphrase" autoComplete="new-password" value={exp.passphrase} onChange={(e) => setExp({ ...exp, passphrase: e.target.value })} error={errors.passphrase} hint="The backup is encrypted with this. It can't be recovered if forgotten." />
        <PasswordInput label="Confirm passphrase" autoComplete="new-password" value={exp.confirm} onChange={(e) => setExp({ ...exp, confirm: e.target.value })} error={errors.confirm} />
        <Button type="submit" icon={Download} loading={busy === 'export'} className="self-start">
          Download backup
        </Button>
      </form>
      <form onSubmit={doImport} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5" noValidate>
        <h3 className="font-semibold">Restore from a backup</h3>
        <p className="text-sm text-muted">Restored items are added to your vault. Items you already have are skipped.</p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="backup-file" className="text-sm font-medium">
            Backup file
          </label>
          <input
            id="backup-file"
            type="file"
            accept=".ksbackup"
            onChange={(e) => setImp({ ...imp, file: e.target.files?.[0] || null })}
            className="text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-sm file:text-ink hover:file:bg-sunken"
          />
        </div>
        <PasswordInput label="Backup passphrase" autoComplete="off" value={imp.passphrase} onChange={(e) => setImp({ ...imp, passphrase: e.target.value })} error={errors.import} />
        <Button type="submit" variant="secondary" icon={Upload} loading={busy === 'import'} className="self-start">
          Restore backup
        </Button>
      </form>
    </Section>
  );
}

function DangerSection() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const remove = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await settingsApi.deleteAccount({ password });
      useAuthStore.setState({ user: null, status: 'anonymous' });
      toast.success('Your account and all its data were deleted.');
      navigate('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="danger" title="Delete account" description="Erase your account, every item and every file. This can't be undone." tone="danger">
      <Button variant="danger-ghost" className="self-start border-danger/40" onClick={() => setOpen(true)}>
        Delete my account
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="sm"
        title="Delete your account?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" type="submit" form="delete-account" loading={busy} disabled={typed !== 'DELETE' || !password}>
              Delete account
            </Button>
          </>
        }
      >
        <form id="delete-account" onSubmit={remove} className="flex flex-col gap-4">
          <p className="text-sm text-muted">All items, files, reminders and categories will be erased immediately. Download a backup first if you might need anything.</p>
          {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
          <PasswordInput label="Password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-autofocus />
          <Input label='Type "DELETE" to confirm' value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </form>
      </Modal>
    </Section>
  );
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  return (
    <div className="flex flex-col">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      </header>
      <ProfileSection />
      <PreferencesSection />
      <Section id="security" title="Security" description="Protect your account and see where you're signed in.">
        <PasswordSection />
        <TwoFactorSection />
        <SessionsSection />
      </Section>
      <BackupSection />
      <DangerSection />
    </div>
  );
}
