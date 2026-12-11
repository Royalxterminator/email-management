import { prisma } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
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
      include: { user: true, _count: { select: { assignments: { where: { endedAt: null } } } } },
    }),
    prisma.buyerProfile.count({ where }),
  ]);
  return { total, items: rows.map((b) => ({ ...shape({ ...b.user, buyerProfile: b }), activeSets: b._count.assignments })) };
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
