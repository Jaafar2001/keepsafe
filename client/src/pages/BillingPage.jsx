import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BadgeCheck, Check, CreditCard, FlaskConical, RotateCw, TriangleAlert } from 'lucide-react';
import { billingApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { cn } from '../lib/cn';
import { formatBytes, formatDate } from '../lib/format';
import { toast } from '../stores/toastStore';
import { confirm } from '../stores/confirmStore';
import { useUiStore } from '../stores/uiStore';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { Button } from '../components/ui/Button';
import { Badge, EmptyState, PageSpinner } from '../components/ui/Feedback';

/** Paystack amounts are in the currency's subunit (kobo for NGN). */
export function formatMoney(amount, currency = 'NGN') {
  if (amount === null || amount === undefined) return '';
  const value = amount / 100;
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: value % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString()}`;
  }
}

const INTERVAL = { monthly: { label: 'Monthly', per: 'month' }, annually: { label: 'Yearly', per: 'year' } };
const STATUS_TEXT = {
  active: (end) => `Renews on ${formatDate(end)}.`,
  'non-renewing': (end) => `Cancelled. Premium stays on until ${formatDate(end)}, then your account moves to Free.`,
  attention: (end) => `The last renewal payment failed. Update your card before ${formatDate(end)} to keep Premium.`,
  cancelled: (end) => `Cancelled. Premium stays on until ${formatDate(end)}.`,
  completed: (end) => `Your plan has ended. Premium stays on until ${formatDate(end)}.`,
};

function StorageMeter({ used, quota }) {
  const pct = Math.min(100, (used / quota) * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="tabular text-ink">{formatBytes(used)} used</span>
        <span className="tabular text-muted">of {formatBytes(quota)}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Storage used">
        <div className={cn('h-full rounded-full', pct > 90 ? 'bg-danger' : 'bg-spruce')} style={{ width: `${Math.max(pct, 1.5)}%` }} />
      </div>
    </div>
  );
}

function PlanOption({ plan, monthlyAmount, onChoose, busy, disabled }) {
  const meta = INTERVAL[plan.interval];
  const saving = plan.interval === 'annually' && monthlyAmount ? Math.round((1 - plan.amount / (monthlyAmount * 12)) * 100) : 0;
  return (
    <div className="folder flex flex-col gap-4 p-5" style={{ '--tab': plan.interval === 'annually' ? 'var(--color-brass)' : 'var(--color-spruce)' }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">Premium, {meta.label.toLowerCase()}</h3>
          <p className="mt-1">
            <span className="tabular text-2xl font-semibold tracking-tight">{formatMoney(plan.amount, plan.currency)}</span>
            <span className="text-sm text-muted"> / {meta.per}</span>
          </p>
        </div>
        {saving > 0 && <Badge tone="brass">Save {saving}%</Badge>}
      </div>
      <Button onClick={() => onChoose(plan.interval)} loading={busy === plan.interval} disabled={disabled} icon={CreditCard}>
        Upgrade {meta.label.toLowerCase()}
      </Button>
    </div>
  );
}

export function BillingPage() {
  useDocumentTitle('Plan and billing');
  const [params, setParams] = useSearchParams();
  const bumpItems = useUiStore((s) => s.bumpItems);
  const [billing, setBilling] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const verifying = useRef(false);

  const load = useCallback(async () => {
    try {
      setBilling(await billingApi.summary());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  // Back from Paystack: Paystack appends ?reference=…&trxref=… to the callback URL.
  useEffect(() => {
    const reference = params.get('reference') || params.get('trxref');
    if (!reference || verifying.current) {
      if (!reference) load();
      return;
    }
    verifying.current = true;
    setBusy('verify');
    billingApi
      .verify(reference)
      .then(({ status, billing: summary }) => {
        setBilling(summary);
        if (status === 'success') toast.success('Payment confirmed. Welcome to Premium!');
        else if (status === 'pending') toast.info('Your payment is still processing. This page will show Premium once Paystack confirms it.');
        else toast.error("The payment didn't go through, and you haven't been charged for Premium.");
        bumpItems();
      })
      .catch((err) => {
        toast.error(errorMessage(err));
        load();
      })
      .finally(() => {
        setBusy(null);
        setParams({}, { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = async (interval) => {
    setBusy(interval);
    try {
      const { authorizationUrl } = await billingApi.checkout(interval);
      window.location.assign(authorizationUrl); // Paystack's hosted, secure checkout
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(null);
    }
  };

  const manage = async () => {
    setBusy('manage');
    try {
      window.location.assign(await billingApi.manage());
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(null);
    }
  };

  const cancelRenewal = async () => {
    const ok = await confirm({
      title: 'Cancel Premium renewal?',
      message: `You won't be charged again. Premium stays on until ${formatDate(billing.currentPeriodEnd)}, then your account moves to Free. Files over the Free limit stay, but you won't be able to add more until you're under it.`,
      confirmLabel: 'Cancel renewal',
      cancelLabel: 'Keep Premium',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy('cancel');
    try {
      setBilling(await billingApi.cancel());
      toast.success('Renewal cancelled. Premium stays on until the end of this period.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (error && !billing) {
    return (
      <EmptyState icon={TriangleAlert} title="Billing details didn't load" action={<Button icon={RotateCw} onClick={load}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (!billing || busy === 'verify') return <PageSpinner />;

  if (!billing.enabled) {
    return (
      <EmptyState icon={CreditCard} title="Billing isn't enabled on this server">
        Add your Paystack keys and plan codes to the server's settings to offer Premium plans.
      </EmptyState>
    );
  }

  const premium = billing.plan === 'premium';
  const monthly = billing.plans.find((p) => p.interval === 'monthly');

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Plan and billing</h1>
        <p className="text-sm text-muted">Payments are processed securely by Paystack. KeepSafe never sees your card details.</p>
      </header>

      {billing.testMode && (
        <p className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
          Test mode: no real money is charged. Use Paystack's test cards at checkout.
        </p>
      )}

      <section className="grid gap-6 rounded-xl border border-line bg-surface p-5 sm:grid-cols-[1fr_1fr] sm:p-6">
        <div>
          <p className="text-sm text-muted">Current plan</p>
          <p className="mt-1 flex items-center gap-2 text-xl font-semibold">
            {premium ? (
              <>
                <BadgeCheck className="size-5 text-brass" aria-hidden /> Premium
                {billing.interval && <Badge tone="brass">{INTERVAL[billing.interval]?.label}</Badge>}
              </>
            ) : (
              'Free'
            )}
          </p>
          {premium && billing.status && STATUS_TEXT[billing.status] && (
            <p className={cn('mt-2 text-sm', billing.status === 'attention' ? 'text-danger' : 'text-muted')}>
              {STATUS_TEXT[billing.status](billing.currentPeriodEnd)}
            </p>
          )}
          {premium && (
            <div className="mt-4 flex flex-wrap gap-2">
              {billing.canManage && (
                <Button variant="secondary" size="sm" icon={CreditCard} onClick={manage} loading={busy === 'manage'}>
                  {billing.status === 'attention' ? 'Update card' : 'Manage payment method'}
                </Button>
              )}
              {billing.canCancel && (
                <Button variant="danger-ghost" size="sm" onClick={cancelRenewal} loading={busy === 'cancel'}>
                  Cancel renewal
                </Button>
              )}
            </div>
          )}
        </div>
        <div>
          <p className="mb-2 text-sm text-muted">Storage</p>
          <StorageMeter used={billing.storage.used} quota={billing.storage.quota} />
        </div>
      </section>

      {!premium && (
        <section aria-labelledby="plans-heading" className="flex flex-col gap-4">
          <div>
            <h2 id="plans-heading" className="text-[17px] font-semibold">
              Upgrade to Premium
            </h2>
            <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
              <li className="flex items-center gap-2">
                <Check className="size-4 text-ok" aria-hidden /> {formatBytes(billing.quotas.premium)} of encrypted storage, up from {formatBytes(billing.quotas.free)}
              </li>
              <li className="flex items-center gap-2">
                <Check className="size-4 text-ok" aria-hidden /> Cancel any time. You keep Premium until the end of the period you paid for.
              </li>
            </ul>
          </div>
          {billing.plans.length === 0 ? (
            <p className="text-sm text-danger">Plans couldn't be loaded from Paystack. Try again in a moment.</p>
          ) : (
            <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
              {billing.plans.map((plan) => (
                <PlanOption key={plan.code} plan={plan} monthlyAmount={monthly?.amount} onChoose={choose} busy={busy} disabled={Boolean(busy)} />
              ))}
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-3 text-[17px] font-semibold">
          Payment history
        </h2>
        {billing.payments.length === 0 ? (
          <p className="text-sm text-muted">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">Date</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Plan</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Amount</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {billing.payments.map((p) => (
                  <tr key={p.reference} className="border-b border-line last:border-0">
                    <td className="tabular px-4 py-2.5">{formatDate(p.paidAt || p.createdAt)}</td>
                    <td className="px-4 py-2.5">Premium, {INTERVAL[p.interval]?.label.toLowerCase() || 'plan'}</td>
                    <td className="tabular px-4 py-2.5">{formatMoney(p.amount, p.currency || 'NGN')}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={p.status === 'success' ? 'ok' : p.status === 'failed' ? 'danger' : 'muted'}>
                        {p.status === 'success' ? 'Paid' : p.status === 'failed' ? 'Failed' : 'Not completed'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
