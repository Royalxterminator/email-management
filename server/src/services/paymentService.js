import { prisma, Decimal } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { addDays, diffDays, fromDateOnly, istDateString, todayIST, toDateOnly } from '../lib/dates.js';
import { getSetting } from '../lib/settings.js';
import { computeAdvance, computeLastThreeMonths, isPayable, renewalStatus } from '../lib/renewal.js';
import { notifyAdmins, notifyUsers } from './notificationService.js';

const paymentInclude = {
  buyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } },
  allocations: {
    include: {
      assignment: {
        select: {
          id: true, paidThrough: true, billingDays: true,
          inventory: { select: { id: true, inventoryCode: true, service: { select: { name: true } } } },
        },
      },
    },
  },
};

export function presentPayment(p) {
  const chosenStart = p.paymentDate ? fromDateOnly(p.paymentDate) : null;
  const sets = p.allocations?.map((a) => {
    const days = a.billingDays ?? a.assignment.billingDays ?? 30;
    const expectedStart = a.assignment.paidThrough ? fromDateOnly(a.assignment.paidThrough) : null;
    const dateDiffDays = p.status === 'SUBMITTED' && expectedStart && chosenStart
      ? diffDays(chosenStart, expectedStart)
      : 0;
    return {
      assignmentId: a.assignmentId,
      inventoryId: a.assignment.inventory.id,
      amount: a.amount,
      state: a.state,
      billingDays: days,
      inventoryCode: a.assignment.inventory.inventoryCode,
      service: a.assignment.inventory.service.name,
      expectedStartDate: expectedStart,
      chosenStartDate: chosenStart,
      chosenEndDate: chosenStart ? addDays(chosenStart, days) : null,
      dateDiffDays,
    };
  });
  const dateWarning = sets?.find((s) => s.dateDiffDays !== 0) || null;
  return {
    id: p.id, paymentCode: p.paymentCode, amount: p.amount, paymentDate: p.paymentDate, method: p.method,
    txnRef: p.txnRef, status: p.status, rejectReason: p.rejectReason, verifiedAt: p.verifiedAt,
    verifiedById: p.verifiedById, createdAt: p.createdAt,
    buyer: p.buyer && { id: p.buyer.id, buyerCode: p.buyer.buyerCode, name: p.buyer.user.name },
    sets,
    dateWarning: dateWarning ? {
      inventoryCode: dateWarning.inventoryCode,
      expectedStartDate: dateWarning.expectedStartDate,
      chosenStartDate: dateWarning.chosenStartDate,
      diffDays: dateWarning.dateDiffDays,
    } : null,
  };
}

