import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { daysUntil, expiryLabel, formatBytes, fromDateInput, timeAgo, toDateInput, initials } from '../lib/format';
import { filenameFromDisposition } from '../lib/download';
import { useToastStore, toast } from '../stores/toastStore';
import { TagInput } from '../components/items/TagInput';
import { validateFiles } from '../components/items/Dropzone';
import { passwordProblems } from '../pages/AuthPages';
import { api, errorMessage, fieldErrors } from '../api/client';
import { formatMoney } from '../pages/BillingPage';

describe('format helpers', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
  });

  it('counts calendar days until a date', () => {
    const now = new Date(2026, 11, 16, 23, 0);
    expect(daysUntil(new Date(2026, 11, 17, 1, 0), now)).toBe(1);
    expect(daysUntil(new Date(2026, 11, 16, 1, 0), now)).toBe(0);
    expect(daysUntil(new Date(2026, 11, 10), now)).toBe(-6);
  });

  it('labels expiry with an appropriate tone', () => {
    const now = new Date(2026, 11, 16, 12);
    expect(expiryLabel(new Date(2026, 11, 10), now).tone).toBe('danger');
    expect(expiryLabel(new Date(2026, 11, 16, 18), now).text).toBe('Expires today');
    expect(expiryLabel(new Date(2026, 11, 26), now)).toEqual({ text: 'Expires in 10 days', tone: 'warn' });
    expect(expiryLabel(new Date(2027, 5, 1), now).tone).toBe('muted');
    expect(expiryLabel(null)).toBeNull();
  });

  it('round-trips date inputs without shifting the day', () => {
    expect(toDateInput(fromDateInput('2030-05-01'))).toBe('2030-05-01');
    expect(fromDateInput('')).toBeNull();
  });

  it('describes relative time', () => {
    const now = Date.now();
    expect(timeAgo(new Date(now - 10_000), now)).toBe('just now');
    expect(timeAgo(new Date(now - 5 * 60_000), now)).toBe('5 min ago');
    expect(timeAgo(new Date(now - 3 * 86400_000), now)).toBe('3 days ago');
  });

  it('builds initials', () => {
    expect(initials('Ada Okafor')).toBe('AO');
    expect(initials('  cher ')).toBe('C');
  });
});

describe('download helpers', () => {
  it('reads UTF-8 file names from Content-Disposition', () => {
    expect(filenameFromDisposition("attachment; filename=\"notes .txt\"; filename*=UTF-8''notes%20%C3%B1.txt")).toBe('notes ñ.txt');
    expect(filenameFromDisposition('attachment; filename="report.pdf"')).toBe('report.pdf');
    expect(filenameFromDisposition(undefined, 'fallback')).toBe('fallback');
  });
});

describe('password rules', () => {
  it('matches the server policy', () => {
    expect(passwordProblems('short1')).toContain('at least 10 characters');
    expect(passwordProblems('onlyletterslong')).toContain('letters and numbers');
    expect(passwordProblems('LongEnough123')).toEqual([]);
  });
});

describe('file validation before upload', () => {
  it('accepts allowed types and rejects others', () => {
    const ok = new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' });
    const bad = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
    const empty = new File([], 'empty.txt');
    const { accepted, rejected } = validateFiles([ok, bad, empty], 4);
    expect(accepted).toEqual([ok]);
    expect(rejected).toHaveLength(2);
    const big = new File([new Uint8Array(5 * 1024 * 1024)], 'big.pdf');
    expect(validateFiles([big], 4).rejected[0]).toMatch(/4 MB limit/);
    expect(validateFiles([big], 25).accepted).toEqual([big]);
  });
});

describe('toast store', () => {
  beforeEach(() => useToastStore.getState().clear());

  it('adds and auto-dismisses toasts', () => {
    vi.useFakeTimers();
    toast.success('Saved');
    expect(useToastStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(4000);
    expect(useToastStore.getState().toasts).toHaveLength(0);
    vi.useRealTimers();
  });

  it('keeps at most four toasts', () => {
    for (let i = 0; i < 6; i += 1) toast.info(`t${i}`, { duration: 0 });
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual(['t2', 't3', 't4', 't5']);
  });
});

describe('TagInput', () => {
  function Harness() {
    const [tags, setTags] = useState(['home']);
    return (
      <>
        <TagInput value={tags} onChange={setTags} />
        <output data-testid="tags">{tags.join(',')}</output>
      </>
    );
  }

  it('adds tags with Enter and comma, normalises and de-duplicates', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText(/tags/i);
    await user.type(input, 'Travel{Enter}#ID,home{Enter}');
    expect(screen.getByTestId('tags')).toHaveTextContent('home,travel,id');
  });

  it('removes the last tag with Backspace and rejects invalid characters', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText(/tags/i);
    await user.type(input, '{Backspace}');
    expect(screen.getByTestId('tags')).toHaveTextContent('');
    await user.type(input, '<script>{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(/Tags may contain/);
    expect(screen.getByTestId('tags')).toHaveTextContent('');
  });
});

describe('API client', () => {
  it('sends the CSRF cookie as a header on state-changing requests only', async () => {
    document.cookie = 'ks_csrf=test-token-1234567890abcdef';
    const seen = [];
    const adapter = async (config) => {
      seen.push({ method: config.method, header: config.headers['X-CSRF-Token'] });
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };
    await api.get('/items', { adapter });
    await api.post('/items', {}, { adapter });
    await api.delete('/items/1', { adapter });
    expect(seen).toEqual([
      { method: 'get', header: undefined },
      { method: 'post', header: 'test-token-1234567890abcdef' },
      { method: 'delete', header: 'test-token-1234567890abcdef' },
    ]);
  });

  it('extracts readable error messages and field errors', () => {
    const err = { response: { data: { error: { message: 'Title is required', details: [{ field: 'title', message: 'Title is required' }] } } } };
    expect(errorMessage(err)).toBe('Title is required');
    expect(fieldErrors(err)).toEqual({ title: 'Title is required' });
    expect(errorMessage({ message: 'Network Error' })).toMatch(/Cannot reach the server/);
  });
});

describe('billing helpers', () => {
  it('formats Paystack amounts (kobo) as Naira', () => {
    expect(formatMoney(150000, 'NGN')).toMatch(/1,500/);
    expect(formatMoney(150050, 'NGN')).toMatch(/1,500\.50/);
    expect(formatMoney(null)).toBe('');
  });
});
