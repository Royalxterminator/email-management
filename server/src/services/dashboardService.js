import { prisma, Decimal } from '../lib/prisma.js';
import { getSetting } from '../lib/settings.js';
import { addDays, todayIST, toDateOnly } from '../lib/dates.js';

export async function adminStats() {
  const today = todayIST();
  const currentMonth = today.slice(0, 7);
  const grace = await getSetting('graceDays');
  const overdueBefore = toDateOnly(addDays(today, -grace)); // renewalDate < this => past grace

  const [byStatus, buyers, verified, submitted, overdue, upcoming, todaySales, monthSales, monthly, recentPayments, recentActivity] = await Promise.all([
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
    prisma.$queryRaw`SELECT COALESCE(SUM("amount"),0) AS total, COUNT(*)::int AS cnt FROM "Payment"
      WHERE "status"='VERIFIED' AND to_char("paymentDate",'YYYY-MM') = ${currentMonth}`,
    prisma.$queryRaw`SELECT to_char("paymentDate",'YYYY-MM') AS month, SUM("amount") AS revenue
      FROM "Payment" WHERE "status"='VERIFIED' AND "paymentDate" > (now() - interval '12 months')::date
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
    currentMonth,
    monthRevenue: monthSales[0]?.total ?? zero,
    monthConfirmedPayments: monthSales[0]?.cnt ?? 0,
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

/** Per-buyer revenue breakdown for a given YYYY-MM month (defaults to current IST month). */
export async function monthlyRevenueByBuyer(month) {
  const target = month && /^\d{4}-\d{2}$/.test(month) ? month : todayIST().slice(0, 7);
  const rows = await prisma.$queryRaw`
    SELECT b.id AS "buyerId", b."buyerCode", u.name AS "buyerName",
           COUNT(p.id)::int AS "paymentCount", COALESCE(SUM(p.amount), 0) AS "totalPaid"
    FROM "Payment" p
    JOIN "BuyerProfile" b ON b.id = p."buyerId"
    JOIN "User" u ON u.id = b."userId"
    WHERE p.status = 'VERIFIED' AND to_char(p."paymentDate", 'YYYY-MM') = ${target}
    GROUP BY b.id, b."buyerCode", u.name
    ORDER BY "totalPaid" DESC, b."buyerCode" ASC`;

  const total = rows.reduce((s, r) => s.plus(new Decimal(r.totalPaid)), new Decimal(0));
  return { month: target, total, buyers: rows };
}