/** Buyer submits ONE payment covering one or more of THEIR sets. Never confirms anything. */
export async function submitPayment(buyer, input, ip) {
  const { assignmentIds, method, txnRef, paymentDate, billingDays, idempotencyKey, amount } = input;
  const ids = [...new Set(assignmentIds)];
  const today = todayIST();
  const effectiveDate = paymentDate ?? today;
  const targetMonth = effectiveDate.slice(0, 7);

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
      where: { id: { in: ids } },
      include: {
        inventory: { include: { items: { where: { status: 'ACTIVE' }, select: { id: true } } } },
        allocations: {
          where: { state: { in: ['ACTIVE', 'FINAL'] } },
          include: { payment: { select: { status: true, paymentDate: true } } },
        },
      },
    });
    const windowDays = await getSetting('paymentWindowDays', tx);
    const dueByAssignment = new Map();
    for (const a of assignments) {
      if (a.inventory.status !== 'ASSIGNED') throw conflict(`${a.inventory.inventoryCode} is not in active stock`);
      if (a.allocations.some((al) => al.state === 'ACTIVE')) {
        throw conflict(`${a.inventory.inventoryCode} already has a payment awaiting verification`);
      }
      const emailCount = a.inventory.items.length;
      if (emailCount <= 0) throw conflict(`${a.inventory.inventoryCode} has no active emails to pay for`);
      const paidForTargetMonth = a.allocations.some(
        (al) => al.state === 'FINAL' && al.payment?.status === 'VERIFIED'
          && al.payment.paymentDate?.toISOString().slice(0, 7) === targetMonth,
      );
      if (paymentDate) {
        if (paidForTargetMonth) {
          throw conflict(`${a.inventory.inventoryCode} is already paid for ${targetMonth}`);
        }
      } else if (!isPayable(a, today, windowDays)) {
        throw conflict(`${a.inventory.inventoryCode} is not due for payment yet`);
      }
      dueByAssignment.set(a.id, new Decimal(a.price).mul(emailCount));
    }

    const total = assignments.reduce((s, a) => s.plus(dueByAssignment.get(a.id)), new Decimal(0));
    if (amount !== undefined && !new Decimal(amount).equals(total)) {
      throw new AppError(400, 'AMOUNT_MISMATCH', `Amount must equal the total due (${total.toFixed(2)})`);
    }
    const paymentCode = await nextCode(tx, 'payment', 'PAY-', 6, () => tx.payment.count());
    const payment = await tx.payment.create({
      data: {
        paymentCode, buyerId: buyer.id, amount: total, paymentDate: toDateOnly(effectiveDate),
        method: method || 'UPI', txnRef: txnRef?.trim() || 'Paid', idempotencyKey, status: 'SUBMITTED',
        allocations: { create: assignments.map((a) => ({ assignmentId: a.id, amount: dueByAssignment.get(a.id), billingDays: billingDays ?? null, state: 'ACTIVE' })) },
      },
      include: paymentInclude,
    });
    const shifted = assignments
      .filter((a) => a.paidThrough)
      .map((a) => ({ code: a.inventory.inventoryCode, expected: fromDateOnly(a.paidThrough), diff: diffDays(effectiveDate, fromDateOnly(a.paidThrough)) }))
      .find((x) => x.diff !== 0);
    const shiftNote = shifted
      ? ` ⚠️ Date shifted by ${shifted.diff > 0 ? `+${shifted.diff}` : shifted.diff} day(s) (expected ${shifted.expected}, buyer chose ${effectiveDate})`
      : '';
    await audit(buyer.userId, 'PAYMENT_SUBMITTED', 'Payment', payment.id, { paymentCode, amount: total.toFixed(2), sets: ids.length, billingDays: billingDays ?? null, dateShift: shifted?.diff ?? 0 }, ip, tx);
    await notifyAdmins('Payment submitted', `${buyer.buyerCode} submitted ${paymentCode} for $${total.toFixed(2)}${shiftNote}`, tx);
    return { payment, replayed: false };
  });
  return { payment: presentPayment(result.payment), replayed: result.replayed };
}

/** Admin verifies a payment. Idempotent and safe under concurrency via FOR UPDATE on the payment row. */
export async function verifyPayment(admin, paymentId, ip, overrides = {}) {
  const { fromDate, toDate } = overrides || {};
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

    const payRow = await tx.payment.findUnique({ where: { id: paymentId }, select: { paymentDate: true } });
    const payDateStr = fromDate || fromDateOnly(payRow.paymentDate);

    for (const al of allocs) {
      const a = await tx.buyerAssignment.findUnique({ where: { id: al.assignmentId } });
      let periodStart;
      let periodEnd;
      let newRenewalDate;
      let effectiveDays = al.billingDays;
      if (fromDate && toDate) {
        periodStart = fromDate;
        periodEnd = toDate;
        effectiveDays = Math.max(1, diffDays(toDate, fromDate));
        const existingPaid = a.paidThrough ? fromDateOnly(a.paidThrough) : null;
        newRenewalDate = existingPaid && existingPaid > periodEnd ? existingPaid : periodEnd;
      } else if (al.billingDays && payDateStr) {
        periodStart = payDateStr;
        periodEnd = addDays(payDateStr, al.billingDays);
        const existingPaid = a.paidThrough ? fromDateOnly(a.paidThrough) : null;
        newRenewalDate = existingPaid && existingPaid > periodEnd ? existingPaid : periodEnd;
      } else {
        const adv = computeAdvance(a, istDateString(a.assignedAt));
        periodStart = adv.periodStart;
        periodEnd = adv.periodEnd;
        newRenewalDate = adv.newRenewalDate;
      }
      const pEndDate = toDateOnly(periodEnd);
      const nextPaidThrough = a.paidThrough && a.paidThrough > pEndDate ? a.paidThrough : pEndDate;
      await tx.subscriptionPeriod.create({ data: {
        assignmentId: a.id, paymentId, periodStart: toDateOnly(periodStart), periodEnd: pEndDate,
      } });
      await tx.buyerAssignment.update({ where: { id: a.id }, data: {
        renewalDate: toDateOnly(newRenewalDate), paidThrough: nextPaidThrough, lastPaymentDate: now,
        ...(effectiveDays ? { billingDays: effectiveDays } : {}),
      } });
      await tx.paymentAllocation.update({
        where: { id: al.id },
        data: { state: 'FINAL', ...(effectiveDays ? { billingDays: effectiveDays } : {}) },
      });
    }
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 'VERIFIED', verifiedById: admin.id, verifiedAt: now,
        ...(fromDate ? { paymentDate: toDateOnly(fromDate) } : {}),
      },
    });
    const payment = await load();
    await audit(admin.id, 'PAYMENT_VERIFIED', 'Payment', paymentId, { paymentCode: payment.paymentCode, amount: payment.amount.toString() }, ip, tx);
    const buyerUser = await tx.buyerProfile.findUnique({ where: { id: payment.buyerId }, select: { userId: true } });
    await notifyUsers([buyerUser.userId], 'Payment verified', `${payment.paymentCode} ($${payment.amount}) was verified`, tx);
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

