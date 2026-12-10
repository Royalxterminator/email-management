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
