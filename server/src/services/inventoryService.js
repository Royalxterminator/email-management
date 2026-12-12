import { prisma, Decimal } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';
import { addDays, fromDateOnly, todayIST, toDateOnly } from '../lib/dates.js';
import { computeLastThreeMonths } from '../lib/renewal.js';
import { AppError, conflict, notFound } from '../lib/errors.js';
import { notifyAdmins, notifyUsers } from './notificationService.js';
import { rejectPayment, unverifyPayment, verifyPayment } from './paymentService.js';
import { sendTelegramToAdmins, sendTelegramToUser } from './telegramService.js';

/**
 * Inventory row == a numbered SET (SET-001, SET-002, …) holding one or more emails (SetItem).
 * Price, status, assignment, payments and renewals are all per set.
 */

// Explicit allow-list: credential columns are NEVER selected by list/detail endpoints.
const safeSelect = {
  id: true, inventoryCode: true, purchaseDate: true, sellingPrice: true,
  status: true, remarks: true, createdAt: true, updatedAt: true,
  service: { select: { id: true, name: true, billingPeriodDays: true } },
  items: {
    select: {
      id: true, email: true, status: true, statusReason: true, statusUpdatedAt: true, replacedAt: true,
      reportedByBuyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } },
    },
    orderBy: { email: 'asc' },
  },
  assignments: {
    where: { endedAt: null }, take: 1,
    select: {
      id: true, assignedAt: true, renewalDate: true, paidThrough: true, lastPaymentDate: true, price: true,
      buyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } },
      allocations: {
        where: { state: 'ACTIVE' },
        select: { id: true },
      },
    },
  },
};

const H24 = 24 * 60 * 60 * 1000;
const present = ({ assignments, items, ...i }) => {
  const a = assignments[0];
  const now = Date.now();
  const itemCounts = { active: 0, hold: 0, wiped: 0, issue: 0, removed: 0 };
  const mappedItems = items.map((x) => {
    const k = (x.status || 'ACTIVE').toLowerCase();
    const isRecentStatus = k === 'active' || Boolean(x.statusUpdatedAt && now - new Date(x.statusUpdatedAt).getTime() < H24);
    if (k in itemCounts && isRecentStatus) itemCounts[k] += 1;
    const recentlyReplaced = Boolean(x.replacedAt && now - new Date(x.replacedAt).getTime() < H24);
    return {
      id: x.id, email: x.email, status: x.status, statusReason: x.statusReason, statusUpdatedAt: x.statusUpdatedAt,
      replacedAt: x.replacedAt ?? null, recentlyReplaced,
      reportedBy: x.reportedByBuyer ? { id: x.reportedByBuyer.id, buyerCode: x.reportedByBuyer.buyerCode, name: x.reportedByBuyer.user.name } : null,
    };
  });
  const activeEmails = mappedItems.filter((x) => x.status === 'ACTIVE').map((x) => x.email);
  const today = todayIST();
  let currentMonthStatus = null;
  if (a) {
    const hasPendingVerify = (a.allocations ?? []).length > 0;
    const paidUntil = a.paidThrough ? fromDateOnly(a.paidThrough) : null;
    if (hasPendingVerify) currentMonthStatus = 'PENDING_VERIFICATION';
    else if (paidUntil && today < paidUntil) currentMonthStatus = 'PAID';
    else currentMonthStatus = 'PENDING';
  }
  return { ...i, items: mappedItems, itemCounts, emails: activeEmails, emailCount: activeEmails.length, currentMonth: today.slice(0, 7), currentMonthStatus, assignment: a && {
    id: a.id, assignedAt: a.assignedAt, renewalDate: a.renewalDate, paidThrough: a.paidThrough, lastPaymentDate: a.lastPaymentDate, price: a.price,
    buyerId: a.buyer.id, buyerCode: a.buyer.buyerCode, buyerName: a.buyer.user.name,
  } };
};

const encItem = (e) => ({ email: e.email, ...(e.credential ? encryptSecret(e.credential) : {}) });

