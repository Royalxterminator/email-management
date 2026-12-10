import { prisma, Decimal } from '../lib/prisma.js';
import { getSetting } from '../lib/settings.js';
import { addDays, todayIST, toDateOnly } from '../lib/dates.js';

export async function adminStats() {
  const today = todayIST();
  const grace = await getSetting('graceDays');
  const overdueBefore = toDateOnly(addDays(today, -grace)); // renewalDate < this => past grace

  const [byStatus, buyers, verified, submitted, overdue, upcoming, todaySales, monthly, recentPayments, recentActivity] = await Promise.all([
    prisma.inventory.groupBy({ by: ['status'], where: { deletedAt: null }, _count: true }),
    prisma.buyerProfile.count({ where: { deletedAt: null } }),
    prisma.payment.aggregate({ where: { status: 'VERIFIED' }, _sum: { amount: true }, _count: true }),
    prisma.payment.aggregate({ where: { status: 'SUBMITTED' }, _sum: { amount: true }, _count: true }),
    prisma.buyerAssignment.findMany({
      where: { endedAt: null, renewalDate: { lt: overdueBefore }, inventory: { status: 'ASSIGNED' } }, select: { price: true },
    }),
    prisma.buyerAssignment.count({
      where: { endedAt: null, inventory: { status: 'ASSIGNED' }, renewalDate: { gte: toDateOnly(today), lte: toDateOnly(addDays(today, 7)) } },
    }),
    prisma.$queryRaw`SELECT COALESCE(SUM("amount"),0) AS total FROM "Payment"
      WHERE "status"='VERIFIED' AND ("verifiedAt" AT TIME ZONE 'Asia/Kolkata')::date = ${today}::date`,
    prisma.$queryRaw`SELECT to_char("verifiedAt" AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AS month, SUM("amount") AS revenue
      FROM "Payment" WHERE "status"='VERIFIED' AND "verifiedAt" > now() - interval '12 months'
      GROUP BY 1 ORDER BY 1`,
    prisma.payment.findMany({ take: 8, orderBy: { createdAt: 'desc' },
      select: { id: true, paymentCode: true, amount: true, status: true, createdAt: true, buyer: { select: { buyerCode: true } } } }),
    prisma.auditLog.findMany({ take: 8, orderBy: { createdAt: 'desc' },
      select: { id: true, action: true, entityType: true, createdAt: true, actor: { select: { username: true } } } }),
  ]);

  const c = Object.fromEntries(byStatus.map((s) => [s.status, s._count]));
  const total = byStatus.reduce((s, x) => s + x._count, 0);
  const zero = new Decimal(0);
  return {
    inventory: { total, available: c.AVAILABLE ?? 0, assigned: c.ASSIGNED ?? 0, hold: c.HOLD ?? 0, wiped: c.WIPED ?? 0, issue: c.ISSUE ?? 0 },
    totalBuyers: buyers,
    revenue: verified._sum.amount ?? zero,
    confirmedPayments: verified._count,
    pendingPayments: { count: submitted._count, amount: submitted._sum.amount ?? zero },
    overdue: { count: overdue.length, amount: overdue.reduce((s, a) => s.plus(a.price), zero) },
    upcomingRenewals: upcoming,
    todaySales: todaySales[0]?.total ?? zero,
    monthlyRevenue: monthly.map((m) => ({ month: m.month, revenue: m.revenue })),
    recentPayments,
    recentActivity,
  };
}
