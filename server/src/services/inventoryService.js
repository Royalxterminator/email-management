import { prisma } from '../lib/prisma.js';
import { audit } from '../lib/audit.js';
import { nextCode } from '../lib/codes.js';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';
import { addDays, todayIST, toDateOnly } from '../lib/dates.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { notifyUsers } from './notificationService.js';

// Explicit allow-list: credential columns are NEVER selected by list/detail endpoints.
const safeSelect = {
  id: true, inventoryCode: true, internalRef: true, purchaseDate: true, sellingPrice: true,
  status: true, remarks: true, createdAt: true, updatedAt: true,
  service: { select: { id: true, name: true, billingPeriodDays: true } },
  assignments: {
    where: { endedAt: null }, take: 1,
    select: { id: true, assignedAt: true, renewalDate: true, lastPaymentDate: true, price: true,
      buyer: { select: { id: true, buyerCode: true, user: { select: { name: true } } } } },
  },
};

const present = ({ assignments, ...i }) => {
  const a = assignments[0];
  return { ...i, hasCredential: undefined, assignment: a && {
    id: a.id, assignedAt: a.assignedAt, renewalDate: a.renewalDate, lastPaymentDate: a.lastPaymentDate, price: a.price,
    buyerId: a.buyer.id, buyerCode: a.buyer.buyerCode, buyerName: a.buyer.user.name,
  } };
};

export async function createInventory(actor, input, ip) {
  const service = await prisma.service.findFirst({ where: { id: input.serviceId, isActive: true } });
  if (!service) throw notFound('Service not found');
  const enc = input.credential ? encryptSecret(input.credential) : {};
  return prisma.$transaction(async (tx) => {
    const inventoryCode = await nextCode(tx, 'inventory', 'INV-', 6, () => tx.inventory.count());
    const inv = await tx.inventory.create({
      data: {
        inventoryCode, serviceId: service.id, internalRef: input.internalRef, ...enc,
        purchaseDate: toDateOnly(input.purchaseDate), sellingPrice: input.sellingPrice ?? service.defaultPrice,
        remarks: input.remarks, createdById: actor.id,
      },
      select: safeSelect,
    });
    await tx.stockMovement.create({ data: { inventoryId: inv.id, type: 'CREATED', toStatus: 'AVAILABLE', actorId: actor.id, reason: 'Inventory added' } });
    await audit(actor.id, 'INVENTORY_CREATED', 'Inventory', inv.id, { inventoryCode }, ip, tx);
    return present(inv);
  });
}

export async function listInventory({ q, status, serviceId, skip, take }) {
  const where = {
    deletedAt: null,
    ...(status && { status }),
    ...(serviceId && { serviceId }),
    ...(q && { OR: [
      { inventoryCode: { contains: q, mode: 'insensitive' } },
      { internalRef: { contains: q, mode: 'insensitive' } },
      { assignments: { some: { endedAt: null, buyer: { buyerCode: { contains: q, mode: 'insensitive' } } } } },
    ] }),
  };
  const [rows, total] = await Promise.all([
    prisma.inventory.findMany({ where, skip, take, orderBy: { inventoryCode: 'desc' }, select: safeSelect }),
    prisma.inventory.count({ where }),
  ]);
  return { total, items: rows.map(present) };
}

export async function getInventory(id) {
  const inv = await prisma.inventory.findFirst({ where: { id, deletedAt: null }, select: {
    ...safeSelect,
    movements: { orderBy: { createdAt: 'desc' }, take: 50 },
  } });
  if (!inv) throw notFound('Inventory not found');
  const { movements, ...rest } = inv;
  return { ...present(rest), movements };
}

/** Assign an AVAILABLE item to a buyer. Row-locks the item so two admins cannot both assign it. */
export async function assignInventory(actor, inventoryId, { buyerId, price, renewalDate }, ip) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id, status FROM "Inventory" WHERE id = ${inventoryId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw notFound('Inventory not found');
    if (locked[0].status !== 'AVAILABLE') throw conflict(`Item is not available (status: ${locked[0].status})`);
    const buyer = await tx.buyerProfile.findFirst({ where: { id: buyerId, deletedAt: null }, include: { user: true } });
    if (!buyer || !buyer.user.isActive) throw notFound('Buyer not found or disabled');
    const inv = await tx.inventory.findUnique({ where: { id: inventoryId }, include: { service: true } });

    const days = inv.service.billingPeriodDays;
    const assignment = await tx.buyerAssignment.create({
      data: {
        inventoryId, buyerId, assignedById: actor.id,
        price: price ?? inv.sellingPrice, billingDays: days,
        renewalDate: toDateOnly(renewalDate ?? addDays(todayIST(), days)),
      },
    });
    await tx.inventory.update({ where: { id: inventoryId }, data: { status: 'ASSIGNED' } });
    await tx.stockMovement.create({ data: {
      inventoryId, type: 'ASSIGNED', fromStatus: 'AVAILABLE', toStatus: 'ASSIGNED',
      buyerId, assignmentId: assignment.id, actorId: actor.id, reason: 'Assigned to buyer',
    } });
    await audit(actor.id, 'INVENTORY_ASSIGNED', 'Inventory', inventoryId, { buyerCode: buyer.buyerCode, assignmentId: assignment.id }, ip, tx);
    await notifyUsers([buyer.userId], 'New set assigned', `${inv.inventoryCode} (${inv.service.name}) was assigned to you`, tx);
    return assignment;
  });
}

/** Explicit, audited credential reveal. Admins: any item. Buyers: only items actively assigned to them. */
export async function revealCredential(actor, { inventoryId, assignmentId }, ip) {
  let inv;
  if (actor.role === 'BUYER') {
    const a = await prisma.buyerAssignment.findFirst({
      where: { id: assignmentId, buyerId: actor.buyerProfile.id, endedAt: null, inventory: { status: 'ASSIGNED', deletedAt: null } },
      include: { inventory: true },
    });
    if (!a) throw notFound('Set not found'); // same response whether it doesn't exist or belongs to someone else
    inv = a.inventory;
  } else {
    inv = await prisma.inventory.findFirst({ where: { id: inventoryId, deletedAt: null } });
    if (!inv) throw notFound('Inventory not found');
  }
  const credential = decryptSecret(inv);
  if (credential === null) throw new AppError(404, 'NO_CREDENTIAL', 'No credential stored for this item');
  await audit(actor.id, 'CREDENTIAL_VIEWED', 'Inventory', inv.id, { inventoryCode: inv.inventoryCode, role: actor.role }, ip);
  return { inventoryCode: inv.inventoryCode, credential };
}

export async function listServices() {
  return prisma.service.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
}
export async function createService(actor, data, ip) {
  const s = await prisma.service.create({ data });
  await audit(actor.id, 'SERVICE_CREATED', 'Service', s.id, { name: s.name }, ip);
  return s;
}
