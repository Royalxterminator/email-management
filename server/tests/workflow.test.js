import { describe, it, expect, beforeAll } from 'vitest';
import { api, resetDb, mkUser, mkBuyer, loginAs, mkService, mkInventory, key } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { handleTelegramMessage, handleTelegramCallback, setTelegramTransport, clearTelegramSessions, BTN_ISSUES, REP_FORMAT_HELP } from '../src/services/telegramService.js';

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
    expect(list.body.items[0].emails.length).toBeGreaterThan(0);
    const detail = await api().get(`${P}/inventory/${inv1.id}`).set(admin.auth);
    expect(JSON.stringify(detail.body)).not.toMatch(/secret-|credentialEnc/);
    const rev = await api().post(`${P}/inventory/${inv1.id}/credential`).set(admin.auth);
    expect(rev.body.items.map((i) => i.credential)).toEqual(['secret-login / secret-pass', 'secret-two']);
    expect(await prisma.auditLog.count({ where: { action: 'CREDENTIAL_VIEWED', entityId: inv1.id } })).toBe(1);
  });
  it('creates inventory through the API with encryption at rest', async () => {
    const r = await api().post(`${P}/inventory`).set(admin.auth).send({ serviceId: svc.id, emails: [{ email: 'n1@x.com', credential: 'plain-secret-xyz' }, { email: 'n2@x.com' }], purchaseDate: '2026-02-01' });
    expect(r.status).toBe(201);
    expect(r.body.inventoryCode).toMatch(/^SET-\d{2,}$/); expect(r.body.emailCount).toBe(2);
    const row = await prisma.setItem.findFirst({ where: { inventoryId: r.body.id, email: 'n1@x.com' } });
    expect(row.credentialEnc).not.toContain('plain-secret-xyz');
    expect(row.credentialTag).toBeTruthy();
    const dup = await api().post(`${P}/inventory`).set(admin.auth).send({ serviceId: svc.id, emails: [{ email: 'N1@x.com' }], purchaseDate: '2026-02-01' });
    expect(dup.status).toBe(409);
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
    expect(r.body.payment.amount).toBe('2000'); // 2 sets × 2 emails × $500
    const again = await submit(b1, [a1.id, a2.id], k);
    expect(again.status).toBe(200); expect(again.body.replayed).toBe(true);
    expect(await prisma.payment.count({ where: { buyerId: buyer1.id } })).toBe(1);
    const sum = await prisma.paymentAllocation.aggregate({ where: { paymentId: r.body.payment.id }, _sum: { amount: true } });
    expect(sum._sum.amount.toString()).toBe('2000');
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
    expect(r.body.revenue).toBe('2000');
    expect(r.body.confirmedPayments).toBe(1);
    expect(r.body.inventory.assigned).toBe(3);
    expect(r.body.totalBuyers).toBe(2);
  });
});

