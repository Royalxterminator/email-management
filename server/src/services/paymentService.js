import { prisma, Decimal } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { istDateString, todayIST, toDateOnly } from '../lib/dates.js';
import { getSetting } from '../lib/settings.js';
import { computeAdvance, isPayable, renewalStatus } from '../lib/renewal.js';
import { notifyAdmins, notifyUsers } from './notificationService.js';

const paymentInclude = {
  buyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } },
  allocations: { include: { assignment: { select: { id: true, inventory: { select: { inventoryCode: true, service: { select: { name: true } } } } } } } },
};

export function presentPayment(p) {
  return {
    id: p.id, paymentCode: p.paymentCode, amount: p.amount, paymentDate: p.paymentDate, method: p.method,
    txnRef: p.txnRef, status: p.status, rejectReason: p.rejectReason, verifiedAt: p.verifiedAt,
    verifiedById: p.verifiedById, createdAt: p.createdAt,
    buyer: p.buyer && { id: p.buyer.id, buyerCode: p.buyer.buyerCode, name: p.buyer.user.name },
    sets: p.allocations?.map((a) => ({
      assignmentId: a.assignmentId, amount: a.amount, state: a.state,
      inventoryCode: a.assignment.inventory.inventoryCode, service: a.assignment.inventory.service.name,
    })),
  };
}

/** Buyer submits ONE payment covering one or more of THEIR sets. Never confirms anything. */
export async function submitPayment(buyer, input, ip) {
  const { assignmentIds, method, txnRef, paymentDate, idempotencyKey, amount } = input;
  const ids = [...new Set(assignmentIds)];
  const today = todayIST();

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({
      where: { buyerId_idempotencyKey: { buyerId: buyer.id, idempotencyKey } }, include: paymentInclude,
    });
    if (existing) return { payment: existing, replayed: true };

    // Lock the buyer's own assignments; anything not theirs simply isn't found.
    const rows = await tx.$queryRaw`
      SELECT id FROM "BuyerAssignment"
      WHERE id = ANY(${ids}::text[]) AND "buyerId" = ${buyer.id} AND "endedAt" IS NULL FOR UPDATE`;
    if (rows.length !== ids.length) throw notFound('One or more sets were not found');

    const assignments = await tx.buyerAssignment.findMany({
      where: { id: { in: ids } }, include: { inventory: true, allocations: { where: { state: 'ACTIVE' } } },
    });
    const windowDays = await getSetting('paymentWindowDays', tx);
    for (const a of assignments) {
      if (a.inventory.status !== 'ASSIGNED') throw conflict(`${a.inventory.inventoryCode} is not in active stock`);
      if (a.allocations.length) throw conflict(`${a.inventory.inventoryCode} already has a payment awaiting verification`);
      if (!isPayable(a, today, windowDays)) throw conflict(`${a.inventory.inventoryCode} is not due for payment yet`);
    }

    const total = assignments.reduce((s, a) => s.plus(a.price), new Decimal(0));
    if (amount !== undefined && !new Decimal(amount).equals(total)) {
      throw new AppError(400, 'AMOUNT_MISMATCH', `Amount must equal the total due (${total.toFixed(2)})`);
    }
    const paymentCode = await nextCode(tx, 'payment', 'PAY-', 6, () => tx.payment.count());
    const payment = await tx.payment.create({
      data: {
        paymentCode, buyerId: buyer.id, amount: total, paymentDate: toDateOnly(paymentDate ?? today),
        method, txnRef, idempotencyKey, status: 'SUBMITTED',
        allocations: { create: assignments.map((a) => ({ assignmentId: a.id, amount: a.price, state: 'ACTIVE' })) },
      },
      include: paymentInclude,
    });
    await audit(buyer.userId, 'PAYMENT_SUBMITTED', 'Payment', payment.id, { paymentCode, amount: total.toFixed(2), sets: ids.length }, ip, tx);
    await notifyAdmins('Payment submitted', `${buyer.buyerCode} submitted ${paymentCode} for ₹${total.toFixed(2)}`, tx);
    return { payment, replayed: false };
  });
  return { payment: presentPayment(result.payment), replayed: result.replayed };
}

/** Admin verifies a payment. Idempotent and safe under concurrency via FOR UPDATE on the payment row. */
export async function verifyPayment(admin, paymentId, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!locked.length) throw notFound('Payment not found');
    const load = () => tx.payment.findUnique({ where: { id: paymentId }, include: paymentInclude });
    if (locked[0].status === 'VERIFIED') return { payment: presentPayment(await load()), alreadyVerified: true };
    if (locked[0].status !== 'SUBMITTED') throw conflict(`Payment is ${locked[0].status} and cannot be verified`);

    const now = new Date();
    const allocs = await tx.paymentAllocation.findMany({ where: { paymentId, state: 'ACTIVE' }, include: { assignment: true } });
    if (!allocs.length) throw conflict('Payment has no active allocations');
    await tx.$queryRaw`SELECT id FROM "BuyerAssignment" WHERE id = ANY(${allocs.map((a) => a.assignmentId)}::text[]) FOR UPDATE`;

    for (const al of allocs) {
      const a = await tx.buyerAssignment.findUnique({ where: { id: al.assignmentId } });
      const adv = computeAdvance(a, istDateString(a.assignedAt));
      await tx.subscriptionPeriod.create({ data: {
        assignmentId: a.id, paymentId, periodStart: toDateOnly(adv.periodStart), periodEnd: toDateOnly(adv.periodEnd),
      } });
      await tx.buyerAssignment.update({ where: { id: a.id }, data: {
        renewalDate: toDateOnly(adv.newRenewalDate), paidThrough: toDateOnly(adv.periodEnd), lastPaymentDate: now,
      } });
      await tx.paymentAllocation.update({ where: { id: al.id }, data: { state: 'FINAL' } });
    }
    await tx.payment.update({ where: { id: paymentId }, data: { status: 'VERIFIED', verifiedById: admin.id, verifiedAt: now } });
    const payment = await load();
    await audit(admin.id, 'PAYMENT_VERIFIED', 'Payment', paymentId, { paymentCode: payment.paymentCode, amount: payment.amount.toString() }, ip, tx);
    const buyerUser = await tx.buyerProfile.findUnique({ where: { id: payment.buyerId }, select: { userId: true } });
    await notifyUsers([buyerUser.userId], 'Payment verified', `${payment.paymentCode} (₹${payment.amount}) was verified`, tx);
    return { payment: presentPayment(payment), alreadyVerified: false };
  });
}

