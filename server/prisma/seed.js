// Re-runnable demo seed: wipes ALL data and recreates it. Phase 1 scope (see PROGRESS.md for what's pending).
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { encryptSecret } from '../src/lib/crypto.js';
import { addDays, todayIST, toDateOnly } from '../src/lib/dates.js';

const prisma = new PrismaClient();
const need = (k) => { if (!process.env[k]) throw new Error(`Set ${k} in .env`); return process.env[k]; };

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
  const pw = { super: need('SEED_SUPERADMIN_PASSWORD'), admin: need('SEED_ADMIN_PASSWORD'), buyer: need('SEED_BUYER_PASSWORD') };

  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);

  const hash = (p) => bcrypt.hashSync(p, 12);
  const mk = (username, name, role, p, extra = {}) => prisma.user.create({ data: { username, name, role, passwordHash: hash(p), ...extra } });
  const sa = await mk('superadmin', 'Super Admin', 'SUPER_ADMIN', pw.super);
  const a1 = await mk('admin1', 'Asha Admin', 'ADMIN', pw.admin);
  await mk('admin2', 'Rohan Admin', 'ADMIN', pw.admin);

  const svc = {};
  for (const [name, price, days] of [['Streaming Pro', '499.00', 30], ['Cloud Storage 1TB', '1299.00', 30], ['Design Suite', '2499.00', 90], ['VPN Business', '349.50', 30]]) {
    svc[name] = await prisma.service.create({ data: { name, defaultPrice: price, billingPeriodDays: days } });
  }

  const buyers = [];
  for (let i = 1; i <= 5; i++) {
    const code = `BUY${String(i).padStart(3, '0')}`;
    const u = await mk(`buyer${i}`, ['Vikram Shah', 'Neha Gupta', 'Imran Khan', 'Priya Nair', 'Karan Mehta'][i - 1], 'BUYER', pw.buyer,
      { buyerProfile: { create: { buyerCode: code, phone: `+91 90000 0000${i}` } } });
    buyers.push(await prisma.buyerProfile.findUnique({ where: { userId: u.id } }));
  }

  const services = Object.values(svc);
  const invs = [];
  for (let i = 1; i <= 16; i++) {
    const s = services[i % services.length];
    const inv = await prisma.inventory.create({ data: {
      inventoryCode: `INV-${String(i).padStart(6, '0')}`, serviceId: s.id, internalRef: `DEMO-${s.name.slice(0, 3).toUpperCase()}-${i}`,
      ...encryptSecret(`demo-user-${i}@example.invalid / FAKE-pass-${i}`),
      purchaseDate: toDateOnly(addDays(todayIST(), -40)), sellingPrice: s.defaultPrice,
    } });
    await prisma.stockMovement.create({ data: { inventoryId: inv.id, type: 'CREATED', toStatus: 'AVAILABLE', actorId: sa.id, reason: 'Seed' } });
    invs.push({ inv, s });
  }
  // assign the first 8 items across buyers with varied renewal dates
  const offsets = [10, 1, 0, 3, -1, -5, 20, 12];
  for (let i = 0; i < 8; i++) {
    const { inv, s } = invs[i];
    const as = await prisma.buyerAssignment.create({ data: {
      inventoryId: inv.id, buyerId: buyers[i % 5].id, assignedById: a1.id, price: s.defaultPrice,
      billingDays: s.billingPeriodDays, renewalDate: toDateOnly(addDays(todayIST(), offsets[i])),
    } });
    await prisma.inventory.update({ where: { id: inv.id }, data: { status: 'ASSIGNED' } });
    await prisma.stockMovement.create({ data: { inventoryId: inv.id, type: 'ASSIGNED', fromStatus: 'AVAILABLE', toStatus: 'ASSIGNED', buyerId: buyers[i % 5].id, assignmentId: as.id, actorId: a1.id, reason: 'Seed' } });
  }
  await prisma.setting.createMany({ data: [
    { key: 'graceDays', value: 3 }, { key: 'reminderSchedule', value: [-3, -1, 0, 1, 3] },
    { key: 'lowStockThreshold', value: 5 }, { key: 'paymentWindowDays', value: 7 },
  ] });

  console.log('\nSeed complete. Demo logins (passwords come from server/.env):');
  console.log('  superadmin / SEED_SUPERADMIN_PASSWORD =', pw.super);
  console.log('  admin1, admin2 / SEED_ADMIN_PASSWORD  =', pw.admin);
  console.log('  buyer1..buyer5 / SEED_BUYER_PASSWORD  =', pw.buyer, '(DEMO ONLY: mustChangePassword is off for seeded buyers)');
}
main().finally(() => prisma.$disconnect());
