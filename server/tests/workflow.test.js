import { describe, it, expect, beforeAll } from 'vitest';
import { api, resetDb, mkUser, mkBuyer, loginAs, mkService, mkInventory, key } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';

let admin, b1, b2, buyer1, buyer2, svc, inv1, inv2, inv3;
const P = '/api/v1';

async function assign(inv, buyer, extra = {}) {
  return api().post(`${P}/inventory/${inv.id}/assign`).set(admin.auth).send({ buyerId: buyer.id, ...extra });
}
const submit = (buyerAuth, ids, k = key()) =>
  api().post(`${P}/me/payments`).set(buyerAuth.auth).send({ assignmentIds: ids, method: 'UPI', txnRef: 'UTR123456', idempotencyKey: k });

beforeAll(async () => {
  await resetDb();
  await mkUser('admin1', 'ADMIN');
  buyer1 = await mkBuyer(1); buyer2 = await mkBuyer(2);
  svc = await mkService('500.00', 30);
  inv1 = await mkInventory(svc); inv2 = await mkInventory(svc); inv3 = await mkInventory(svc);
  admin = await loginAs('admin1'); b1 = await loginAs('buyer1'); b2 = await loginAs('buyer2');
});

describe('auth & RBAC', () => {
  it('rejects unauthenticated and wrong-role access', async () => {
    expect((await api().get(`${P}/inventory`)).status).toBe(401);
    expect((await api().get(`${P}/inventory`).set(b1.auth)).status).toBe(403);
    expect((await api().get(`${P}/me/sets`).set(admin.auth)).status).toBe(403);
  });
  it('locks the account after repeated failures', async () => {
    await mkUser('victim', 'ADMIN');
    for (let i = 0; i < 5; i++) await api().post(`${P}/auth/login`).send({ username: 'victim', password: 'wrong' });
    const r = await api().post(`${P}/auth/login`).send({ username: 'victim', password: 'Test-Pass-12345' });
    expect(r.status).toBe(423);
  });
  it('forces password change for temporary passwords', async () => {
    await mkUser('temp1', 'ADMIN', { mustChangePassword: true });
    const t = await loginAs('temp1');
    const r = await api().get(`${P}/dashboard/stats`).set(t.auth);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
  it('logout invalidates the token', async () => {
    await mkUser('lo', 'ADMIN'); const t = await loginAs('lo');
    await api().post(`${P}/auth/logout`).set(t.auth);
    expect((await api().get(`${P}/auth/me`).set(t.auth)).status).toBe(401);
  });
});

describe('inventory & credentials', () => {
  it('never returns credentials in list/detail, reveals via audited endpoint', async () => {
    const list = await api().get(`${P}/inventory`).set(admin.auth);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(/secret-|credentialEnc|credentialIv|credentialTag/);
    const detail = await api().get(`${P}/inventory/${inv1.id}`).set(admin.auth);
    expect(JSON.stringify(detail.body)).not.toMatch(/secret-|credentialEnc/);
    const rev = await api().post(`${P}/inventory/${inv1.id}/credential`).set(admin.auth);
    expect(rev.body.credential).toBe('secret-login / secret-pass');
    expect(await prisma.auditLog.count({ where: { action: 'CREDENTIAL_VIEWED', entityId: inv1.id } })).toBe(1);
  });
  it('creates inventory through the API with encryption at rest', async () => {
    const r = await api().post(`${P}/inventory`).set(admin.auth).send({ serviceId: svc.id, internalRef: 'x1', credential: 'plain-secret-xyz', purchaseDate: '2026-02-01' });
    expect(r.status).toBe(201);
    const row = await prisma.inventory.findUnique({ where: { id: r.body.id } });
    expect(row.credentialEnc).not.toContain('plain-secret-xyz');
    expect(row.credentialTag).toBeTruthy();
  });
  it('two admins cannot assign the same item', async () => {
    const [x, y] = await Promise.all([assign(inv3, buyer1), assign(inv3, buyer2)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    expect(await prisma.buyerAssignment.count({ where: { inventoryId: inv3.id, endedAt: null } })).toBe(1);
  });
});

describe('vertical slice + payments', () => {
  let a1, a2;
  it('assign → buyer sees set', async () => {
    a1 = (await assign(inv1, buyer1)).body; a2 = (await assign(inv2, buyer1)).body;
    expect(a1.id).toBeTruthy();
    const sets = await api().get(`${P}/me/sets`).set(b1.auth);
    expect(sets.body.items.length).toBeGreaterThanOrEqual(2);
    expect(sets.body.items.find((s) => s.assignmentId === a1.id).payable).toBe(true);
  });
  it('bulk submission creates SUBMITTED payment with reconciled allocations; idempotent on retry', async () => {
    const k = key();
    const r = await submit(b1, [a1.id, a2.id], k);
    expect(r.status).toBe(201);
    expect(r.body.payment.status).toBe('SUBMITTED');
    expect(r.body.payment.amount).toBe('1000');
    const again = await submit(b1, [a1.id, a2.id], k);
    expect(again.status).toBe(200); expect(again.body.replayed).toBe(true);
    expect(await prisma.payment.count({ where: { buyerId: buyer1.id } })).toBe(1);
    const sum = await prisma.paymentAllocation.aggregate({ where: { paymentId: r.body.payment.id }, _sum: { amount: true } });
    expect(sum._sum.amount.toString()).toBe('1000');
  });
  it('a locked set cannot be included in another active payment', async () => {
    const r = await submit(b1, [a1.id]);
    expect(r.status).toBe(409);
  });
  it('database rejects allocations that do not sum to the payment', async () => {
    const p = (await api().get(`${P}/payments?status=SUBMITTED`).set(admin.auth)).body.items[0];
    await expect(prisma.paymentAllocation.updateMany({ where: { paymentId: p.id, assignmentId: a1.id }, data: { amount: '1.00' } })).rejects.toThrow();
  });
  it('rejection releases allocations; sets are payable again', async () => {
    const p = (await api().get(`${P}/payments?status=SUBMITTED`).set(admin.auth)).body.items[0];
    expect((await api().post(`${P}/payments/${p.id}/reject`).set(admin.auth).send({ reason: 'Amount not received' })).status).toBe(200);
    expect(await prisma.paymentAllocation.count({ where: { paymentId: p.id, state: 'RELEASED' } })).toBe(2);
    const sets = await api().get(`${P}/me/sets`).set(b1.auth);
    expect(sets.body.items.find((s) => s.assignmentId === a1.id).payable).toBe(true);
  });
  it('verification advances renewal correctly, is idempotent and concurrency-safe', async () => {
    const before = await prisma.buyerAssignment.findUnique({ where: { id: a1.id } });
    const sub = await submit(b1, [a1.id, a2.id]);
    const id = sub.body.payment.id;
    const results = await Promise.all([1, 2, 3].map(() => api().post(`${P}/payments/${id}/verify`).set(admin.auth)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => !r.body.alreadyVerified).length).toBe(1);
    expect(await prisma.subscriptionPeriod.count({ where: { paymentId: id } })).toBe(2);
    const after = await prisma.buyerAssignment.findUnique({ where: { id: a1.id } });
    expect(after.paidThrough).toEqual(before.renewalDate);
    expect(after.renewalDate).toEqual(before.renewalDate); // first payment doesn't shift the cycle
    expect(after.lastPaymentDate).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { action: 'PAYMENT_VERIFIED', entityId: id } })).toBe(1);
    // verified payment cannot be rejected
    expect((await api().post(`${P}/payments/${id}/reject`).set(admin.auth).send({ reason: 'oops oops' })).status).toBe(409);
    // paid + far from renewal => not payable again
    const sets = await api().get(`${P}/me/sets`).set(b1.auth);
    expect(sets.body.items.find((s) => s.assignmentId === a1.id).payable).toBe(false);
    expect((await submit(b1, [a1.id])).status).toBe(409);
  });
  it('dashboard reflects real data', async () => {
    const r = await api().get(`${P}/dashboard/stats`).set(admin.auth);
    expect(r.body.revenue).toBe('1000');
    expect(r.body.confirmedPayments).toBe(1);
    expect(r.body.inventory.assigned).toBe(3);
    expect(r.body.totalBuyers).toBe(2);
  });
});

describe('buyer data isolation', () => {
  it("buyer 2 cannot read or act on buyer 1's records by changing ids", async () => {
    const aid = (await prisma.buyerAssignment.findFirst({ where: { buyerId: buyer1.id } })).id;
    const pay = await prisma.payment.findFirst({ where: { buyerId: buyer1.id } });
    expect((await api().get(`${P}/me/payments/${pay.id}`).set(b2.auth)).status).toBe(404);
    expect((await api().post(`${P}/me/sets/${aid}/credential`).set(b2.auth)).status).toBe(404);
    expect((await submit(b2, [aid])).status).toBe(404);
    const list = await api().get(`${P}/me/payments`).set(b2.auth);
    expect(list.body.items.length).toBe(0);
    const sets = await api().get(`${P}/me/sets`).set(b2.auth);
    expect(sets.body.items.every((s) => s.assignmentId !== aid)).toBe(true);
    expect((await api().get(`${P}/buyers`).set(b2.auth)).status).toBe(403);
    expect((await api().post(`${P}/payments/${pay.id}/verify`).set(b2.auth)).status).toBe(403);
  });
  it('owner can reveal their own credential (audited)', async () => {
    const aid = (await prisma.buyerAssignment.findFirst({ where: { buyerId: buyer1.id } })).id;
    const r = await api().post(`${P}/me/sets/${aid}/credential`).set(b1.auth);
    expect(r.status).toBe(200); expect(r.body.credential).toContain('secret-login');
  });
});
