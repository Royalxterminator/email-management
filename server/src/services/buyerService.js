import { prisma, Decimal } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
import { fromDateOnly, todayIST } from '../lib/dates.js';
import { conflict, notFound } from '../lib/errors.js';
import { hashPassword } from './authService.js';
import { notifyAdmins } from './notificationService.js';

export async function createBuyer(actor, { name, username, password, phone, notes }, ip) {
  const passwordHash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    if (await tx.user.findUnique({ where: { username } })) throw conflict('Username already taken');
    const buyerCode = await nextCode(tx, 'buyer', 'BUY', 3, () => tx.buyerProfile.count());
    const user = await tx.user.create({
      data: {
        username, name, passwordHash, role: 'BUYER', mustChangePassword: true,
        buyerProfile: { create: { buyerCode, phone, notes } },
      },
      include: { buyerProfile: true },
    });
    await audit(actor.id, 'BUYER_CREATED', 'BuyerProfile', user.buyerProfile.id, { buyerCode, username }, ip, tx);
    await notifyAdmins('New buyer', `${buyerCode} (${name}) was created`, tx);
    return shape(user);
  });
}

const shape = (u) => ({
  id: u.buyerProfile.id, buyerCode: u.buyerProfile.buyerCode, name: u.name, username: u.username,
  phone: u.buyerProfile.phone, notes: u.buyerProfile.notes, isActive: u.isActive, createdAt: u.createdAt,
});

export async function listBuyers({ q, skip, take }) {
  const where = {
    deletedAt: null,
    ...(q && { OR: [
      { buyerCode: { contains: q, mode: 'insensitive' } },
      { user: { name: { contains: q, mode: 'insensitive' } } },
      { user: { username: { contains: q, mode: 'insensitive' } } },
    ] }),
  };
  const [rows, total] = await Promise.all([
    prisma.buyerProfile.findMany({
      where, skip, take, orderBy: { buyerCode: 'asc' },
      include: {
        user: true,
        assignments: {
          where: { endedAt: null, inventory: { deletedAt: null } },
          select: {
            inventory: {
              select: {
                _count: { select: { items: { where: { status: 'ACTIVE' } } } },
              },
            },
          },
        },
      },
    }),
    prisma.buyerProfile.count({ where }),
  ]);
  return {
    total,
    items: rows.map((b) => {
      const totalEmails = b.assignments.reduce((sum, a) => sum + (a.inventory?._count?.items ?? 0), 0);
      return {
        ...shape({ ...b.user, buyerProfile: b }),
        activeSets: b.assignments.length,
        totalEmails,
      };
    }),
  };
}

export async function getBuyer(id) {
  const b = await prisma.buyerProfile.findFirst({ where: { id, deletedAt: null }, include: { user: true } });
  if (!b) throw notFound('Buyer not found');
  return shape({ ...b.user, buyerProfile: b });
}

/** Soft-delete a buyer: ends active assignments (returns sets to AVAILABLE), disables login, retains financial/audit records. */
export async function deleteBuyer(actor, id, ip) {
  return prisma.$transaction(async (tx) => {
    const buyer = await tx.buyerProfile.findFirst({ where: { id, deletedAt: null }, include: { user: true } });
    if (!buyer) throw notFound('Buyer not found');

    const activeAssignments = await tx.buyerAssignment.findMany({
      where: { buyerId: id, endedAt: null },
      include: {
        inventory: { select: { id: true, status: true } },
        allocations: { where: { state: 'ACTIVE' }, select: { id: true } },
      },
    });
    if (activeAssignments.some((a) => a.allocations.length > 0)) {
      throw conflict('Buyer has a payment awaiting verification. Verify or reject it first.');
    }

    const now = new Date();
    for (const a of activeAssignments) {
      await tx.buyerAssignment.update({
        where: { id: a.id },
        data: { endedAt: now, endReason: 'Buyer deleted by admin' },
      });
      await tx.inventory.update({ where: { id: a.inventory.id }, data: { deletedAt: now } });
      await tx.stockMovement.create({
        data: {
          inventoryId: a.inventory.id,
          type: 'UNASSIGNED',
          fromStatus: a.inventory.status,
          toStatus: a.inventory.status,
          buyerId: id,
          assignmentId: a.id,
          actorId: actor.id,
          reason: `Buyer ${buyer.buyerCode} deleted`,
        },
      });
    }

    await tx.buyerProfile.update({ where: { id }, data: { deletedAt: now } });
    await tx.user.update({
      where: { id: buyer.userId },
      data: { isActive: false, deletedAt: now, tokenVersion: { increment: 1 } },
    });
    await audit(actor.id, 'BUYER_DELETED', 'BuyerProfile', id, { buyerCode: buyer.buyerCode, username: buyer.user.username }, ip, tx);
    return { deleted: true, buyerCode: buyer.buyerCode };
  });
}

/** Admin resets a buyer's password, unlocks any lockout, and invalidates existing sessions. */
export async function resetBuyerPassword(actor, id, newPassword, ip) {
  const buyer = await prisma.buyerProfile.findFirst({ where: { id, deletedAt: null }, include: { user: true } });
  if (!buyer) throw notFound('Buyer not found');
  const passwordHash = await hashPassword(newPassword);
  await prisma.user.update({
    where: { id: buyer.userId },
    data: { passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null, tokenVersion: { increment: 1 } },
  });
  await audit(actor.id, 'BUYER_PASSWORD_RESET', 'BuyerProfile', id, { buyerCode: buyer.buyerCode, username: buyer.user.username }, ip);
  return { ok: true, buyerCode: buyer.buyerCode, username: buyer.user.username };
}