describe('manual bulk entry of existing sales', () => {
  it('adds numbered sets to a buyer, optionally as already paid', async () => {
    const r = await api().post(`${P}/inventory/bulk-assign`).set(admin.auth).send({
      buyerId: buyer2.id, serviceId: svc.id, assignedDate: '2026-11-10', alreadyPaid: true,
      sets: [{ emails: [{ email: 'a@x.com', credential: 'pw1' }, { email: 'b@x.com' }, { email: 'A@x.com' }] }, { emails: [{ email: 'c@x.com' }] }],
    });
    expect(r.status).toBe(201); expect(r.body.count).toBe(2); expect(r.body.emails).toBe(3); expect(r.body.renewalDate).toBe('2026-12-10');
    expect(r.body.setCodes[1]).not.toBe(r.body.setCodes[0]);
    const sets = await api().get(`${P}/me/sets`).set(b2.auth);
    const mine = sets.body.items.filter((s) => r.body.setCodes.includes(s.inventoryCode));
    expect(mine.length).toBe(2);
    expect(mine.find((s) => s.inventoryCode === r.body.setCodes[0]).emails).toEqual(['a@x.com', 'b@x.com']);
    const pay = await prisma.payment.findFirst({ where: { method: 'MANUAL_ENTRY' } });
    expect(pay.status).toBe('VERIFIED'); expect(pay.amount.toString()).toBe('1500'); // 3 emails × $500
    const dup = await api().post(`${P}/inventory/bulk-assign`).set(admin.auth).send({ buyerId: buyer2.id, serviceId: svc.id, sets: [{ emails: [{ email: 'a@x.com' }] }] });
    expect(dup.status).toBe(409);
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
    expect(list.body.items.every((p) => p.buyer.buyerCode === 'BUY002')).toBe(true);
    const sets = await api().get(`${P}/me/sets`).set(b2.auth);
    expect(sets.body.items.every((s) => s.assignmentId !== aid)).toBe(true);
    expect((await api().get(`${P}/buyers`).set(b2.auth)).status).toBe(403);
    expect((await api().post(`${P}/payments/${pay.id}/verify`).set(b2.auth)).status).toBe(403);
  });
  it('owner can reveal their own credential (audited)', async () => {
    const aid = (await prisma.buyerAssignment.findFirst({ where: { buyerId: buyer1.id } })).id;
    const r = await api().post(`${P}/me/sets/${aid}/credential`).set(b1.auth);
    expect(r.status).toBe(200); expect(r.body.items[0].credential).toContain('secret-login');
  });
});