export async function rejectPayment(admin, paymentId, reason, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!locked.length) throw notFound('Payment not found');
    const load = () => tx.payment.findUnique({ where: { id: paymentId }, include: paymentInclude });
    if (locked[0].status === 'REJECTED') return { payment: presentPayment(await load()), alreadyRejected: true };
    if (locked[0].status !== 'SUBMITTED') throw conflict(`Payment is ${locked[0].status} and cannot be rejected`);

    await tx.paymentAllocation.updateMany({ where: { paymentId, state: 'ACTIVE' }, data: { state: 'RELEASED' } });
    await tx.payment.update({ where: { id: paymentId }, data: { status: 'REJECTED', rejectReason: reason, verifiedById: admin.id, verifiedAt: new Date() } });
    const payment = await load();
    await audit(admin.id, 'PAYMENT_REJECTED', 'Payment', paymentId, { paymentCode: payment.paymentCode, reason }, ip, tx);
    const buyerUser = await tx.buyerProfile.findUnique({ where: { id: payment.buyerId }, select: { userId: true } });
    await notifyUsers([buyerUser.userId], 'Payment rejected', `${payment.paymentCode} was rejected: ${reason}`, tx);
    return { payment: presentPayment(payment), alreadyRejected: false };
  });
}

export async function listPayments({ buyerId, status, q, skip, take }) {
  const where = {
    ...(buyerId && { buyerId }), ...(status && { status }),
    ...(q && { OR: [
      { paymentCode: { contains: q, mode: 'insensitive' } },
      { txnRef: { contains: q, mode: 'insensitive' } },
      { buyer: { buyerCode: { contains: q, mode: 'insensitive' } } },
    ] }),
  };
  const [rows, total] = await Promise.all([
    prisma.payment.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include: paymentInclude }),
    prisma.payment.count({ where }),
  ]);
  return { total, items: rows.map(presentPayment) };
}

export async function getPayment(id, buyerId) {
  const p = await prisma.payment.findFirst({ where: { id, ...(buyerId && { buyerId }) }, include: paymentInclude });
  if (!p) throw notFound('Payment not found');
  return presentPayment(p);
}

/** Buyer's sets with computed renewal/payment state. Always scoped by buyerId. */
export async function buyerSets(buyerId) {
  const today = todayIST();
  const [grace, windowDays] = await Promise.all([getSetting('graceDays'), getSetting('paymentWindowDays')]);
  const rows = await prisma.buyerAssignment.findMany({
    where: { buyerId, endedAt: null }, orderBy: { renewalDate: 'asc' },
    include: { inventory: { select: { id: true, inventoryCode: true, status: true, internalRef: true, service: { select: { name: true } } } },
      allocations: { where: { state: 'ACTIVE' }, select: { id: true } } },
  });
  return rows.map((a) => {
    const locked = a.allocations.length > 0;
    const payable = !locked && a.inventory.status === 'ASSIGNED' && isPayable(a, today, windowDays);
    return {
      assignmentId: a.id, inventoryCode: a.inventory.inventoryCode, service: a.inventory.service.name,
      inventoryStatus: a.inventory.status, price: a.price, renewalDate: a.renewalDate, lastPaymentDate: a.lastPaymentDate,
      paidThrough: a.paidThrough, locked, payable,
      status: renewalStatus(a, today, grace, { locked, inventoryStatus: a.inventory.status }),
    };
  });
}

export async function buyerOverview(buyerId) {
  const sets = await buyerSets(buyerId);
  const sum = (arr) => arr.reduce((s, x) => s.plus(x.price), new Decimal(0));
  const paid = await prisma.payment.aggregate({ where: { buyerId, status: 'VERIFIED' }, _sum: { amount: true } });
  const submitted = await prisma.payment.aggregate({ where: { buyerId, status: 'SUBMITTED' }, _sum: { amount: true } });
  const pendingSets = sets.filter((s) => s.payable);
  const next = sets.filter((s) => s.inventoryStatus === 'ASSIGNED').map((s) => s.renewalDate).sort((a, b) => a - b)[0] ?? null;
  return {
    activeSets: sets.filter((s) => s.inventoryStatus === 'ASSIGNED').length,
    totalPaid: paid._sum.amount ?? new Decimal(0),
    awaitingVerification: submitted._sum.amount ?? new Decimal(0),
    pendingAmount: sum(pendingSets),
    overdueAmount: sum(sets.filter((s) => s.status === 'OVERDUE' && !s.locked)),
    nextRenewalDate: next,
  };
}
