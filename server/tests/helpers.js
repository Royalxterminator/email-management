import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { encryptSecret } from '../src/lib/crypto.js';

export const app = createApp();
export const api = () => request(app);
export const PW = 'Test-Pass-12345';

export async function resetDb() {
  const t = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${t.map((x) => `"${x.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

export async function mkUser(username, role, extra = {}) {
  return prisma.user.create({ data: { username, name: username, role, passwordHash: bcrypt.hashSync(PW, 4), ...extra } });
}
export async function mkBuyer(n) {
  const code = `BUY${String(n).padStart(3, '0')}`;
  const u = await mkUser(`buyer${n}`, 'BUYER', { buyerProfile: { create: { buyerCode: code } } });
  return prisma.buyerProfile.findUnique({ where: { userId: u.id }, include: { user: true } });
}
export async function loginAs(username) {
  const r = await api().post('/api/v1/auth/login').send({ username, password: PW });
  if (r.status !== 200) throw new Error(`login failed for ${username}: ${r.status}`);
  return { token: r.body.accessToken, auth: { Authorization: `Bearer ${r.body.accessToken}` } };
}
export async function mkService(price = '500.00', days = 30, name = 'Svc') {
  return prisma.service.create({ data: { name: `${name}-${Math.random().toString(36).slice(2, 7)}`, defaultPrice: price, billingPeriodDays: days } });
}
let seq = 0;
export async function mkInventory(service, admin) {
  seq++;
  return prisma.inventory.create({ data: {
    inventoryCode: `SET-T${String(seq).padStart(5, '0')}`, serviceId: service.id, internalRef: `ref-${seq}`,
    items: { create: [{ email: `set${seq}-a@x.com`, ...encryptSecret('secret-login / secret-pass') }, { email: `set${seq}-b@x.com`, ...encryptSecret('secret-two') }] },
    purchaseDate: new Date('2026-01-01'), sellingPrice: service.defaultPrice,
  } });
}
export const key = () => `idem-${Math.random().toString(36).slice(2, 12)}`;