/** Normalize pasted multi-line/Unicode-line-separator blocks & de-duplicate emails inside one set (case-insensitive). */
const uniqEmails = (emails) => {
  const expanded = [];
  for (const e of emails) {
    const parts = String(e.email || '')
      .split(/[\r\n\u2028\u2029]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length <= 1) {
      if (parts[0]) expanded.push({ email: parts[0], credential: e.credential });
    } else {
      for (const line of parts) {
        const idx = line.indexOf(',');
        expanded.push(
          idx === -1
            ? { email: line, credential: e.credential }
            : { email: line.slice(0, idx).trim(), credential: line.slice(idx + 1).trim() || e.credential },
        );
      }
    }
  }
  const seen = new Set();
  return expanded.filter((e) => {
    const k = e.email.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** An email may live in only one non-deleted set per service. */
async function assertEmailsFree(tx, serviceId, emails) {
  const dupes = await tx.setItem.findMany({
    where: { email: { in: emails, mode: 'insensitive' }, inventory: { serviceId, deletedAt: null } },
    select: { email: true, inventory: { select: { inventoryCode: true } } },
  });
  if (dupes.length) throw conflict('Some emails are already in another set for this service',
    dupes.map((d) => `${d.email} (${d.inventory.inventoryCode})`));
}

const formatSetCode = (n) => `SET-${String(n).padStart(2, '0')}`;

async function createSetRow(tx, { actor, service, emails, purchaseDate, price, remarks, status = 'AVAILABLE', n }) {
  const set = await tx.inventory.create({ data: {
    inventoryCode: formatSetCode(n), serviceId: service.id, internalRef: `${emails.length} email(s)`,
    purchaseDate: toDateOnly(purchaseDate), sellingPrice: price ?? service.defaultPrice, status, remarks, createdById: actor.id,
    items: { create: emails.map(encItem) },
  } });
  return set;
}

/** Next sequential set number (1 => SET-01) scoped per buyer (or per unassigned stock if buyerId is null). */
async function nextSetNumber(tx, buyerId = null) {
  const lockKey = buyerId ? `set:${buyerId}` : 'set:stock';
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
  const existing = buyerId
    ? await tx.inventory.findMany({
        where: { deletedAt: null, assignments: { some: { endedAt: null, buyerId } } },
        select: { inventoryCode: true },
      })
    : await tx.inventory.findMany({
        where: { deletedAt: null, assignments: { none: { endedAt: null } } },
        select: { inventoryCode: true },
      });
  let max = 0;
  for (const row of existing) {
    const m = row.inventoryCode.match(/^SET-(\d+)$/i);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export async function createInventory(actor, input, ip) {
  const service = await prisma.service.findFirst({ where: { id: input.serviceId, isActive: true } });
  if (!service) throw notFound('Service not found');
  const emails = uniqEmails(input.emails);
  return prisma.$transaction(async (tx) => {
    await assertEmailsFree(tx, service.id, emails.map((e) => e.email));
    let buyer = null;
    if (input.buyerId) {
      buyer = await tx.buyerProfile.findFirst({ where: { id: input.buyerId, deletedAt: null }, include: { user: true } });
      if (!buyer || !buyer.user.isActive) throw notFound('Buyer not found or disabled');
    }
    const n = await nextSetNumber(tx, buyer?.id ?? null);
    const status = buyer ? 'ASSIGNED' : 'AVAILABLE';
    const set = await createSetRow(tx, { actor, service, emails, purchaseDate: input.purchaseDate, price: input.sellingPrice, remarks: input.remarks, status, n });
    if (buyer) {
      const days = service.billingPeriodDays;
      const assignment = await tx.buyerAssignment.create({
        data: {
          inventoryId: set.id, buyerId: buyer.id, assignedById: actor.id,
          price: input.sellingPrice ?? service.defaultPrice, billingDays: days,
          renewalDate: toDateOnly(addDays(todayIST(), days)),
        },
      });
      await tx.stockMovement.create({
        data: {
          inventoryId: set.id, type: 'ASSIGNED', fromStatus: null, toStatus: 'ASSIGNED',
          buyerId: buyer.id, assignmentId: assignment.id, actorId: actor.id, reason: 'Set created and assigned to buyer',
        },
      });
      await notifyUsers([buyer.userId], 'New set assigned', `${set.inventoryCode} (${service.name}) was assigned to you`, tx);
    } else {
      await tx.stockMovement.create({ data: { inventoryId: set.id, type: 'CREATED', toStatus: 'AVAILABLE', actorId: actor.id, reason: 'Set added' } });
    }
    await audit(actor.id, 'INVENTORY_CREATED', 'Inventory', set.id, { inventoryCode: set.inventoryCode, emails: emails.length, buyerCode: buyer?.buyerCode ?? null }, ip, tx);
    return present(await tx.inventory.findUnique({ where: { id: set.id }, select: safeSelect }));
  });
}

export async function listInventory({ q, status, serviceId, buyerId, skip, take }) {
  const itemFilterStatuses = ['HOLD', 'WIPED', 'ISSUE'];
  const and = [];
  if (status) {
    and.push(itemFilterStatuses.includes(status)
      ? { OR: [{ status }, { items: { some: { status } } }] }
      : { status });
  }
  if (buyerId === 'unassigned') {
    and.push({ assignments: { none: { endedAt: null } } });
  } else if (buyerId) {
    and.push({ assignments: { some: { endedAt: null, buyerId } } });
  }
  if (q) {
    and.push({ OR: [
      { inventoryCode: { contains: q, mode: 'insensitive' } },
      { items: { some: { email: { contains: q, mode: 'insensitive' } } } },
      { assignments: { some: { endedAt: null, buyer: { buyerCode: { contains: q, mode: 'insensitive' } } } } },
    ] });
  }
  const where = {
    deletedAt: null,
    ...(serviceId && { serviceId }),
    ...(and.length && { AND: and }),
  };
  const [rows, total] = await Promise.all([
    prisma.inventory.findMany({ where, skip, take, orderBy: { inventoryCode: 'desc' }, select: safeSelect }),
    prisma.inventory.count({ where }),
  ]);
  return { total, items: rows.map(present) };
}

export async function getInventory(id) {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const inv = await prisma.inventory.findFirst({ where: { id, deletedAt: null }, select: {
    ...safeSelect,
    movements: { where: { createdAt: { gte: since24h } }, orderBy: { createdAt: 'desc' }, take: 50 },
  } });
  if (!inv) throw notFound('Set not found');
  const allocations = await prisma.paymentAllocation.findMany({
    where: { assignment: { inventoryId: id }, state: { in: ['ACTIVE', 'FINAL'] } },
    include: {
      payment: {
        select: {
          id: true, paymentCode: true, status: true, paymentDate: true, verifiedAt: true, amount: true,
          periods: { select: { assignmentId: true, periodStart: true, periodEnd: true } },
        },
      },
    },
  });
  const lastThreeMonths = computeLastThreeMonths({ today: todayIST(), purchaseDate: inv.purchaseDate, allocations });
  const { movements, ...rest } = inv;
  return { ...present(rest), movements, lastThreeMonths };
}

/** Assign an AVAILABLE set to a buyer. Row-locks the set so two admins cannot both assign it. */
export async function assignInventory(actor, inventoryId, { buyerId, price, renewalDate }, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw notFound('Set not found');
    if (locked[0].status !== 'AVAILABLE') throw conflict(`Set is not available (status: ${locked[0].status})`);
    const buyer = await tx.buyerProfile.findFirst({ where: { id: buyerId, deletedAt: null }, include: { user: true } });
    if (!buyer || !buyer.user.isActive) throw notFound('Buyer not found or disabled');
    const inv = await tx.inventory.findUnique({ where: { id: inventoryId }, include: { service: true } });

    const days = inv.service.billingPeriodDays;
    const nextNum = await nextSetNumber(tx, buyerId);
    const newCode = formatSetCode(nextNum);
    const assignment = await tx.buyerAssignment.create({
      data: {
        inventoryId, buyerId, assignedById: actor.id,
        price: price ?? inv.sellingPrice, billingDays: days,
        renewalDate: toDateOnly(renewalDate ?? addDays(todayIST(), days)),
      },
    });
    await tx.inventory.update({ where: { id: inventoryId }, data: { status: 'ASSIGNED', inventoryCode: newCode } });
    await tx.stockMovement.create({ data: {
      inventoryId, type: 'ASSIGNED', fromStatus: 'AVAILABLE', toStatus: 'ASSIGNED',
      buyerId, assignmentId: assignment.id, actorId: actor.id, reason: 'Assigned to buyer',
    } });
    await audit(actor.id, 'INVENTORY_ASSIGNED', 'Inventory', inventoryId, { buyerCode: buyer.buyerCode, assignmentId: assignment.id, inventoryCode: newCode }, ip, tx);
    await notifyUsers([buyer.userId], 'New set assigned', `${newCode} (${inv.service.name}) was assigned to you`, tx);
    return assignment;
  });
}

/** Explicit, audited credential reveal for a whole set. Admin: any set. Buyer: only sets actively assigned to them. */
export async function revealCredential(actor, { inventoryId, assignmentId }, ip) {
  let inv;
  const include = { items: { orderBy: { email: 'asc' } } };
  if (actor.role === 'BUYER') {
    const a = await prisma.buyerAssignment.findFirst({
      where: { id: assignmentId, buyerId: actor.buyerProfile.id, endedAt: null, inventory: { status: 'ASSIGNED', deletedAt: null } },
      include: { inventory: { include } },
    });
    if (!a) throw notFound('Set not found'); // same response whether it doesn't exist or belongs to someone else
    inv = a.inventory;
  } else {
    inv = await prisma.inventory.findFirst({ where: { id: inventoryId, deletedAt: null }, include });
    if (!inv) throw notFound('Set not found');
  }
  const items = inv.items
    .filter((i) => actor.role !== 'BUYER' || i.status === 'ACTIVE')
    .map((i) => ({ email: i.email, credential: decryptSecret(i) }));
  await audit(actor.id, 'CREDENTIAL_VIEWED', 'Inventory', inv.id, { inventoryCode: inv.inventoryCode, role: actor.role, emails: items.length }, ip);
  return { inventoryCode: inv.inventoryCode, items };
}

export async function listServices() {
  return prisma.service.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
}
export async function createService(actor, data, ip) {
  const s = await prisma.service.create({ data });
  await audit(actor.id, 'SERVICE_CREATED', 'Service', s.id, { name: s.name }, ip);
  return s;
}

/**
 * Manual entry of sets already sold to a buyer. Each entry in `sets` becomes the NEXT numbered set
 * (SET-00N). Optionally records ONE already-received payment (VERIFIED, method MANUAL_ENTRY) covering them.
 * `price` is per SET.
 */
export async function bulkAddAndAssign(actor, input, ip) {
  const { buyerId, serviceId, assignedDate, price, alreadyPaid, paidDate } = input;
  const service = await prisma.service.findFirst({ where: { id: serviceId, isActive: true } });
  if (!service) throw notFound('Service not found');
  const sets = input.sets.map((s) => uniqEmails(s.emails));
  const allEmails = sets.flat().map((e) => e.email.toLowerCase());
  if (new Set(allEmails).size !== allEmails.length) throw conflict('The same email appears in more than one set in this list');

  return prisma.$transaction(async (tx) => {
    const buyer = await tx.buyerProfile.findFirst({ where: { id: buyerId, deletedAt: null }, include: { user: true } });
    if (!buyer || !buyer.user.isActive) throw notFound('Buyer not found or disabled');
    await assertEmailsFree(tx, serviceId, sets.flat().map((e) => e.email));

    let n = (await nextSetNumber(tx, buyerId)) - 1;
    const unitPrice = price ?? service.defaultPrice;
    const assigned = assignedDate ?? todayIST();
    const renewal = addDays(assigned, service.billingPeriodDays);
    const assignedAt = new Date(`${assigned}T06:30:00.000Z`); // noon IST of that date
    const created = [];

    for (const emails of sets) {
      n += 1;
      const set = await createSetRow(tx, { actor, service, emails, purchaseDate: assigned, price: unitPrice, status: 'ASSIGNED', remarks: 'Manually entered (pre-existing sale)', n });
      const a = await tx.buyerAssignment.create({ data: {
        inventoryId: set.id, buyerId, assignedById: actor.id, assignedAt, price: unitPrice,
        billingDays: service.billingPeriodDays, renewalDate: toDateOnly(renewal),
      } });
      await tx.stockMovement.create({ data: { inventoryId: set.id, type: 'ASSIGNED', toStatus: 'ASSIGNED',
        buyerId, assignmentId: a.id, actorId: actor.id, reason: 'Manual entry of existing sale' } });
      created.push({ set, a, emailCount: emails.length });
    }

    let payment = null;
    if (alreadyPaid) {
      const total = created.reduce((s, c) => s.plus(new Decimal(c.a.price).mul(c.emailCount)), new Decimal(0));
      const pDate = paidDate ?? assigned;
      const verifiedAt = new Date(`${pDate}T06:30:00.000Z`);
      const paymentCode = await nextCode(tx, 'payment', 'PAY-', 6, () => tx.payment.count());
      payment = await tx.payment.create({ data: {
        paymentCode, buyerId, amount: total, paymentDate: toDateOnly(pDate), method: 'MANUAL_ENTRY',
        txnRef: 'Manual entry', status: 'VERIFIED', idempotencyKey: `manual-${paymentCode}`,
        verifiedById: actor.id, verifiedAt,
        allocations: { create: created.map((c) => ({ assignmentId: c.a.id, amount: new Decimal(c.a.price).mul(c.emailCount), state: 'FINAL' })) },
      } });
      for (const { a } of created) {
        await tx.subscriptionPeriod.create({ data: { assignmentId: a.id, paymentId: payment.id, periodStart: toDateOnly(assigned), periodEnd: toDateOnly(renewal) } });
        await tx.buyerAssignment.update({ where: { id: a.id }, data: { paidThrough: toDateOnly(renewal), lastPaymentDate: verifiedAt } });
      }
    }
    await audit(actor.id, 'INVENTORY_BULK_ASSIGNED', 'BuyerProfile', buyerId, { buyerCode: buyer.buyerCode, sets: created.map((c) => c.set.inventoryCode), alreadyPaid: !!alreadyPaid, paymentCode: payment?.paymentCode }, ip, tx);
    await notifyUsers([buyer.userId], 'Sets added to your account', `${created.length} set(s) were added to your account`, tx);
    return { count: created.length, setCodes: created.map((c) => c.set.inventoryCode), emails: allEmails.length, paymentCode: payment?.paymentCode ?? null, renewalDate: renewal };
  });
}

const MOVE_TYPE = { HOLD: 'TO_HOLD', WIPED: 'TO_WIPED', ISSUE: 'TO_ISSUE', AVAILABLE: 'RESTORED' };

async function moveInventoryTx(tx, { actor, inventoryId, targetStatus, reason, buyerIdScope = null, ip }) {
  const locked = await tx.$queryRaw`SELECT id, status, "inventoryCode" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!locked.length) throw notFound('Set not found');
  const fromStatus = locked[0].status;
  const code = locked[0].inventoryCode;

  if (fromStatus === targetStatus) throw conflict(`Set is already ${targetStatus}`);
  if (fromStatus === 'WIPED' && targetStatus === 'AVAILABLE') {
    throw conflict('Wiped sets cannot be restored to available');
  }

  const active = await tx.buyerAssignment.findFirst({
    where: { inventoryId, endedAt: null },
    include: {
      buyer: { select: { id: true, buyerCode: true, userId: true } },
      allocations: { where: { state: 'ACTIVE' }, select: { id: true } },
    },
  });

  if (buyerIdScope) {
    if (!active || active.buyerId !== buyerIdScope || fromStatus !== 'ASSIGNED') {
      throw notFound('Set not found');
    }
  }

  if (active?.allocations.length) {
    throw conflict('Set has a payment awaiting verification. Verify or reject it first.');
  }

  const now = new Date();
  if (active) {
    await tx.buyerAssignment.update({
      where: { id: active.id },
      data: { endedAt: now, endReason: reason || `Moved to ${targetStatus}` },
    });
  }

  await tx.inventory.update({ where: { id: inventoryId }, data: { status: targetStatus } });

  if (targetStatus === 'WIPED') {
    await tx.setItem.updateMany({
      where: { inventoryId },
      data: { credentialEnc: null, credentialIv: null, credentialTag: null },
    });
  }

  const movement = await tx.stockMovement.create({
    data: {
      inventoryId,
      type: MOVE_TYPE[targetStatus] || 'STATUS_CHANGE',
      fromStatus,
      toStatus: targetStatus,
      buyerId: active?.buyerId ?? null,
      assignmentId: active?.id ?? null,
      actorId: actor.id,
      reason: reason || `Moved to ${targetStatus}`,
    },
  });

  await audit(actor.id, 'INVENTORY_STATUS_CHANGED', 'Inventory', inventoryId, {
    inventoryCode: code, fromStatus, toStatus: targetStatus, reason: reason || null, buyerCode: active?.buyer?.buyerCode ?? null,
  }, ip, tx);

  if (buyerIdScope) {
    await notifyAdmins(
      `Set moved to ${targetStatus}`,
      `${active.buyer.buyerCode} moved ${code} to ${targetStatus}${reason ? `: ${reason}` : ''}`,
      tx,
    );
  } else if (active?.buyer?.userId) {
    await notifyUsers(
      [active.buyer.userId],
      `Set ${code} moved to ${targetStatus}`,
      `Admin moved ${code} to ${targetStatus}${reason ? `: ${reason}` : ''}`,
      tx,
    );
  }

  const updated = await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect });
  return { set: present(updated), movement };
}

/** Admin moves a set to HOLD, WIPED, ISSUE, or AVAILABLE (atomic). */
export async function changeSetStatus(actor, inventoryId, { status, reason }, ip) {
  return prisma.$transaction((tx) => moveInventoryTx(tx, { actor, inventoryId, targetStatus: status, reason, ip }));
}

/** Buyer moves one of THEIR active sets to HOLD, WIPED, or ISSUE (atomic, removes from active stock). */
export async function buyerMoveSet(actor, buyerId, assignmentId, { action, reason }, ip) {
  const a = await prisma.buyerAssignment.findFirst({
    where: { id: assignmentId, buyerId, endedAt: null },
    select: { inventoryId: true },
  });
  if (!a) throw notFound('Set not found');
  return prisma.$transaction((tx) =>
    moveInventoryTx(tx, { actor, inventoryId: a.inventoryId, targetStatus: action, reason, buyerIdScope: buyerId, ip }),
  );
}

/** Admin soft-deletes (removes) a set. Ends any active assignment if no pending payment lock. */
export async function removeSet(actor, inventoryId, reason, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status, "inventoryCode" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw notFound('Set not found');
    const { status: fromStatus, inventoryCode: code } = locked[0];

    const active = await tx.buyerAssignment.findFirst({
      where: { inventoryId, endedAt: null },
      include: {
        buyer: { select: { id: true, buyerCode: true, userId: true } },
        allocations: { where: { state: 'ACTIVE' }, select: { id: true } },
      },
    });
    if (active?.allocations.length) {
      throw conflict('Set has a payment awaiting verification. Verify or reject it first.');
    }

    const now = new Date();
    if (active) {
      await tx.buyerAssignment.update({
        where: { id: active.id },
        data: { endedAt: now, endReason: reason || 'Set removed by admin' },
      });
    }
    await tx.inventory.update({ where: { id: inventoryId }, data: { deletedAt: now } });
    await tx.stockMovement.create({
      data: {
        inventoryId, type: 'UNASSIGNED', fromStatus, toStatus: fromStatus,
        buyerId: active?.buyerId ?? null, assignmentId: active?.id ?? null,
        actorId: actor.id, reason: reason || 'Set removed',
      },
    });
    await audit(actor.id, 'INVENTORY_REMOVED', 'Inventory', inventoryId, { inventoryCode: code, reason: reason || null }, ip, tx);
    if (active?.buyer?.userId) {
      await notifyUsers([active.buyer.userId], `Set ${code} removed`, `Admin removed ${code} from your account`, tx);
    }
    return { removed: true, inventoryCode: code };
  });
}

/** Admin removes a single email permanently (active sets must keep at least 1 email; reported emails can always be deleted). */
export async function removeSetEmail(actor, inventoryId, itemId, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, "inventoryCode" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw notFound('Set not found');
    const item = await tx.setItem.findFirst({ where: { id: itemId, inventoryId } });
    if (!item) throw notFound('Email not found in this set');
    const count = await tx.setItem.count({ where: { inventoryId } });
    if (item.status === 'ACTIVE' && count <= 1) {
      throw conflict('Cannot remove the last email in a set. Wipe or remove the set instead.');
    }
    await tx.setItem.delete({ where: { id: itemId } });
    const remainingActive = await tx.setItem.count({ where: { inventoryId, status: 'ACTIVE' } });
    await tx.inventory.update({ where: { id: inventoryId }, data: { internalRef: `${remainingActive} email(s)` } });
    await audit(actor.id, 'SET_EMAIL_REMOVED', 'Inventory', inventoryId, { inventoryCode: locked[0].inventoryCode, email: item.email, previousStatus: item.status }, ip, tx);
    return present(await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect }));
  });
}

const ITEM_MOVE_TYPE = { HOLD: 'TO_HOLD', WIPED: 'TO_WIPED', ISSUE: 'TO_ISSUE', ACTIVE: 'RESTORED', REMOVED: 'UNASSIGNED' };

async function updateSetItemStatusTx(tx, { actor, inventoryId, itemId, targetStatus, reason, buyerIdScope = null, ip }) {
  const locked = await tx.$queryRaw`SELECT id, status, "inventoryCode" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!locked.length) throw notFound('Set not found');
  const code = locked[0].inventoryCode;

  const active = await tx.buyerAssignment.findFirst({
    where: { inventoryId, endedAt: null },
    include: { buyer: { select: { id: true, buyerCode: true, userId: true } } },
  });
  if (buyerIdScope && (!active || active.buyerId !== buyerIdScope || locked[0].status !== 'ASSIGNED')) {
    throw notFound('Set not found');
  }

  const item = await tx.setItem.findFirst({ where: { id: itemId, inventoryId } });
  if (!item) throw notFound('Email not found in this set');
  if (item.status === targetStatus) throw conflict(`${item.email} is already ${targetStatus}`);

  const restoring = targetStatus === 'ACTIVE';
  const wipeCreds = targetStatus === 'WIPED';
  await tx.setItem.update({
    where: { id: itemId },
    data: {
      status: targetStatus,
      statusReason: restoring ? null : (reason || null),
      statusUpdatedAt: restoring ? null : new Date(),
      reportedByBuyerId: restoring ? null : (buyerIdScope ?? active?.buyerId ?? null),
      ...(wipeCreds ? { credentialEnc: null, credentialIv: null, credentialTag: null } : {}),
    },
  });

  await tx.stockMovement.create({
    data: {
      inventoryId,
      type: ITEM_MOVE_TYPE[targetStatus] || 'STATUS_CHANGE',
      fromStatus: locked[0].status,
      toStatus: locked[0].status,
      buyerId: active?.buyerId ?? null,
      assignmentId: active?.id ?? null,
      actorId: actor.id,
      reason: `Email ${item.email} -> ${targetStatus}${reason ? `: ${reason}` : ''}`,
    },
  });

  await audit(actor.id, 'SET_EMAIL_STATUS_CHANGED', 'Inventory', inventoryId, {
    inventoryCode: code, email: item.email, fromStatus: item.status, toStatus: targetStatus, reason: reason || null,
  }, ip, tx);

  if (buyerIdScope) {
    await notifyAdmins(
      `Email ${targetStatus} in ${code}`,
      `${active.buyer.buyerCode} marked ${item.email} (${code}) as ${targetStatus}${reason ? `: ${reason}` : ''}`,
      tx,
    );
  } else if (active?.buyer?.userId) {
    await notifyUsers(
      [active.buyer.userId],
      `Email updated in ${code}`,
      `Admin marked ${item.email} (${code}) as ${targetStatus}${reason ? `: ${reason}` : ''}`,
      tx,
    );
  }

  return present(await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect }));
}

