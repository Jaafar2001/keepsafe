import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CircleCheck, KeyRound, MailCheck } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { toast } from '../stores/toastStore';
import { authApi } from '../api/endpoints';
import { errorMessage, fieldErrors } from '../api/client';
import { AuthLayout } from '../components/layout/AuthLayout';
import { Button } from '../components/ui/Button';
import { Input, PasswordInput } from '../components/ui/Field';

function FormError({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
      {message}
    </p>
  );
}

/** Same rules as the server: 10+ characters with letters and numbers. */
export function passwordProblems(password) {
  const problems = [];
  if (password.length < 10) problems.push('at least 10 characters');
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) problems.push('letters and numbers');
  if (new TextEncoder().encode(password).length > 72) problems.push('to be shorter (72 bytes at most)');
  return problems;
}

function PasswordStrength({ password }) {
  if (!password) return null;
  const problems = passwordProblems(password);
  const bonus = (password.length >= 14 ? 1 : 0) + (/[^A-Za-z0-9]/.test(password) ? 1 : 0) + (/[a-z]/.test(password) && /[A-Z]/.test(password) ? 1 : 0);
  const score = problems.length ? 1 : 2 + Math.min(bonus, 2);
  const labels = ['', 'Too weak', 'Okay', 'Good', 'Strong'];
  const colors = ['', 'bg-danger', 'bg-warn', 'bg-spruce', 'bg-ok'];
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= score ? colors[score] : 'bg-sunken'}`} />
        ))}
      </div>
      <span className="text-xs text-muted">{problems.length ? `Needs ${problems.join(' and ')}` : labels[score]}</span>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, completeTwoFactor, registrationEnabled } = useAuthStore();
  const [form, setForm] = useState({ email: '', password: '' });
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const destination = location.state?.from?.pathname || '/';

  const submitPassword = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await login({ email: form.email.trim(), password: form.password });
      if (result.twoFactorRequired) setChallenge(result.challengeToken);
      else navigate(destination, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const body = useRecovery ? { challengeToken: challenge, recoveryCode: code.trim() } : { challengeToken: challenge, code: code.replace(/\s/g, '') };
      const result = await completeTwoFactor(body);
      if (result.recoveryCodesRemaining !== undefined) {
        toast.info(
          `You have ${result.recoveryCodesRemaining} recovery code${result.recoveryCodesRemaining === 1 ? '' : 's'} left. You can create new ones by turning two-step verification off and on in Settings.`,
          { duration: 9000 },
        );
      }
      navigate(destination, { replace: true });
    } catch (err) {
      const codeName = err.response?.data?.error?.code;
      if (codeName === 'CHALLENGE_EXPIRED') {
        setChallenge(null);
        setForm((f) => ({ ...f, password: '' }));
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (challenge) {
    return (
      <AuthLayout title="Two-step verification" subtitle={useRecovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.'}>
        <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
          <FormError message={error} />
          {useRecovery ? (
            <Input label="Recovery code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" placeholder="xxxxx-xxxxx" autoFocus />
          ) : (
            <Input
              label="Authentication code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123 456"
              inputClassName="tabular text-lg tracking-[0.3em]"
              autoFocus
            />
          )}
          <Button type="submit" loading={loading} size="lg" icon={KeyRound}>
            Verify and sign in
          </Button>
          <button
            type="button"
            className="text-sm text-spruce hover:underline"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode('');
              setError('');
            }}
          >
            {useRecovery ? 'Use your authenticator app instead' : 'Use a recovery code instead'}
          </button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Open your private vault."
      footer={
        registrationEnabled && (
          <>
            New to KeepSafe?{' '}
            <Link to="/register" className="font-medium text-spruce hover:underline">
              Create an account
            </Link>
          </>
        )
      }
    >
      <form onSubmit={submitPassword} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <Input label="Email" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required autoFocus />
        <div className="flex flex-col gap-1.5">
          <PasswordInput label="Password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          <Link to="/forgot-password" className="self-end text-sm text-spruce hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" loading={loading} size="lg" disabled={!form.email || !form.password}>
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const { register, registrationEnabled } = useAuthStore();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    if (!form.name.trim()) local.name = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) local.email = 'Enter a valid email address';
    const problems = passwordProblems(form.password);
    if (problems.length) local.password = `Password needs ${problems.join(' and ')}`;
    if (form.password !== form.confirm) local.confirm = "Passwords don't match";
    setErrors(local);
    if (Object.keys(local).length) return;

    setError('');
    setLoading(true);
    try {
      await register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
      navigate('/', { replace: true });
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (!registrationEnabled) {
    return (
      <AuthLayout title="Registration is closed" subtitle="This KeepSafe server isn't accepting new accounts." footer={<Link to="/login" className="font-medium text-spruce hover:underline">Back to sign in</Link>} />
    );
  }

  return (
    <AuthLayout
      title="Create your vault"
      subtitle="Everything you store is encrypted on the server."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-spruce hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <Input label="Name" autoComplete="name" value={form.name} onChange={set('name')} error={errors.name} autoFocus />
        <Input label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} />
        <div className="flex flex-col gap-2">
          <PasswordInput label="Password" autoComplete="new-password" value={form.password} onChange={set('password')} error={errors.password} />
          <PasswordStrength password={form.password} />
        </div>
        <PasswordInput label="Confirm password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} />
        <Button type="submit" loading={loading} size="lg">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await authApi.forgotPassword({ email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={sent ? 'Check your email' : 'Reset your password'}
      subtitle={sent ? undefined : "Enter your account's email and we'll send you a reset link."}
      footer={
        <Link to="/login" className="font-medium text-spruce hover:underline">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <div className="flex gap-3 text-sm text-muted">
          <MailCheck className="size-5 shrink-0 text-spruce" aria-hidden />
          <p>
            If an account exists for <strong className="text-ink">{email}</strong>, a reset link is on its way. The link works for 30 minutes.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormError message={error} />
          <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          <Button type="submit" loading={loading} size="lg" disabled={!email}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState('');
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  // The token arrives in the URL fragment (never sent to servers). Remove it from the address bar.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const t = params.get('token');
    if (t) {
      setToken(t);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    const local = {};
    const problems = passwordProblems(form.password);
    if (problems.length) local.password = `Password needs ${problems.join(' and ')}`;
    if (form.password !== form.confirm) local.confirm = "Passwords don't match";
    setErrors(local);
    if (Object.keys(local).length) return;
    setLoading(true);
    setError('');
    try {
      await authApi.resetPassword({ token, password: form.password });
      useAuthStore.setState({ user: null, status: 'anonymous' });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <AuthLayout title="Password updated" subtitle="All your devices were signed out. Sign in with your new password.">
        <div className="flex flex-col gap-4">
          <CircleCheck className="size-8 text-ok" aria-hidden />
          <Button size="lg" onClick={() => navigate('/login')}>
            Sign in
          </Button>
        </div>
      </AuthLayout>
    );
  }

  if (!token) {
    return (
      <AuthLayout
        title="This link isn't valid"
        subtitle="Open the link from your reset email again, or request a new one."
        footer={
          <Link to="/forgot-password" className="font-medium text-spruce hover:underline">
            Request a new link
          </Link>
        }
      />
    );
  }

  return (
    <AuthLayout title="Choose a new password" subtitle="You'll be signed out on all devices.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <div className="flex flex-col gap-2">
          <PasswordInput label="New password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} error={errors.password} autoFocus />
          <PasswordStrength password={form.password} />
        </div>
        <PasswordInput label="Confirm new password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} error={errors.confirm} />
        <Button type="submit" loading={loading} size="lg">
          Set new password
        </Button>
      </form>
    </AuthLayout>
  );
}
