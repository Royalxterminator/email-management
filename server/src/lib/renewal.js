import { addDays, diffDays, fromDateOnly } from './dates.js';

/** Can this assignment be included in a new payment right now? (ignores the lock check) */
export function isPayable(a, today, windowDays = 7) {
  const renewal = fromDateOnly(a.renewalDate);
  if (!a.paidThrough) return true; // first period never paid
  return diffDays(renewal, today) <= windowDays; // renewal window open
}

/** Display status of a set. */
export function renewalStatus(a, today, graceDays, { locked = false, inventoryStatus = 'ASSIGNED' } = {}) {
  if (inventoryStatus === 'HOLD') return 'HOLD';
  const renewal = fromDateOnly(a.renewalDate);
  const late = diffDays(today, renewal); // >0 once renewal date has passed
  if (late > graceDays) return 'OVERDUE';
  if (locked) return 'PAYMENT_PENDING';
  if (late > 0) return 'RENEWAL_DUE';
  return 'ACTIVE';
}

/**
 * Compute the effect of verifying a payment for an assignment.
 * First payment covers [assignedDate, renewalDate] and does not move the renewal date.
 * Later payments extend from the CURRENT renewal date (never from the payment date).
 */
export function computeAdvance(a, assignedDateStr, overrideDays) {
  const renewal = fromDateOnly(a.renewalDate);
  const days = overrideDays ?? a.billingDays;
  if (!a.paidThrough) {
    const newRenewal = overrideDays ? addDays(assignedDateStr, days) : renewal;
    return { periodStart: assignedDateStr, periodEnd: newRenewal, newRenewalDate: newRenewal };
  }
  const next = addDays(renewal, days);
  return { periodStart: renewal, periodEnd: next, newRenewalDate: next };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Computes monthly payment status from the earliest relevant month (at least `minCount` months,
 * or earlier if the set's purchaseDate or any paymentDate is older, up to 60 months) through today's month.
 */
export function computeLastThreeMonths({ today, purchaseDate, allocations = [], count = 12 }) {
  const [y0, m0] = today.split('-').map(Number); // 1-based month
  const startCandidates = [];
  if (purchaseDate) startCandidates.push(fromDateOnly(purchaseDate).slice(0, 7));
  for (const al of allocations) {
    const pm = al.payment?.paymentDate ? fromDateOnly(al.payment.paymentDate).slice(0, 7) : null;
    if (pm) startCandidates.push(pm);
  }

  let totalMonths = count;
  if (startCandidates.length) {
    const earliest = startCandidates.sort()[0];
    const [ey, em] = earliest.split('-').map(Number);
    const span = (y0 - ey) * 12 + (m0 - em) + 1;
    if (span > totalMonths) totalMonths = Math.min(60, span);
  }

  const months = [];
  for (let offset = totalMonths - 1; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(y0, m0 - 1 - offset, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    months.push({ key, label: `${MONTH_NAMES[m - 1]} ${y}` });
  }

  const startMonth = purchaseDate ? fromDateOnly(purchaseDate).slice(0, 7) : months[0].key;

  return months.map(({ key, label }) => {
    const matching = allocations.filter((al) => {
      const p = al.payment;
      if (!p || (p.status !== 'VERIFIED' && p.status !== 'SUBMITTED')) return false;
      const pm = p.paymentDate ? fromDateOnly(p.paymentDate).slice(0, 7) : null;
      return pm === key;
    });

    const verified = matching.find((al) => al.payment.status === 'VERIFIED');
    if (verified) {
      const period = verified.payment.periods?.find((p) => p.assignmentId === verified.assignmentId) || verified.payment.periods?.[0];
      return {
        month: key,
        label,
        status: 'PAID',
        pendingVerification: false,
        paymentId: verified.payment.id,
        amount: verified.amount,
        paymentCode: verified.payment.paymentCode,
        paymentDate: verified.payment.paymentDate,
        verifiedAt: verified.payment.verifiedAt,
        periodStart: period?.periodStart ?? null,
        periodEnd: period?.periodEnd ?? null,
        billingDays: verified.billingDays ?? null,
      };
    }

    const submitted = matching.find((al) => al.payment.status === 'SUBMITTED');
    if (submitted) {
      return {
        month: key,
        label,
        status: 'PENDING',
        pendingVerification: true,
        paymentId: submitted.payment.id,
        amount: submitted.amount,
        paymentCode: submitted.payment.paymentCode,
        paymentDate: submitted.payment.paymentDate,
        billingDays: submitted.billingDays ?? null,
      };
    }

    if (key < startMonth) {
      return { month: key, label, status: 'NONE', pendingVerification: false };
    }

    return { month: key, label, status: 'PENDING', pendingVerification: false };
  });
}
