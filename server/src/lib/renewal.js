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
export function computeAdvance(a, assignedDateStr) {
  const renewal = fromDateOnly(a.renewalDate);
  if (!a.paidThrough) {
    return { periodStart: assignedDateStr, periodEnd: renewal, newRenewalDate: renewal };
  }
  const next = addDays(renewal, a.billingDays);
  return { periodStart: renewal, periodEnd: next, newRenewalDate: next };
}