/** Admin updates an individual email's status (ACTIVE, HOLD, WIPED, ISSUE, REMOVED). */
export async function changeSetItemStatus(actor, inventoryId, itemId, { status, reason }, ip) {
  return prisma.$transaction((tx) =>
    updateSetItemStatusTx(tx, { actor, inventoryId, itemId, targetStatus: status, reason, ip }),
  );
}

/** Admin replaces an email inside a set (from active list or from Hold) with a new email, setting it ACTIVE. */
export async function replaceSetEmail(actor, inventoryId, itemId, { email, credential, reason }, ip) {
  const newEmail = email.trim();
  const cleanCredential = credential && String(credential).trim() ? String(credential).trim() : null;

  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status, "inventoryCode", "serviceId" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw notFound('Set not found');
    const { status: setStatus, inventoryCode: code, serviceId } = locked[0];

    const item = await tx.setItem.findFirst({ where: { id: itemId, inventoryId } });
    if (!item) throw notFound('Email not found in this set');

    const dup = await tx.setItem.findFirst({
      where: {
        id: { not: itemId },
        email: { equals: newEmail, mode: 'insensitive' },
        inventory: { serviceId, deletedAt: null },
      },
      select: { email: true, inventory: { select: { inventoryCode: true } } },
    });
    if (dup) throw conflict(`${newEmail} is already in ${dup.inventory.inventoryCode} for this service`);

    const enc = cleanCredential
      ? encryptSecret(cleanCredential)
      : { credentialEnc: null, credentialIv: null, credentialTag: null };

    await tx.setItem.update({
      where: { id: itemId },
      data: {
        email: newEmail,
        status: 'ACTIVE',
        statusReason: null,
        statusUpdatedAt: null,
        replacedAt: new Date(),
        reportedByBuyerId: null,
        ...enc,
      },
    });

    const activeCount = await tx.setItem.count({ where: { inventoryId, status: 'ACTIVE' } });
    await tx.inventory.update({ where: { id: inventoryId }, data: { internalRef: `${activeCount} email(s)` } });

    const active = await tx.buyerAssignment.findFirst({
      where: { inventoryId, endedAt: null },
      include: { buyer: { select: { id: true, userId: true } } },
    });

    await tx.stockMovement.create({
      data: {
        inventoryId,
        type: 'REPLACED',
        fromStatus: setStatus,
        toStatus: setStatus,
        buyerId: active?.buyerId ?? null,
        assignmentId: active?.id ?? null,
        actorId: actor.id,
        reason: `Replaced ${item.email} -> ${newEmail}${reason ? `: ${reason}` : ''}`,
      },
    });

    await audit(actor.id, 'SET_EMAIL_REPLACED', 'Inventory', inventoryId, {
      inventoryCode: code, oldEmail: item.email, newEmail, passwordSet: Boolean(cleanCredential), fromItemStatus: item.status, reason: reason || null,
    }, ip, tx);

    const result = present(await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect }));
    const serviceLabel = result?.service?.name ? ` (${result.service.name})` : '';
    const notifTitle = `Email replaced in ${code}${serviceLabel}`;
    const detailLines = [
      `Old email: ${item.email}`,
      `New email: ${newEmail}`,
      ...(cleanCredential ? [`Password: ${cleanCredential}`] : []),
    ];

    if (active?.buyer?.userId) {
      await notifyUsers(
        [active.buyer.userId],
        notifTitle,
        detailLines.join('\n'),
        tx,
      );
    }

    return {
      result,
      buyerUserId: active?.buyer?.userId ?? null,
      notifTitle,
      telegramText: [`🔄 ${notifTitle}`, '', ...detailLines].join('\n'),
    };
  });

  if (outcome.buyerUserId) {
    await sendTelegramToUser(outcome.buyerUserId, outcome.notifTitle, outcome.telegramText);
  }

  return outcome.result;
}

