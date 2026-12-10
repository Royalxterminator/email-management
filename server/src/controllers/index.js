import * as auth from '../services/authService.js';
import * as buyers from '../services/buyerService.js';
import * as inv from '../services/inventoryService.js';
import * as pay from '../services/paymentService.js';
import { adminStats } from '../services/dashboardService.js';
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
};

export const inventoryCtl = {
  create: async (req, res) => res.status(201).json(await inv.createInventory(req.user, req.body, ip(req))),
  list: async (req, res) => {
    const p = pageParams(req.query);
    const r = await inv.listInventory({ q: req.query.q, status: req.query.status, serviceId: req.query.serviceId, ...p });
    res.json(paged(r.items, r.total, p));
  },
  get: async (req, res) => res.json(await inv.getInventory(req.params.id)),
  assign: async (req, res) => res.status(201).json(await inv.assignInventory(req.user, req.params.id, req.body, ip(req))),
  reveal: async (req, res) => res.json(await inv.revealCredential(req.user, { inventoryId: req.params.id }, ip(req))),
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
  verify: async (req, res) => res.json(await pay.verifyPayment(req.user, req.params.id, ip(req))),
  reject: async (req, res) => res.json(await pay.rejectPayment(req.user, req.params.id, req.body.reason, ip(req))),
};

export const dashboardCtl = { stats: async (_req, res) => res.json(await adminStats()) };

// Buyer portal: EVERY query below is scoped by req.buyerId, never by an id from the URL alone.
export const meCtl = {
  overview: async (req, res) => res.json(await pay.buyerOverview(req.buyerId)),
  sets: async (req, res) => res.json({ items: await pay.buyerSets(req.buyerId) }),
  reveal: async (req, res) =>
    res.json(await inv.revealCredential(req.user, { assignmentId: req.params.assignmentId }, ip(req))),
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
    const where = { userId: req.user.id };
    const [items, total] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
        select: { id: true, title: true, body: true, readAt: true, createdAt: true } }),
      prisma.notification.count({ where }),
    ]);
    res.json(paged(items, total, p));
  },
};