describe('automatic stock movement, hold/wipe/issue & email removal', () => {
  it('buyer moves set to HOLD and WIPED atomically; buyer 2 cannot move buyer 1 set', async () => {
    const s1 = await mkInventory(svc);
    const s2 = await mkInventory(svc);
    const a1 = (await assign(s1, buyer1)).body;
    const a2 = (await assign(s2, buyer1)).body;

    // buyer 2 cannot move buyer 1's set
    expect((await api().post(`${P}/me/sets/${a1.id}/move`).set(b2.auth).send({ action: 'HOLD', reason: 'nope' })).status).toBe(404);

    // buyer 1 moves s1 to HOLD
    const hold = await api().post(`${P}/me/sets/${a1.id}/move`).set(b1.auth).send({ action: 'HOLD', reason: 'Paused for now' });
    expect(hold.status).toBe(200);
    expect(hold.body.set.status).toBe('HOLD');
    expect(hold.body.set.assignment).toBeUndefined();
    const b1Sets = await api().get(`${P}/me/sets`).set(b1.auth);
    expect(b1Sets.body.items.some((x) => x.assignmentId === a1.id)).toBe(false);

    // admin restores HOLD -> AVAILABLE
    const rest = await api().post(`${P}/inventory/${s1.id}/status`).set(admin.auth).send({ status: 'AVAILABLE', reason: 'Back in stock' });
    expect(rest.status).toBe(200);
    expect(rest.body.set.status).toBe('AVAILABLE');

    // buyer 1 wipes s2 -> credentials wiped to null, cannot restore to AVAILABLE
    const wipe = await api().post(`${P}/me/sets/${a2.id}/move`).set(b1.auth).send({ action: 'WIPED', reason: 'Done using' });
    expect(wipe.status).toBe(200);
    expect(wipe.body.set.status).toBe('WIPED');
    const wipedItems = await prisma.setItem.findMany({ where: { inventoryId: s2.id } });
    expect(wipedItems.every((x) => x.credentialEnc === null && x.credentialIv === null && x.credentialTag === null)).toBe(true);
    expect((await api().post(`${P}/inventory/${s2.id}/status`).set(admin.auth).send({ status: 'AVAILABLE' })).status).toBe(409);
  });

  it('admin can remove an individual email from a set (not the last) and soft-delete a set', async () => {
    const s = await mkInventory(svc); // has 2 emails
    const detail = (await api().get(`${P}/inventory/${s.id}`).set(admin.auth)).body;
    expect(detail.items.length).toBe(2);

    const rm1 = await api().delete(`${P}/inventory/${s.id}/items/${detail.items[0].id}`).set(admin.auth);
    expect(rm1.status).toBe(200);
    expect(rm1.body.emailCount).toBe(1);

    // cannot remove last email
    const rm2 = await api().delete(`${P}/inventory/${s.id}/items/${detail.items[1].id}`).set(admin.auth);
    expect(rm2.status).toBe(409);

    // soft-delete set
    const del = await api().delete(`${P}/inventory/${s.id}`).set(admin.auth).send({ reason: 'Cleanup' });
    expect(del.status).toBe(200);
    expect((await api().get(`${P}/inventory/${s.id}`).set(admin.auth)).status).toBe(404);
  });

  it('per-email Hold, Wipe, Remove hide email from buyer, appear in admin 3-column report, and restore back to set', async () => {
    const s = await mkInventory(svc); // has 2 emails
    const a = (await assign(s, buyer1)).body;
    const b1Sets = (await api().get(`${P}/me/sets`).set(b1.auth)).body.items;
    const mine = b1Sets.find((x) => x.assignmentId === a.id);
    expect(mine.items.length).toBe(2);
    const [e1, e2] = mine.items;

    // buyer 2 cannot act on buyer 1's email; buyer cannot read admin reported-emails
    expect((await api().post(`${P}/me/sets/${a.id}/items/${e1.id}/action`).set(b2.auth).send({ action: 'HOLD' })).status).toBe(404);
    expect((await api().get(`${P}/inventory/reported-emails`).set(b1.auth)).status).toBe(403);

    // buyer 1 puts e1 on HOLD -> immediately disappears from buyer's set and appears in admin HOLD column
    const h = await api().post(`${P}/me/sets/${a.id}/items/${e1.id}/action`).set(b1.auth).send({ action: 'HOLD', reason: 'Temp pause' });
    expect(h.status).toBe(200);
    const afterHold = (await api().get(`${P}/me/sets`).set(b1.auth)).body.items.find((x) => x.assignmentId === a.id);
    expect(afterHold.items.some((x) => x.id === e1.id)).toBe(false);

    // buyer 1 removes e2 -> disappears from buyer's set and appears in admin REMOVED column
    const rem = await api().post(`${P}/me/sets/${a.id}/items/${e2.id}/action`).set(b1.auth).send({ action: 'REMOVED' });
    expect(rem.status).toBe(200);

    const rep = (await api().get(`${P}/inventory/reported-emails`).set(admin.auth)).body;
    const heldEntry = rep.hold.find((x) => x.id === e1.id);
    expect(heldEntry).toBeTruthy();
    expect(heldEntry.buyer.buyerCode).toBe('BUY001');
    expect(heldEntry.reportedAt).toBeTruthy();
    expect(rep.removed.some((x) => x.id === e2.id)).toBe(true);

    // admin wipes e1 -> credentials nulled, moves to WIPED column, AND can still be restored back to set
    const w = await api().post(`${P}/inventory/${s.id}/items/${e1.id}/status`).set(admin.auth).send({ status: 'WIPED' });
    expect(w.status).toBe(200);
    const e1Row = await prisma.setItem.findUnique({ where: { id: e1.id } });
    expect(e1Row.credentialEnc).toBeNull();
    const rep2 = (await api().get(`${P}/inventory/reported-emails`).set(admin.auth)).body;
    expect(rep2.wiped.some((x) => x.id === e1.id)).toBe(true);

    // admin restores e1 and e2 -> both return to buyer's set and leave reported columns
    expect((await api().post(`${P}/inventory/${s.id}/items/${e1.id}/status`).set(admin.auth).send({ status: 'ACTIVE' })).status).toBe(200);
    expect((await api().post(`${P}/inventory/${s.id}/items/${e2.id}/status`).set(admin.auth).send({ status: 'ACTIVE' })).status).toBe(200);
    const restored = (await api().get(`${P}/me/sets`).set(b1.auth)).body.items.find((x) => x.assignmentId === a.id);
    expect(restored.items.length).toBe(2);

    // hold e1, then admin replaces it with a brand-new email -> returns to buyer's active set & leaves HOLD
    await api().post(`${P}/me/sets/${a.id}/items/${e1.id}/action`).set(b1.auth).send({ action: 'HOLD' });
    const repDup = await api().post(`${P}/inventory/${s.id}/items/${e1.id}/replace`).set(admin.auth).send({ email: e2.email });
    expect(repDup.status).toBe(409);

    const replaced = await api().post(`${P}/inventory/${s.id}/items/${e1.id}/replace`).set(admin.auth).send({ email: 'replacement@x.com', credential: 'new-pw' });
    expect(replaced.status).toBe(200);
    expect(replaced.body.emails).toContain('replacement@x.com');
    const afterRep = (await api().get(`${P}/me/sets`).set(b1.auth)).body.items.find((x) => x.assignmentId === a.id);
    expect(afterRep.emails).toContain('replacement@x.com');
    const repAfter = (await api().get(`${P}/inventory/reported-emails`).set(admin.auth)).body;
    expect(repAfter.hold.some((x) => x.id === e1.id)).toBe(false);

    // admin & owning buyer can update set rate; buyer 2 cannot update buyer 1's set rate
    expect((await api().patch(`${P}/me/sets/${a.id}/price`).set(b2.auth).send({ price: '12' })).status).toBe(404);
    const bUpd = await api().patch(`${P}/me/sets/${a.id}/price`).set(b1.auth).send({ price: '9.50' });
    expect(bUpd.status).toBe(200);
    expect(bUpd.body.sellingPrice).toBe('9.5');
    const aUpd = await api().patch(`${P}/inventory/${s.id}/price`).set(admin.auth).send({ price: '7' });
    expect(aUpd.status).toBe(200);
    expect(aUpd.body.assignment.price).toBe('7');

    // admin & owning buyer can add valid emails to a set; buyer 2 cannot; invalid/duplicate rejected
    expect((await api().post(`${P}/me/sets/${a.id}/items`).set(b2.auth).send({ emails: [{ email: 'extra@x.com' }] })).status).toBe(404);
    expect((await api().post(`${P}/me/sets/${a.id}/items`).set(b1.auth).send({ emails: [{ email: 'not-an-email' }] })).status).toBe(400);
    const bAdd = await api().post(`${P}/me/sets/${a.id}/items`).set(b1.auth).send({ emails: [{ email: 'buyer-added@x.com' }] });
    expect(bAdd.status).toBe(201);
    expect(bAdd.body.emails).toContain('buyer-added@x.com');
    const aAdd = await api().post(`${P}/inventory/${s.id}/items`).set(admin.auth).send({ emails: [{ email: 'admin-added@x.com', credential: 'pw' }] });
    expect(aAdd.status).toBe(201);
    expect(aAdd.body.emails).toContain('admin-added@x.com');
    expect((await api().post(`${P}/inventory/${s.id}/items`).set(admin.auth).send({ emails: [{ email: 'admin-added@x.com' }] })).status).toBe(409);

    // unverify reverts a VERIFIED payment back to SUBMITTED (pending) and undoes subscription period
    const pSub = await submit(b1, [a.id]);
    const pid = pSub.body.payment.id;
    expect((await api().post(`${P}/payments/${pid}/verify`).set(admin.auth)).status).toBe(200);
    const unv = await api().post(`${P}/payments/${pid}/unverify`).set(admin.auth);
    expect(unv.status).toBe(200);
    expect(unv.body.payment.status).toBe('SUBMITTED');
    expect(await prisma.subscriptionPeriod.count({ where: { paymentId: pid } })).toBe(0);
    const aAfter = await prisma.buyerAssignment.findUnique({ where: { id: a.id } });
    expect(aAfter.paidThrough).toBeNull();
    // can re-verify cleanly
    expect((await api().post(`${P}/payments/${pid}/verify`).set(admin.auth)).status).toBe(200);
  });
});

