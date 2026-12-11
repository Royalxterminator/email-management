// Wipes ALL data and creates only the admin login + default settings.
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run in production');
  const pw = process.env.SEED_ADMIN_PASSWORD;
  if (!pw) throw new Error('Set SEED_ADMIN_PASSWORD in .env');
  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await prisma.user.create({ data: { username: 'admin', name: 'Admin', role: 'ADMIN', passwordHash: bcrypt.hashSync(pw, 12) } });
  await prisma.setting.createMany({ data: [
    { key: 'graceDays', value: 3 }, { key: 'reminderSchedule', value: [-3, -1, 0, 1, 3] },
    { key: 'lowStockThreshold', value: 5 }, { key: 'paymentWindowDays', value: 7 },
  ] });
  console.log('Database emptied. Login: admin /', pw);
}
main().finally(() => prisma.$disconnect());