/** Admin reverts a VERIFIED payment back to SUBMITTED (pending verification), undoing its renewal advance. */
export async function unverifyPayment(admin, paymentId, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!locked.length) throw notFound('Payment not found');
    const load = () => tx.payment.findUnique({ where: { id: paymentId }, include: paymentInclude });
    if (locked[0].status === 'SUBMITTED') return { payment: presentPayment(await load()), alreadyPending: true };
    if (locked[0].status !== 'VERIFIED') throw conflict(`Payment is ${locked[0].status} and cannot be reverted to pending`);

    const allocs = await tx.paymentAllocation.findMany({ where: { paymentId, state: 'FINAL' } });
    const assignmentIds = allocs.map((a) => a.assignmentId);
    if (assignmentIds.length) {
      await tx.$queryRaw`SELECT id FROM "BuyerAssignment" WHERE id = ANY(${assignmentIds}::text[]) FOR UPDATE`;
      const otherActive = await tx.paymentAllocation.findFirst({
        where: { assignmentId: { in: assignmentIds }, state: 'ACTIVE', paymentId: { not: paymentId } },
      });
      if (otherActive) {
        throw conflict('Another payment is currently pending verification for one of these sets');
      }
    }

    for (const al of allocs) {
      await tx.subscriptionPeriod.deleteMany({ where: { assignmentId: al.assignmentId, paymentId } });
      await tx.paymentAllocation.update({ where: { id: al.id }, data: { state: 'ACTIVE' } });

      const a = await tx.buyerAssignment.findUnique({ where: { id: al.assignmentId } });
      const prev = await tx.subscriptionPeriod.findFirst({
        where: { assignmentId: al.assignmentId },
        orderBy: { periodEnd: 'desc' },
        include: { payment: { select: { verifiedAt: true } } },
      });

      if (prev) {
        await tx.buyerAssignment.update({
          where: { id: a.id },
          data: {
            paidThrough: prev.periodEnd,
            renewalDate: prev.periodEnd,
            lastPaymentDate: prev.payment?.verifiedAt ?? null,
          },
        });
      } else {
        await tx.buyerAssignment.update({
          where: { id: a.id },
          data: {
            paidThrough: null,
            lastPaymentDate: null,
            renewalDate: toDateOnly(addDays(istDateString(a.assignedAt), a.billingDays)),
          },
        });
      }
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'SUBMITTED', verifiedById: null, verifiedAt: null, rejectReason: null },
    });

    const payment = await load();
    await audit(admin.id, 'PAYMENT_UNVERIFIED', 'Payment', paymentId, { paymentCode: payment.paymentCode, amount: payment.amount.toString() }, ip, tx);
    const buyerUser = await tx.buyerProfile.findUnique({ where: { id: payment.buyerId }, select: { userId: true } });
    await notifyUsers([buyerUser.userId], 'Payment reverted to pending', `${payment.paymentCode} ($${payment.amount}) was changed back to pending verification`, tx);
    return { payment: presentPayment(payment), alreadyPending: false };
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
  const now = Date.now();
  const since72h = new Date(now - 72 * 60 * 60 * 1000);
  const h24 = 24 * 60 * 60 * 1000;
  const [grace, windowDays] = await Promise.all([getSetting('graceDays'), getSetting('paymentWindowDays')]);
  const rows = await prisma.buyerAssignment.findMany({
    where: { buyerId, endedAt: null }, orderBy: { renewalDate: 'asc' },
    include: {
      inventory: {
        select: {
          id: true, inventoryCode: true, status: true, purchaseDate: true,
          items: { where: { status: 'ACTIVE' }, select: { id: true, email: true, status: true, statusReason: true, replacedAt: true }, orderBy: { email: 'asc' } },
          movements: { where: { createdAt: { gte: since72h } }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, type: true, reason: true, createdAt: true } },
          service: { select: { name: true } },
        },
      },
      allocations: {
        where: { state: { in: ['ACTIVE', 'FINAL'] } },
        include: {
          payment: {
            select: {
              id: true, paymentCode: true, status: true, paymentDate: true, verifiedAt: true, amount: true,
              periods: { select: { assignmentId: true, periodStart: true, periodEnd: true } },
            },
          },
        },
      },
    },
  });
  return rows.map((a) => {
    const activeAlloc = a.allocations.find((al) => al.state === 'ACTIVE');
    const locked = Boolean(activeAlloc);
    const items = a.inventory.items.map((i) => ({
      ...i,
      recentlyReplaced: Boolean(i.replacedAt && now - new Date(i.replacedAt).getTime() < h24),
    }));
    const emailCount = items.length;
    const totalAmount = new Decimal(a.price).mul(emailCount);
    const payable = !locked && emailCount > 0 && a.inventory.status === 'ASSIGNED' && isPayable(a, today, windowDays);
    const paidUntil = a.paidThrough ? fromDateOnly(a.paidThrough) : null;
    const billingStatus = locked ? 'PENDING_VERIFICATION' : (paidUntil && today < paidUntil ? 'PAID' : 'PENDING');
    return {
      assignmentId: a.id, inventoryCode: a.inventory.inventoryCode, items, emails: items.map((i) => i.email),
      emailCount, service: a.inventory.service.name,
      inventoryStatus: a.inventory.status, price: a.price, totalAmount, billingDays: a.billingDays, renewalDate: a.renewalDate, lastPaymentDate: a.lastPaymentDate,
      paidThrough: a.paidThrough, expectedStartDate: paidUntil || today, locked, payable, billingStatus,
      pendingPayment: activeAlloc ? {
        paymentCode: activeAlloc.payment.paymentCode,
        paymentDate: activeAlloc.payment.paymentDate,
        amount: activeAlloc.amount,
        billingDays: activeAlloc.billingDays ?? a.billingDays,
      } : null,
      lastThreeMonths: computeLastThreeMonths({ today, purchaseDate: a.inventory.purchaseDate, allocations: a.allocations }),
      recentHistory: a.inventory.movements,
      status: renewalStatus(a, today, grace, { locked, inventoryStatus: a.inventory.status }),
    };
  });
}

