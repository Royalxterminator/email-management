import { z } from 'zod';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const money = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Invalid amount');
const password = z.string().min(10, 'At least 10 characters').max(128)
  .regex(/[a-z]/, 'Needs a lowercase letter').regex(/[A-Z]/, 'Needs an uppercase letter').regex(/\d/, 'Needs a digit');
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

export const createServiceBody = z.object({
  name: z.string().trim().min(2).max(60), defaultPrice: money, billingPeriodDays: z.coerce.number().int().min(1).max(366).default(30),
});

export const createInventoryBody = z.object({
  serviceId: z.string().uuid(), internalRef: z.string().trim().min(1).max(120),
  credential: z.string().min(1).max(2000).optional(), purchaseDate: dateStr, sellingPrice: money.optional(),
  remarks: z.string().max(500).optional(),
});
export const inventoryQuery = paging.extend({
  status: z.enum(['AVAILABLE', 'ASSIGNED', 'HOLD', 'WIPED', 'ISSUE']).optional(), serviceId: z.string().uuid().optional(),
});
export const assignBody = z.object({ buyerId: z.string().uuid(), price: money.optional(), renewalDate: dateStr.optional() });

export const submitPaymentBody = z.object({
  assignmentIds: z.array(z.string().uuid()).min(1).max(100),
  method: z.enum(['UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER']),
  txnRef: z.string().trim().min(3).max(100), paymentDate: dateStr.optional(), amount: money.optional(),
  idempotencyKey: z.string().min(8).max(100),
});
export const paymentQuery = paging.extend({ status: z.enum(['PENDING', 'SUBMITTED', 'VERIFIED', 'REJECTED']).optional() });
export const rejectBody = z.object({ reason: z.string().trim().min(3).max(300) });
export const buyerAssignmentParam = z.object({ assignmentId: z.string().uuid() });