const fmtDateIST = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
const fmtDtIST = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';

/** Generates a full plain-text backup of a buyer's sets, emails, last paid dates, reported emails, and payment history. */
export async function exportBuyerTxt(id) {
  const buyer = await prisma.buyerProfile.findFirst({
    where: { id, deletedAt: null },
    include: { user: true },
  });
  if (!buyer) throw notFound('Buyer not found');

  const today = todayIST();
  const [assignments, payments, reported] = await Promise.all([
    prisma.buyerAssignment.findMany({
      where: { buyerId: id, endedAt: null, inventory: { deletedAt: null } },
      orderBy: { inventory: { inventoryCode: 'asc' } },
      include: {
        inventory: {
          include: {
            service: { select: { name: true } },
            items: { where: { status: 'ACTIVE' }, orderBy: { email: 'asc' }, select: { email: true } },
          },
        },
        allocations: { where: { state: 'ACTIVE' }, select: { id: true } },
        periods: {
          orderBy: { periodEnd: 'desc' },
          take: 1,
          include: { payment: { select: { paymentCode: true, amount: true, paymentDate: true, verifiedAt: true } } },
        },
      },
    }),
    prisma.payment.findMany({
      where: { buyerId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        allocations: { select: { assignment: { select: { inventory: { select: { inventoryCode: true } } } } } },
      },
    }),
    prisma.setItem.findMany({
      where: {
        status: { in: ['HOLD', 'WIPED', 'REMOVED'] },
        inventory: { deletedAt: null },
        OR: [
          { reportedByBuyerId: id },
          { inventory: { assignments: { some: { buyerId: id, endedAt: null } } } },
        ],
      },
      orderBy: { statusUpdatedAt: 'desc' },
      select: {
        email: true, status: true, statusReason: true, statusUpdatedAt: true,
        inventory: { select: { inventoryCode: true } },
      },
    }),
  ]);

  const totalEmails = assignments.reduce((n, a) => n + a.inventory.items.length, 0);
  const lines = [];
  lines.push('==================================================');
  lines.push(`BUYER: ${buyer.user.name} (${buyer.buyerCode}) | @${buyer.user.username}`);
  if (buyer.phone) lines.push(`Phone: ${buyer.phone}`);
  lines.push(`Exported: ${fmtDtIST(new Date())} IST`);
  lines.push(`Active Sets: ${assignments.length} | Active Emails: ${totalEmails}`);
  lines.push('==================================================');
  lines.push('');

  if (!assignments.length) {
    lines.push('(No active sets assigned)');
    lines.push('');
  }

  for (const a of assignments) {
    const emails = a.inventory.items.map((x) => x.email);
    const rate = new Decimal(a.price);
    const total = rate.mul(emails.length);
    const hasPending = a.allocations.length > 0;
    const paidUntil = a.paidThrough ? fromDateOnly(a.paidThrough) : null;
    const statusLabel = hasPending
      ? 'PENDING VERIFICATION ⏳'
      : (paidUntil && today < paidUntil ? 'PAID ✅' : 'PENDING ⏳');

    const latestPeriod = a.periods[0];
    let lastPaidLine = 'Last Paid: Not paid yet';
    if (latestPeriod?.payment) {
      const p = latestPeriod.payment;
      lastPaidLine = `Last Paid: ${fmtDateIST(p.verifiedAt || p.paymentDate)} | Period: ${fmtDateIST(latestPeriod.periodStart)} – ${fmtDateIST(latestPeriod.periodEnd)} | $${Number(p.amount).toFixed(2)} (${p.paymentCode})`;
    } else if (a.lastPaymentDate) {
      lastPaidLine = `Last Paid: ${fmtDateIST(a.lastPaymentDate)}`;
    }

    lines.push('__________________________________________________');
    lines.push(`${a.inventory.inventoryCode} | ${a.inventory.service.name} | ${emails.length}x @ $${rate.toFixed(2)} = $${total.toFixed(2)}`);
    lines.push(`Status: ${statusLabel}`);
    lines.push(`Renewal Date: ${fmtDateIST(a.renewalDate)}`);
    lines.push(lastPaidLine);
    lines.push('__________________________________________________');
    for (const em of emails) lines.push(em);
    lines.push('');
  }

  if (reported.length) {
    lines.push('==================================================');
    lines.push(`HOLD / WIPE / REMOVE (${reported.length})`);
    lines.push('==================================================');
    for (const r of reported) {
      lines.push(`[${r.status}] ${fmtDateIST(r.statusUpdatedAt)} | ${r.inventory.inventoryCode} | ${r.email}${r.statusReason ? ` — ${r.statusReason}` : ''}`);
    }
    lines.push('');
  }

  if (payments.length) {
    lines.push('==================================================');
    lines.push(`PAYMENT HISTORY (Latest ${payments.length})`);
    lines.push('==================================================');
    for (const p of payments) {
      const sets = p.allocations.map((al) => al.assignment.inventory.inventoryCode).join(', ');
      lines.push(`${fmtDateIST(p.paymentDate)} | ${p.paymentCode} | $${Number(p.amount).toFixed(2)} | ${p.status} | ${sets}`);
    }
    lines.push('');
  }

  const safeName = `${buyer.user.name}-${buyer.buyerCode}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return {
    filename: `${safeName}-${today}.txt`,
    content: lines.join('\n'),
  };
}