export async function buyerOverview(buyerId) {
  const today = todayIST();
  const currentMonth = today.slice(0, 7);
  const sets = await buyerSets(buyerId);
  const sum = (arr) => arr.reduce((s, x) => s.plus(x.totalAmount), new Decimal(0));
  const [paid, monthPaid, submitted] = await Promise.all([
    prisma.payment.aggregate({ where: { buyerId, status: 'VERIFIED' }, _sum: { amount: true } }),
    prisma.$queryRaw`SELECT COALESCE(SUM("amount"),0) AS total FROM "Payment"
      WHERE "buyerId" = ${buyerId} AND "status" = 'VERIFIED' AND to_char("paymentDate", 'YYYY-MM') = ${currentMonth}`,
    prisma.payment.aggregate({ where: { buyerId, status: 'SUBMITTED' }, _sum: { amount: true } }),
  ]);
  const pendingSets = sets.filter((s) => s.payable);
  const next = sets.filter((s) => s.inventoryStatus === 'ASSIGNED').map((s) => s.renewalDate).sort((a, b) => a - b)[0] ?? null;
  return {
    activeSets: sets.filter((s) => s.inventoryStatus === 'ASSIGNED').length,
    currentMonth,
    thisMonthPaid: monthPaid[0]?.total ?? new Decimal(0),
    totalPaid: paid._sum.amount ?? new Decimal(0),
    awaitingVerification: submitted._sum.amount ?? new Decimal(0),
    pendingAmount: sum(pendingSets),
    overdueAmount: sum(sets.filter((s) => s.status === 'OVERDUE' && !s.locked)),
    nextRenewalDate: next,
  };
}