async function updateSetPriceTx(tx, { actor, inventoryId, newPrice, buyerIdScope = null, ip }) {
  const locked = await tx.$queryRaw`SELECT id, "inventoryCode", "sellingPrice" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!locked.length) throw notFound('Set not found');
  const code = locked[0].inventoryCode;
  const oldPrice = String(locked[0].sellingPrice);

  const active = await tx.buyerAssignment.findFirst({
    where: { inventoryId, endedAt: null },
    include: {
      buyer: { select: { id: true, buyerCode: true, userId: true } },
      allocations: { where: { state: 'ACTIVE' }, select: { id: true } },
    },
  });

  if (buyerIdScope && (!active || active.buyerId !== buyerIdScope)) {
    throw notFound('Set not found');
  }
  if (active?.allocations.length) {
    throw conflict('Cannot change rate while a payment is awaiting verification for this set');
  }

  await tx.inventory.update({ where: { id: inventoryId }, data: { sellingPrice: newPrice } });
  if (active) {
    await tx.buyerAssignment.update({ where: { id: active.id }, data: { price: newPrice } });
  }

  await audit(actor.id, 'SET_PRICE_UPDATED', 'Inventory', inventoryId, {
    inventoryCode: code, oldPrice, newPrice, role: actor.role,
  }, ip, tx);

  if (buyerIdScope) {
    await notifyAdmins(
      `Rate updated for ${code}`,
      `${active.buyer.buyerCode} changed ${code} rate from $${oldPrice} to $${newPrice}`,
      tx,
    );
  } else if (active?.buyer?.userId) {
    await notifyUsers(
      [active.buyer.userId],
      `Rate updated for ${code}`,
      `Admin changed ${code} rate from $${oldPrice} to $${newPrice}`,
      tx,
    );
  }

  return present(await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect }));
}

/** Admin updates the rate (price) for a particular set. */
export async function updateSetPrice(actor, inventoryId, price, ip) {
  return prisma.$transaction((tx) => updateSetPriceTx(tx, { actor, inventoryId, newPrice: price, ip }));
}

/** Buyer updates the rate (price) for one of THEIR active sets. */
export async function buyerUpdateSetPrice(actor, buyerId, assignmentId, price, ip) {
  const a = await prisma.buyerAssignment.findFirst({
    where: { id: assignmentId, buyerId, endedAt: null },
    select: { inventoryId: true },
  });
  if (!a) throw notFound('Set not found');
  return prisma.$transaction((tx) =>
    updateSetPriceTx(tx, { actor, inventoryId: a.inventoryId, newPrice: price, buyerIdScope: buyerId, ip }),
  );
}

async function addSetEmailsTx(tx, { actor, inventoryId, emails, buyerIdScope = null, ip }) {
  const locked = await tx.$queryRaw`SELECT id, status, "inventoryCode", "serviceId" FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!locked.length) throw notFound('Set not found');
  const { status: setStatus, inventoryCode: code, serviceId } = locked[0];

  const active = await tx.buyerAssignment.findFirst({
    where: { inventoryId, endedAt: null },
    include: { buyer: { select: { id: true, buyerCode: true, userId: true } } },
  });
  if (buyerIdScope && (!active || active.buyerId !== buyerIdScope || setStatus !== 'ASSIGNED')) {
    throw notFound('Set not found');
  }

  const unique = uniqEmails(emails);
  await assertEmailsFree(tx, serviceId, unique.map((e) => e.email));

  await tx.setItem.createMany({
    data: unique.map((e) => ({ inventoryId, ...encItem(e) })),
  });

  const activeCount = await tx.setItem.count({ where: { inventoryId, status: 'ACTIVE' } });
  await tx.inventory.update({ where: { id: inventoryId }, data: { internalRef: `${activeCount} email(s)` } });

  await audit(actor.id, 'SET_EMAILS_ADDED', 'Inventory', inventoryId, {
    inventoryCode: code, count: unique.length, emails: unique.map((e) => e.email), role: actor.role,
  }, ip, tx);

  if (buyerIdScope) {
    await notifyAdmins(
      `Emails added to ${code}`,
      `${active.buyer.buyerCode} added ${unique.length} email(s) to ${code}`,
      tx,
    );
  } else if (active?.buyer?.userId) {
    await notifyUsers(
      [active.buyer.userId],
      `Emails added to ${code}`,
      `Admin added ${unique.length} email(s) to ${code}`,
      tx,
    );
  }

  return present(await tx.inventory.findUnique({ where: { id: inventoryId }, select: safeSelect }));
}

