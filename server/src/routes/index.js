import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler as h, validate as v, authenticate, requireRole, buyerScope, blockIfMustChangePassword as noTemp, loginLimiter, paymentLimiter } from '../middleware/common.js';
import * as S from '../validators/schemas.js';
import { authCtl, buyerCtl, inventoryCtl, serviceCtl, paymentCtl, dashboardCtl, adminNotifCtl, telegramCtl, meCtl } from '../controllers/index.js';

const r = Router();
const admin = requireRole('ADMIN', 'SUPER_ADMIN');

r.get('/health', (_q, s) => s.json({ ok: true }));

// --- auth
r.post('/auth/login', loginLimiter, v({ body: S.loginBody }), h(authCtl.login));
r.post('/auth/refresh', loginLimiter, v({ body: S.refreshBody }), h(authCtl.refresh));
r.post('/auth/logout', authenticate, h(authCtl.logout));
r.get('/auth/me', authenticate, h(authCtl.me));
r.post('/auth/change-password', authenticate, loginLimiter, v({ body: S.changePasswordBody }), h(authCtl.changePassword));

// --- telegram linking (shared by Admin & Buyer)
r.get('/telegram/status', authenticate, noTemp, h(telegramCtl.status));
r.post('/telegram/link-code', authenticate, noTemp, h(telegramCtl.createLinkCode));
r.delete('/telegram/link', authenticate, noTemp, h(telegramCtl.unlink));
r.post('/telegram/bot-token', authenticate, noTemp, admin, v({ body: S.telegramTokenBody }), h(telegramCtl.updateBotToken));

// --- admin area
const a = Router();
a.get('/dashboard/stats', h(dashboardCtl.stats));
a.get('/dashboard/revenue-breakdown', h(dashboardCtl.revenueBreakdown));
a.get('/services', h(serviceCtl.list));
a.post('/services', v({ body: S.createServiceBody }), h(serviceCtl.create));
a.get('/buyers', v({ query: S.paging }), h(buyerCtl.list));
a.post('/buyers', v({ body: S.createBuyerBody }), h(buyerCtl.create));
a.get('/buyers/:id', v({ params: S.idParam }), h(buyerCtl.get));
a.delete('/buyers/:id', v({ params: S.idParam }), h(buyerCtl.remove));
a.post('/buyers/:id/reset-password', v({ params: S.idParam, body: S.resetBuyerPasswordBody }), h(buyerCtl.resetPassword));
a.get('/buyers/:id/export.txt', v({ params: S.idParam }), h(buyerCtl.exportTxt));
a.get('/inventory', v({ query: S.inventoryQuery }), h(inventoryCtl.list));
a.post('/inventory', v({ body: S.createInventoryBody }), h(inventoryCtl.create));
a.post('/inventory/bulk-assign', v({ body: S.bulkAssignBody }), h(inventoryCtl.bulkAssign));
a.get('/inventory/reported-emails', v({ query: S.paging }), h(inventoryCtl.reportedEmails));
a.get('/inventory/:id', v({ params: S.idParam }), h(inventoryCtl.get));
a.post('/inventory/:id/assign', v({ params: S.idParam, body: S.assignBody }), h(inventoryCtl.assign));
a.post('/inventory/:id/credential', v({ params: S.idParam }), h(inventoryCtl.reveal));
a.post('/inventory/:id/status', v({ params: S.idParam, body: S.statusChangeBody }), h(inventoryCtl.changeStatus));
a.patch('/inventory/:id/price', v({ params: S.idParam, body: S.updatePriceBody }), h(inventoryCtl.updatePrice));
a.post('/inventory/:id/items', v({ params: S.idParam, body: S.addSetEmailsBody }), h(inventoryCtl.addEmails));
a.post('/inventory/:id/months/:month/status', v({ params: S.monthStatusParam, body: S.monthStatusBody }), h(inventoryCtl.setMonthStatus));
a.delete('/inventory/:id', v({ params: S.idParam, body: S.removeSetBody }), h(inventoryCtl.remove));
a.delete('/inventory/:id/items/:itemId', v({ params: S.setItemParam }), h(inventoryCtl.removeEmail));
a.post('/inventory/:id/items/:itemId/status', v({ params: S.setItemParam, body: S.setItemStatusBody }), h(inventoryCtl.changeEmailStatus));
a.post('/inventory/:id/items/:itemId/replace', v({ params: S.setItemParam, body: S.replaceSetEmailBody }), h(inventoryCtl.replaceEmail));
a.get('/payments', v({ query: S.paymentQuery }), h(paymentCtl.list));
a.get('/payments/:id', v({ params: S.idParam }), h(paymentCtl.get));
a.post('/payments/:id/verify', paymentLimiter, v({ params: S.idParam, body: S.verifyPaymentBody }), h(paymentCtl.verify));
a.post('/payments/:id/unverify', paymentLimiter, v({ params: S.idParam }), h(paymentCtl.unverify));
a.post('/payments/:id/reject', paymentLimiter, v({ params: S.idParam, body: S.rejectBody }), h(paymentCtl.reject));
a.get('/notifications', h(adminNotifCtl.list));
a.post('/notifications/read-all', h(adminNotifCtl.readAll));
r.use(['/dashboard', '/services', '/buyers', '/inventory', '/payments', '/notifications'], authenticate, noTemp, admin);
r.use(a);

// --- buyer portal (/me)
const m = Router();
m.use(authenticate, noTemp, requireRole('BUYER'), buyerScope);
m.get('/overview', h(meCtl.overview));
m.get('/sets', h(meCtl.sets));
m.post('/sets/:assignmentId/credential', v({ params: S.buyerAssignmentParam }), h(meCtl.reveal));
m.post('/sets/:assignmentId/move', v({ params: S.buyerAssignmentParam, body: S.buyerMoveBody }), h(meCtl.moveSet));
m.post('/sets/:assignmentId/items/:itemId/action', v({ params: S.buyerSetItemParam, body: S.buyerSetItemActionBody }), h(meCtl.actionEmail));
m.patch('/sets/:assignmentId/price', v({ params: S.buyerAssignmentParam, body: S.updatePriceBody }), h(meCtl.updatePrice));
m.post('/sets/:assignmentId/items', v({ params: S.buyerAssignmentParam, body: S.addSetEmailsBody }), h(meCtl.addEmails));
m.get('/payments', v({ query: S.paymentQuery }), h(meCtl.payments));
m.get('/payments/:id', v({ params: S.idParam }), h(meCtl.payment));
m.post('/payments', paymentLimiter, v({ body: S.submitPaymentBody }), h(meCtl.submit));
m.get('/notifications', v({ query: S.paging }), h(meCtl.notifications));
r.use('/me', m);

export default r;
