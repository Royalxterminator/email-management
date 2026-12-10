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