/** Admin adds one or more emails to an existing set. */
export async function addSetEmails(actor, inventoryId, emails, ip) {
  return prisma.$transaction((tx) => addSetEmailsTx(tx, { actor, inventoryId, emails, ip }));
}

/** Buyer adds one or more emails to one of THEIR active sets. */
export async function buyerAddSetEmails(actor, buyerId, assignmentId, emails, ip) {
  const a = await prisma.buyerAssignment.findFirst({
    where: { id: assignmentId, buyerId, endedAt: null },
    select: { inventoryId: true },
  });
  if (!a) throw notFound('Set not found');
  return prisma.$transaction((tx) =>
    addSetEmailsTx(tx, { actor, inventoryId: a.inventoryId, emails, buyerIdScope: buyerId, ip }),
  );
}

/**
 * Admin directly edits a set's payment status for a given month (YYYY-MM):
 * - PAID: verifies a submitted payment in that month, or records a manual verified payment for that month
 * - PENDING: reverts a verified payment in that month back to SUBMITTED (pending verification)
 * - UNPAID: rejects/cancels any verified or submitted payment in that month
 */
export async function setMonthPaymentStatus(actor, inventoryId, month, { status, fromDate, toDate }, ip) {
  const inv = await prisma.inventory.findFirst({ where: { id: inventoryId, deletedAt: null } });
  if (!inv) throw notFound('Set not found');

  const allocs = await prisma.paymentAllocation.findMany({
    where: { assignment: { inventoryId }, state: { in: ['ACTIVE', 'FINAL'] } },
    include: { payment: { select: { id: true, status: true, paymentDate: true } } },
  });
  const inMonth = allocs.filter((al) => al.payment?.paymentDate?.toISOString().slice(0, 7) === month);
  const verified = inMonth.find((al) => al.payment.status === 'VERIFIED');
  const submitted = inMonth.find((al) => al.payment.status === 'SUBMITTED');

  if (status === 'PAID') {
    if (verified) return getInventory(inventoryId);
    if (submitted) {
      await verifyPayment(actor, submitted.payment.id, ip);
      if (fromDate && toDate) {
        const pStart = toDateOnly(fromDate);
        const pEnd = toDateOnly(toDate);
        await prisma.$transaction(async (tx) => {
          await tx.subscriptionPeriod.updateMany({
            where: { assignmentId: submitted.assignmentId, paymentId: submitted.payment.id },
            data: { periodStart: pStart, periodEnd: pEnd },
          });
          await tx.buyerAssignment.update({
            where: { id: submitted.assignmentId },
            data: { paidThrough: pEnd, renewalDate: pEnd },
          });
        });
      }
      return getInventory(inventoryId);
    }
    // No payment for this month yet -> record a manual verified payment on the active assignment
    await prisma.$transaction(async (tx) => {
      const a = await tx.buyerAssignment.findFirst({ where: { inventoryId, endedAt: null } });
      if (!a) throw conflict('Assign this set to a buyer before marking a month paid');
      const activeCount = await tx.setItem.count({ where: { inventoryId, status: 'ACTIVE' } });
      const monthTotal = new Decimal(a.price).mul(Math.max(1, activeCount));
      const pStartStr = fromDate || `${month}-01`;
      const pEndStr = toDate || addDays(pStartStr, a.billingDays);
      const daysDiff = Math.max(1, Math.round((toDateOnly(pEndStr) - toDateOnly(pStartStr)) / 86400000));
      const verifiedAt = new Date(`${pStartStr}T06:30:00.000Z`);
      const paymentCode = await nextCode(tx, 'payment', 'PAY-', 6, () => tx.payment.count());
      const payment = await tx.payment.create({
        data: {
          paymentCode,
          buyerId: a.buyerId,
          amount: monthTotal,
          paymentDate: toDateOnly(`${month}-01`),
          method: 'MANUAL_ENTRY',
          txnRef: `Admin marked paid (${pStartStr} to ${pEndStr})`,
          status: 'VERIFIED',
          idempotencyKey: `admin-month-${inventoryId}-${month}-${Date.now()}`,
          verifiedById: actor.id,
          verifiedAt,
          allocations: { create: [{ assignmentId: a.id, amount: monthTotal, billingDays: daysDiff, state: 'FINAL' }] },
        },
      });
      const periodStart = toDateOnly(pStartStr);
      const periodEnd = toDateOnly(pEndStr);
      await tx.subscriptionPeriod.create({
        data: { assignmentId: a.id, paymentId: payment.id, periodStart, periodEnd },
      });
      const updates = {};
      if (!a.paidThrough || periodEnd > a.paidThrough) {
        updates.paidThrough = periodEnd;
        updates.renewalDate = periodEnd;
      }
      if (!a.lastPaymentDate || verifiedAt > a.lastPaymentDate) updates.lastPaymentDate = verifiedAt;
      if (Object.keys(updates).length) {
        await tx.buyerAssignment.update({ where: { id: a.id }, data: updates });
      }
      await audit(actor.id, 'MONTH_MARKED_PAID', 'Inventory', inventoryId, {
        inventoryCode: inv.inventoryCode, month, fromDate: pStartStr, toDate: pEndStr, paymentCode,
      }, ip, tx);
    });
    return getInventory(inventoryId);
  }

  if (status === 'PENDING') {
    if (verified) {
      await unverifyPayment(actor, verified.payment.id, ip);
    }
    return getInventory(inventoryId);
  }

  if (status === 'UNPAID') {
    if (verified) {
      await unverifyPayment(actor, verified.payment.id, ip);
      await rejectPayment(actor, verified.payment.id, `Marked unpaid by admin (${month})`, ip);
    } else if (submitted) {
      await rejectPayment(actor, submitted.payment.id, `Marked unpaid by admin (${month})`, ip);
    }
    return getInventory(inventoryId);
  }

  return getInventory(inventoryId);
}

