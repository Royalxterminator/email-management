import { describe, it, expect } from 'vitest';
import { encryptSecret, decryptSecret } from '../src/lib/crypto.js';
import { addDays, diffDays } from '../src/lib/dates.js';
import { computeAdvance, isPayable, renewalStatus } from '../src/lib/renewal.js';

const d = (s) => new Date(`${s}T00:00:00Z`);

describe('credential encryption', () => {
  it('round-trips and uses a random IV per record', () => {
    const a = encryptSecret('user@example.invalid / pw');
    const b = encryptSecret('user@example.invalid / pw');
    expect(decryptSecret(a)).toBe('user@example.invalid / pw');
    expect(a.credentialIv).not.toBe(b.credentialIv);
    expect(a.credentialEnc).not.toBe(b.credentialEnc);
    expect(a.credentialEnc).not.toContain('pw');
  });
  it('detects tampering via the auth tag', () => {
    const a = encryptSecret('hello');
    const buf = Buffer.from(a.credentialEnc, 'base64'); buf[0] ^= 1;
    expect(() => decryptSecret({ ...a, credentialEnc: buf.toString('base64') })).toThrow();
  });
  it('returns null when wiped (null fields)', () => {
    expect(decryptSecret({ credentialEnc: null, credentialIv: null, credentialTag: null })).toBeNull();
  });
});

describe('dates', () => {
  it('adds days across month boundaries', () => {
    expect(addDays('2026-01-31', 30)).toBe('2026-03-02');
    expect(diffDays('2026-03-02', '2026-01-31')).toBe(30);
  });
});

describe('renewal logic', () => {
  it('first payment does not move the renewal date', () => {
    const a = { renewalDate: d('2026-02-10'), paidThrough: null, billingDays: 30 };
    expect(computeAdvance(a, '2026-01-11')).toEqual({ periodStart: '2026-01-11', periodEnd: '2026-02-10', newRenewalDate: '2026-02-10' });
  });
  it('later payments advance from the current renewal date, not the payment date', () => {
    const a = { renewalDate: d('2026-02-10'), paidThrough: d('2026-02-10'), billingDays: 30 };
    expect(computeAdvance(a, '2026-01-11').newRenewalDate).toBe('2026-03-12');
  });
  it('payable only inside the renewal window once paid', () => {
    const a = { renewalDate: d('2026-02-10'), paidThrough: d('2026-02-10') };
    expect(isPayable(a, '2026-01-20', 7)).toBe(false);
    expect(isPayable(a, '2026-02-04', 7)).toBe(true);
    expect(isPayable({ ...a, paidThrough: null }, '2026-01-12', 7)).toBe(true);
  });
  it('status honours grace period', () => {
    const a = { renewalDate: d('2026-02-10') };
    expect(renewalStatus(a, '2026-02-10', 3)).toBe('ACTIVE');
    expect(renewalStatus(a, '2026-02-12', 3)).toBe('RENEWAL_DUE');
    expect(renewalStatus(a, '2026-02-14', 3)).toBe('OVERDUE');
    expect(renewalStatus(a, '2026-02-11', 3, { locked: true })).toBe('PAYMENT_PENDING');
  });
});
