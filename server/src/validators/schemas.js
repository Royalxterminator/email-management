import { z } from 'zod';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const money = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Invalid amount');
const password = z.string().min(1, 'Password is required').max(128);
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/, '3-32 chars: a-z 0-9 . _ -');

export const paging = z.object({
  page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().trim().max(100).optional(),
});
export const idParam = z.object({ id: z.string().uuid() });

export const loginBody = z.object({ username: z.string().trim().toLowerCase().min(1).max(64), password: z.string().min(1).max(128) });
export const refreshBody = z.object({ refreshToken: z.string().min(10) });
export const changePasswordBody = z.object({ currentPassword: z.string().min(1), newPassword: password });

export const createBuyerBody = z.object({
  name: z.string().trim().min(2).max(100), username, password,
  phone: z.string().trim().max(20).optional(), notes: z.string().max(500).optional(),
});
export const resetBuyerPasswordBody = z.object({ password });

export const createServiceBody = z.object({
  name: z.string().trim().min(2).max(60), defaultPrice: money, billingPeriodDays: z.coerce.number().int().min(1).max(366).default(30),
});

const emailItem = z.object({ email: z.string().trim().min(3).max(200), credential: z.string().max(2000).optional() });
export const createInventoryBody = z.object({
  serviceId: z.string().uuid(), emails: z.array(emailItem).min(1).max(100),
  purchaseDate: dateStr, sellingPrice: money.optional(), remarks: z.string().max(500).optional(),
  buyerId: z.string().uuid().optional(),
});
export const inventoryQuery = paging.extend({
  status: z.enum(['AVAILABLE', 'ASSIGNED', 'HOLD', 'WIPED', 'ISSUE']).optional(),
  serviceId: z.string().uuid().optional(),
  buyerId: z.union([z.string().uuid(), z.literal('unassigned')]).optional(),
});
export const assignBody = z.object({ buyerId: z.string().uuid(), price: money.optional(), renewalDate: dateStr.optional() });

export const submitPaymentBody = z.object({
  assignmentIds: z.array(z.string().uuid()).min(1).max(100),
  method: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER']).default('UPI'),
  txnRef: z.string().trim().max(100).optional(),
  paymentDate: dateStr.optional(),
  billingDays: z.coerce.number().int().min(1).max(366).optional(),
  amount: money.optional(),
  idempotencyKey: z.string().min(8).max(100),
});
export const paymentQuery = paging.extend({ status: z.enum(['PENDING', 'SUBMITTED', 'VERIFIED', 'REJECTED']).optional() });
export const rejectBody = z.object({ reason: z.string().trim().min(3).max(300) });
export const verifyPaymentBody = z.object({
  fromDate: dateStr.optional(),
  toDate: dateStr.optional(),
}).refine((d) => !d.fromDate || !d.toDate || d.toDate >= d.fromDate, {
  message: 'End date must be on or after start date',
  path: ['toDate'],
});
export const buyerAssignmentParam = z.object({ assignmentId: z.string().uuid() });

export const bulkAssignBody = z.object({
  buyerId: z.string().uuid(), serviceId: z.string().uuid(),
  sets: z.array(z.object({ emails: z.array(emailItem).min(1).max(100) })).min(1).max(100),
  assignedDate: dateStr.optional(), price: money.optional(),
  alreadyPaid: z.boolean().default(false), paidDate: dateStr.optional(),
});

export const statusChangeBody = z.object({
  status: z.enum(['HOLD', 'WIPED', 'ISSUE', 'AVAILABLE']),
  reason: z.string().trim().max(300).optional(),
});
export const removeSetBody = z.object({
  reason: z.string().trim().max(300).optional(),
});
export const setItemParam = z.object({ id: z.string().uuid(), itemId: z.string().uuid() });
export const setItemStatusBody = z.object({
  status: z.enum(['ACTIVE', 'HOLD', 'WIPED', 'ISSUE', 'REMOVED']),
  reason: z.string().trim().max(300).optional(),
});
export const replaceSetEmailBody = z.object({
  email: z.string().trim().email('Enter a valid email address').max(200),
  credential: z.string().max(2000).optional(),
  reason: z.string().trim().max(300).optional(),
});
export const updatePriceBody = z.object({ price: money });
const validEmailItem = z.object({
  email: z.string().trim().email('Enter a valid email address').max(200),
  credential: z.string().max(2000).optional(),
});
export const addSetEmailsBody = z.object({
  emails: z.array(validEmailItem).min(1).max(100),
});
export const monthStatusParam = z.object({
  id: z.string().uuid(),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM'),
});
export const monthStatusBody = z.object({
  status: z.enum(['PAID', 'PENDING', 'UNPAID']),
  fromDate: dateStr.optional(),
  toDate: dateStr.optional(),
}).refine((d) => !d.fromDate || !d.toDate || d.toDate >= d.fromDate, {
  message: 'End date must be on or after start date',
  path: ['toDate'],
});
export const buyerMoveBody = z.object({
  action: z.enum(['HOLD', 'WIPED', 'ISSUE']),
  reason: z.string().trim().max(300).optional(),
});
export const buyerSetItemParam = z.object({ assignmentId: z.string().uuid(), itemId: z.string().uuid() });
export const buyerSetItemActionBody = z.object({
  action: z.enum(['HOLD', 'WIPED', 'REMOVED']),
  reason: z.string().trim().max(300).optional(),
});
export const telegramTokenBody = z.object({
  token: z.string().trim().max(300).optional().default(''),
});