/** Buyer marks an individual email inside THEIR set as HOLD, WIPED, or REMOVED. */
export async function buyerActionSetItem(actor, buyerId, assignmentId, itemId, { action, reason }, ip) {
  const a = await prisma.buyerAssignment.findFirst({
    where: { id: assignmentId, buyerId, endedAt: null },
    select: {
      inventoryId: true,
      buyer: { select: { buyerCode: true, user: { select: { name: true } } } },
    },
  });
  if (!a) throw notFound('Set not found');
  const itemBefore = await prisma.setItem.findFirst({
    where: { id: itemId, inventoryId: a.inventoryId },
    select: { email: true },
  });
  const res = await prisma.$transaction((tx) =>
    updateSetItemStatusTx(tx, { actor, inventoryId: a.inventoryId, itemId, targetStatus: action, reason, buyerIdScope: buyerId, ip }),
  );
  if (itemBefore?.email) {
    const title = `Email ${action} in ${res.inventoryCode}`;
    const tgBody = [
      `⚠️ ${title}`,
      `Buyer: ${a.buyer.user.name} (${a.buyer.buyerCode})`,
      `Set: ${res.inventoryCode} (${res.service?.name || 'set'})`,
      `Email: ${itemBefore.email}`,
      ...(reason ? [`Reason: ${reason}`] : []),
      '',
      'Replace via bot:',
      `/rep ${itemBefore.email} new@email.com`,
    ].join('\n');
    await sendTelegramToAdmins(title, tgBody);
  }
  return res;
}

