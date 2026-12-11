import * as auth from '../services/authService.js';
import * as buyers from '../services/buyerService.js';
import * as inv from '../services/inventoryService.js';
import * as pay from '../services/paymentService.js';
import { adminStats, monthlyRevenueByBuyer } from '../services/dashboardService.js';
import * as notif from '../services/notificationService.js';
import * as tg from '../services/telegramService.js';
import { prisma } from '../lib/prisma.js';
import { pageParams, paged } from '../middleware/common.js';
import { safeUser } from '../lib/serialize.js';

const ip = (req) => req.ip;

export const authCtl = {
  login: async (req, res) => res.json(await auth.login(req.body.username, req.body.password, ip(req))),
  refresh: async (req, res) => res.json(await auth.refresh(req.body.refreshToken)),
  logout: async (req, res) => { await auth.logout(req.user, ip(req)); res.status(204).end(); },
  me: async (req, res) => res.json({ user: safeUser(req.user) }),
  changePassword: async (req, res) =>
    res.json(await auth.changePassword(req.user, req.body.currentPassword, req.body.newPassword, ip(req))),
};

export const buyerCtl = {
  create: async (req, res) => res.status(201).json(await buyers.createBuyer(req.user, req.body, ip(req))),
  list: async (req, res) => { const p = pageParams(req.query); const r = await buyers.listBuyers({ q: req.query.q, ...p }); res.json(paged(r.items, r.total, p)); },
  get: async (req, res) => res.json(await buyers.getBuyer(req.params.id)),
  remove: async (req, res) => res.json(await buyers.deleteBuyer(req.user, req.params.id, ip(req))),
  resetPassword: async (req, res) => res.json(await buyers.resetBuyerPassword(req.user, req.params.id, req.body.password, ip(req))),
  exportTxt: async (req, res) => {
    const { filename, content } = await buyers.exportBuyerTxt(req.params.id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  },
};

export const inventoryCtl = {
  create: async (req, res) => res.status(201).json(await inv.createInventory(req.user, req.body, ip(req))),
  list: async (req, res) => {
    const p = pageParams(req.query);
    const r = await inv.listInventory({ q: req.query.q, status: req.query.status, serviceId: req.query.serviceId, buyerId: req.query.buyerId, ...p });
    res.json(paged(r.items, r.total, p));
  },
  get: async (req, res) => res.json(await inv.getInventory(req.params.id)),
  bulkAssign: async (req, res) => res.status(201).json(await inv.bulkAddAndAssign(req.user, req.body, ip(req))),
  assign: async (req, res) => res.status(201).json(await inv.assignInventory(req.user, req.params.id, req.body, ip(req))),
  reveal: async (req, res) => res.json(await inv.revealCredential(req.user, { inventoryId: req.params.id }, ip(req))),
  changeStatus: async (req, res) => res.json(await inv.changeSetStatus(req.user, req.params.id, req.body, ip(req))),
  remove: async (req, res) => res.json(await inv.removeSet(req.user, req.params.id, req.body?.reason, ip(req))),
  removeEmail: async (req, res) => res.json(await inv.removeSetEmail(req.user, req.params.id, req.params.itemId, ip(req))),
  changeEmailStatus: async (req, res) => res.json(await inv.changeSetItemStatus(req.user, req.params.id, req.params.itemId, req.body, ip(req))),
  replaceEmail: async (req, res) => res.json(await inv.replaceSetEmail(req.user, req.params.id, req.params.itemId, req.body, ip(req))),
  updatePrice: async (req, res) => res.json(await inv.updateSetPrice(req.user, req.params.id, req.body.price, ip(req))),
  addEmails: async (req, res) => res.status(201).json(await inv.addSetEmails(req.user, req.params.id, req.body.emails, ip(req))),
  setMonthStatus: async (req, res) => res.json(await inv.setMonthPaymentStatus(req.user, req.params.id, req.params.month, req.body, ip(req))),
  reportedEmails: async (req, res) => res.json(await inv.listReportedEmails({ q: req.query.q })),
};

export const serviceCtl = {
  list: async (_req, res) => res.json({ items: await inv.listServices() }),
  create: async (req, res) => res.status(201).json(await inv.createService(req.user, req.body, ip(req))),
};

export const paymentCtl = {
  list: async (req, res) => {
    const p = pageParams(req.query);
    const r = await pay.listPayments({ q: req.query.q, status: req.query.status, ...p });
    res.json(paged(r.items, r.total, p));
  },
  get: async (req, res) => res.json(await pay.getPayment(req.params.id)),
  verify: async (req, res) => res.json(await pay.verifyPayment(req.user, req.params.id, ip(req), req.body)),
  unverify: async (req, res) => res.json(await pay.unverifyPayment(req.user, req.params.id, ip(req))),
  reject: async (req, res) => res.json(await pay.rejectPayment(req.user, req.params.id, req.body.reason, ip(req))),
};

export const dashboardCtl = {
  stats: async (_req, res) => res.json(await adminStats()),
  revenueBreakdown: async (req, res) => res.json(await monthlyRevenueByBuyer(req.query.month)),
};

export const adminNotifCtl = {
  list: async (req, res) => res.json(await notif.listAdminNotifications(req.user.id)),
  readAll: async (req, res) => res.json(await notif.markAllNotificationsRead(req.user.id)),
};

export const telegramCtl = {
  status: async (req, res) => res.json(await tg.getTelegramStatus(req.user)),
  createLinkCode: async (req, res) => res.status(201).json(await tg.createLinkCode(req.user.id)),
  unlink: async (req, res) => res.json(await tg.unlinkTelegram(req.user, ip(req))),
  updateBotToken: async (req, res) => res.json(await tg.updateBotToken(req.user, req.body.token, ip(req))),
};

// Buyer portal: EVERY query below is scoped by req.buyerId, never by an id from the URL alone.
export const meCtl = {
  overview: async (req, res) => res.json(await pay.buyerOverview(req.buyerId)),
  sets: async (req, res) => res.json({ items: await pay.buyerSets(req.buyerId) }),
  reveal: async (req, res) =>
    res.json(await inv.revealCredential(req.user, { assignmentId: req.params.assignmentId }, ip(req))),
  moveSet: async (req, res) =>
    res.json(await inv.buyerMoveSet(req.user, req.buyerId, req.params.assignmentId, req.body, ip(req))),
  actionEmail: async (req, res) =>
    res.json(await inv.buyerActionSetItem(req.user, req.buyerId, req.params.assignmentId, req.params.itemId, req.body, ip(req))),
  updatePrice: async (req, res) =>
    res.json(await inv.buyerUpdateSetPrice(req.user, req.buyerId, req.params.assignmentId, req.body.price, ip(req))),
  addEmails: async (req, res) =>
    res.status(201).json(await inv.buyerAddSetEmails(req.user, req.buyerId, req.params.assignmentId, req.body.emails, ip(req))),
  payments: async (req, res) => {
    const p = pageParams(req.query);
    const r = await pay.listPayments({ buyerId: req.buyerId, status: req.query.status, ...p });
    res.json(paged(r.items, r.total, p));
  },
  payment: async (req, res) => res.json(await pay.getPayment(req.params.id, req.buyerId)),
  submit: async (req, res) => {
    const r = await pay.submitPayment({ ...req.user.buyerProfile, userId: req.user.id }, req.body, ip(req));
    res.status(r.replayed ? 200 : 201).json(r);
  },
  notifications: async (req, res) => {
    const p = pageParams(req.query);
    const where = { userId: req.user.id, channel: 'IN_APP' };
    const [items, total] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
        select: { id: true, title: true, body: true, readAt: true, createdAt: true } }),
      prisma.notification.count({ where }),
    ]);
    res.json(paged(items, total, p));
  },
};