describe('Telegram bot: linking, /rep, /search & buyer notifications', () => {
  it('links admin & buyer via single-use code, enforces admin RBAC, runs /search & /rep, and notifies buyer with old/new email & optional password', async () => {
    const sentMessages = [];
    setTelegramTransport(async (_token, method, payload) => {
      if (method === 'getMe') return { id: 999, is_bot: true, first_name: 'MailStockBot', username: 'mailstock_test_bot' };
      if (method === 'sendMessage') {
        sentMessages.push({ chatId: String(payload.chat_id), text: payload.text });
        return { message_id: sentMessages.length };
      }
      return true;
    });

    try {
      // Save bot token via admin endpoint (stored encrypted, never returned raw)
      expect((await api().post(`${P}/telegram/bot-token`).set(b1.auth).send({ token: '123:FAKE_TOKEN' })).status).toBe(403);
      const tokRes = await api().post(`${P}/telegram/bot-token`).set(admin.auth).send({ token: '123456:TEST_BOT_TOKEN' });
      expect(tokRes.status).toBe(200);
      expect(tokRes.body.botConfigured).toBe(true);
      expect(tokRes.body.botUsername).toBe('mailstock_test_bot');
      expect(JSON.stringify(tokRes.body)).not.toContain('TEST_BOT_TOKEN');

      // Unlinked user cannot run /rep or /search
      const unauthReply = await handleTelegramMessage({ chat: { id: 7001 }, from: { id: 7001 }, text: '/search any@x.com' });
      expect(unauthReply).toContain('Unauthorized');

      // Link Admin (chat 7001) and Buyer 1 (chat 8001)
      const adminCodeRes = await api().post(`${P}/telegram/link-code`).set(admin.auth);
      expect(adminCodeRes.status).toBe(201);
      expect(adminCodeRes.body.deepLink).toContain('mailstock_test_bot');
      const linkAdminReply = await handleTelegramMessage({ chat: { id: 7001 }, from: { id: 7001 }, text: `/start ${adminCodeRes.body.code}` });
      expect(linkAdminReply).toContain('Linked as Admin');

      // Reusing the single-use code fails
      const reuseReply = await handleTelegramMessage({ chat: { id: 7002 }, from: { id: 7002 }, text: `/start ${adminCodeRes.body.code}` });
      expect(reuseReply).toContain('Invalid or expired');

      const buyerCodeRes = await api().post(`${P}/telegram/link-code`).set(b1.auth);
      const linkBuyerReply = await handleTelegramMessage({ chat: { id: 8001 }, from: { id: 8001 }, text: `/start ${buyerCodeRes.body.code}` });
      expect(linkBuyerReply).toContain('BUY001');

      // Linked Buyer cannot use admin commands /rep or /search
      const buyerRepTry = await handleTelegramMessage({ chat: { id: 8001 }, from: { id: 8001 }, text: '/rep' });
      expect(buyerRepTry).toContain('Admin access required');
      const buyerSearchTry = await handleTelegramMessage({ chat: { id: 8001 }, from: { id: 8001 }, text: '/search x' });
      expect(buyerSearchTry).toContain('Admin access required');

      // Create a set assigned to Buyer 1
      const tgSvc = await mkService('7.00', 30, 'TgNetflix');
      const bulk = await api().post(`${P}/inventory/bulk-assign`).set(admin.auth).send({
        serviceId: tgSvc.id,
        buyerId: buyer1.id,
        price: '7.00',
        sets: [{
          emails: [
            { email: 'tg-old1@blowfan.com', credential: 'init-pw-1' },
            { email: 'tg-old2@blowfan.com', credential: 'init-pw-2' },
          ],
        }],
      });
      expect(bulk.status).toBe(201);
      const createdSet = await prisma.inventory.findFirst({ where: { serviceId: tgSvc.id } });

      // Direct paste of 1 email (NO /search command!) returns buyer name, set code, AND inline Replace button
      sentMessages.length = 0;
      const searchHit = await handleTelegramMessage({ chat: { id: 7001 }, from: { id: 7001 }, text: 'tg-old1@blowfan.com' });
      expect(searchHit).toContain('buyer1 (BUY001)');
      expect(searchHit).toContain(createdSet.inventoryCode);
      expect(searchHit).not.toContain('init-pw-1');

      // Tapping [🔄 Replace] button (callback_query) prompts for new email, then sending "new@mail.com pass" completes replacement!
      const item1Row = await prisma.setItem.findFirst({ where: { inventoryId: createdSet.id, email: 'tg-old1@blowfan.com' } });
      const promptReply = await handleTelegramCallback({
        id: 'cb-1',
        from: { id: 7001 },
        message: { chat: { id: 7001 } },
        data: `rep:${item1Row.id}`,
      });
      expect(promptReply).toContain('Replacing: tg-old1@blowfan.com');

      sentMessages.length = 0;
      const repOk = await handleTelegramMessage({
        chat: { id: 7001 },
        from: { id: 7001 },
        text: 'tg-new1@blowfan.com MyOptPass99',
      });
      expect(repOk).toContain('Email Replaced');
      expect(repOk).toContain('buyer1 (BUY001)');
      expect(repOk).toContain(createdSet.inventoryCode);
      expect(repOk).not.toContain('MyOptPass99'); // admin echo doesn't leak password

      // Buyer received Telegram DM with old email, new email, and optional password
      const buyerDm = sentMessages.find((m) => m.chatId === '8001');
      expect(buyerDm).toBeTruthy();
      expect(buyerDm.text).toContain('Old email: tg-old1@blowfan.com');
      expect(buyerDm.text).toContain('New email: tg-new1@blowfan.com');
      expect(buyerDm.text).toContain('Password: MyOptPass99');

      // Direct paste of 2 emails (NO /rep command!) replaces immediately too
      const directPairReply = await handleTelegramMessage({
        chat: { id: 7001 },
        from: { id: 7001 },
        text: 'tg-new1@blowfan.com tg-fast1@blowfan.com',
      });
      expect(directPairReply).toContain('Email Replaced');
      expect(directPairReply).toContain('New email: tg-fast1@blowfan.com');

      // Tapping "📋 Hold / Wipe / Remove" bottom button lists reported emails
      const buyerSets = (await api().get(`${P}/me/sets`).set(b1.auth)).body.items;
      const webSet = buyerSets.find((x) => x.inventoryCode === createdSet.inventoryCode && x.service === tgSvc.name);
      expect(webSet.emails).toContain('tg-fast1@blowfan.com');
      expect(webSet.items.find((i) => i.email === 'tg-fast1@blowfan.com').recentlyReplaced).toBe(true);

      const buyerNotifs = (await api().get(`${P}/me/notifications`).set(b1.auth)).body.items;
      expect(buyerNotifs.some((n) => n.body.includes('Password: MyOptPass99'))).toBe(true);

      // Buyer marks tg-old2 HOLD -> Admin gets Telegram alert AND "📋 Hold / Wipe / Remove" button lists it
      const item2 = webSet.items.find((i) => i.email === 'tg-old2@blowfan.com');
      await api().post(`${P}/me/sets/${webSet.assignmentId}/items/${item2.id}/action`).set(b1.auth).send({ action: 'HOLD' });
      const issuesListReply = await handleTelegramMessage({ chat: { id: 7001 }, from: { id: 7001 }, text: BTN_ISSUES });
      expect(issuesListReply).toContain('tg-old2@blowfan.com');
      expect(issuesListReply).toContain('[HOLD]');

      // Website replace WITHOUT password notifies Buyer on Telegram + Website without Password line
      sentMessages.length = 0;
      const webRep = await api()
        .post(`${P}/inventory/${createdSet.id}/items/${item2.id}/replace`)
        .set(admin.auth)
        .send({ email: 'tg-new2@blowfan.com' });
      expect(webRep.status).toBe(200);

      const buyerDm2 = sentMessages.find((m) => m.chatId === '8001');
      expect(buyerDm2).toBeTruthy();
      expect(buyerDm2.text).toContain('Old email: tg-old2@blowfan.com');
      expect(buyerDm2.text).toContain('New email: tg-new2@blowfan.com');
      expect(buyerDm2.text).not.toContain('Password:');

      // Legacy /rep still works if typed
      expect(await handleTelegramMessage({ chat: { id: 7001 }, from: { id: 7001 }, text: '/rep' })).toBe(REP_FORMAT_HELP);
    } finally {
      clearTelegramSessions();
      setTelegramTransport(null);
    }
  });
});