/** Admin-only view of all emails moved to HOLD, WIPED, or REMOVED, split into 3 separate lists. */
export async function listReportedEmails({ q }) {
  const where = {
    status: { in: ['HOLD', 'WIPED', 'REMOVED'] },
    inventory: { deletedAt: null },
    ...(q && {
      OR: [
        { email: { contains: q, mode: 'insensitive' } },
        { inventory: { inventoryCode: { contains: q, mode: 'insensitive' } } },
        { reportedByBuyer: { buyerCode: { contains: q, mode: 'insensitive' } } },
        { reportedByBuyer: { user: { name: { contains: q, mode: 'insensitive' } } } },
      ],
    }),
  };
  const rows = await prisma.setItem.findMany({
    where,
    orderBy: [{ statusUpdatedAt: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true, email: true, status: true, statusReason: true, statusUpdatedAt: true,
      inventory: { select: { id: true, inventoryCode: true, service: { select: { name: true } } } },
      reportedByBuyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } },
    },
  });
  const shape = (r) => ({
    id: r.id,
    email: r.email,
    status: r.status,
    reason: r.statusReason,
    reportedAt: r.statusUpdatedAt,
    inventoryId: r.inventory.id,
    inventoryCode: r.inventory.inventoryCode,
    service: r.inventory.service.name,
    buyer: r.reportedByBuyer
      ? { id: r.reportedByBuyer.id, buyerCode: r.reportedByBuyer.buyerCode, name: r.reportedByBuyer.user.name }
      : null,
  });
  const hold = []; const wiped = []; const removed = [];
  for (const r of rows) {
    const s = shape(r);
    if (r.status === 'HOLD') hold.push(s);
    else if (r.status === 'WIPED') wiped.push(s);
    else if (r.status === 'REMOVED') removed.push(s);
  }
  return { hold, wiped, removed };
}
