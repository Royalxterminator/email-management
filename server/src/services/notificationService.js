import { prisma } from '../lib/prisma.js';

/** In-app notification to specific users. Telegram delivery queue is added in Phase 5. */
export async function notifyUsers(userIds, title, body, tx = prisma) {
  if (!userIds.length) return;
  await tx.notification.createMany({ data: userIds.map((userId) => ({ userId, title, body, status: 'SENT' })) });
}

export async function notifyAdmins(title, body, tx = prisma) {
  const admins = await tx.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, isActive: true, deletedAt: null }, select: { id: true },
  });
  await notifyUsers(admins.map((a) => a.id), title, body, tx);
}

function detectCategory(title, body) {
  const t = `${title} ${body}`.toUpperCase();
  if (t.includes('PAYMENT SUBMITTED') || t.includes('PAY-')) return 'PAYMENT';
  if (t.includes('HOLD')) return 'HOLD';
  if (t.includes('WIPED') || t.includes('WIPE')) return 'WIPE';
  if (t.includes('REMOVED') || t.includes('REMOVE')) return 'REMOVE';
  return 'OTHER';
}

/** Admin notifications enriched with buyer identity and live payment status (so pending payments can be verified inline). */
export async function listAdminNotifications(userId, { limit = 200 } = {}) {
  const rows = await prisma.notification.findMany({
    where: { userId, channel: 'IN_APP' },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true, title: true, body: true, readAt: true, createdAt: true },
  });

  const payCodes = new Set();
  const buyerCodes = new Set();
  const setCodes = new Set();
  for (const r of rows) {
    const pm = r.body.match(/PAY-\d+/);
    if (pm) payCodes.add(pm[0]);
    const bm = r.body.match(/BUY\d+/);
    if (bm) buyerCodes.add(bm[0]);
    const sm = `${r.title} ${r.body}`.match(/SET-\d+/);
    if (sm) setCodes.add(sm[0]);
  }

  const [payments, buyers, sets] = await Promise.all([
    payCodes.size
      ? prisma.payment.findMany({
          where: { paymentCode: { in: [...payCodes] } },
          select: {
            id: true, paymentCode: true, status: true, amount: true, paymentDate: true, rejectReason: true,
            allocations: { select: { assignment: { select: { inventory: { select: { id: true, inventoryCode: true } } } } } },
          },
        })
      : [],
    buyerCodes.size
      ? prisma.buyerProfile.findMany({
          where: { buyerCode: { in: [...buyerCodes] } },
          select: { id: true, buyerCode: true, user: { select: { name: true } } },
        })
      : [],
    setCodes.size
      ? prisma.inventory.findMany({
          where: { inventoryCode: { in: [...setCodes] }, deletedAt: null },
          select: {
            id: true, inventoryCode: true,
            assignments: { where: { endedAt: null }, take: 1, select: { buyer: { select: { buyerCode: true } } } },
          },
        })
      : [],
  ]);

  const payByCode = Object.fromEntries(payments.map((p) => [
    p.paymentCode,
    {
      id: p.id, paymentCode: p.paymentCode, status: p.status, amount: p.amount, paymentDate: p.paymentDate, rejectReason: p.rejectReason,
      sets: p.allocations.map((a) => ({ id: a.assignment.inventory.id, inventoryCode: a.assignment.inventory.inventoryCode })),
    },
  ]));
  const buyerByCode = Object.fromEntries(buyers.map((b) => [b.buyerCode, { id: b.id, buyerCode: b.buyerCode, name: b.user.name }]));
  const setByBuyerCode = {};
  const setByCode = {};
  for (const s of sets) {
    setByCode[s.inventoryCode] = { id: s.id, inventoryCode: s.inventoryCode };
    const bc = s.assignments[0]?.buyer?.buyerCode;
    if (bc) setByBuyerCode[`${bc}:${s.inventoryCode}`] = { id: s.id, inventoryCode: s.inventoryCode };
  }

  const items = rows.map((r) => {
    const pm = r.body.match(/PAY-\d+/)?.[0];
    const bm = r.body.match(/BUY\d+/)?.[0];
    const sm = `${r.title} ${r.body}`.match(/SET-\d+/)?.[0];
    return {
      ...r,
      category: detectCategory(r.title, r.body),
      buyer: bm ? buyerByCode[bm] ?? { id: bm, buyerCode: bm, name: bm } : null,
      payment: pm ? payByCode[pm] ?? null : null,
      set: sm ? ((bm && setByBuyerCode[`${bm}:${sm}`]) || setByCode[sm] || null) : null,
    };
  });

  const unread = rows.filter((r) => !r.readAt).length;
  return { items, total: items.length, unread };
}

export async function markAllNotificationsRead(userId) {
  await prisma.notification.updateMany({ where: { userId, channel: 'IN_APP', readAt: null }, data: { readAt: new Date() } });
  return { ok: true };
}
