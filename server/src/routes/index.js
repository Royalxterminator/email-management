import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler as h, validate as v, authenticate, requireRole, buyerScope, blockIfMustChangePassword as noTemp, loginLimiter, paymentLimiter } from '../middleware/common.js';
import * as S from '../validators/schemas.js';
import { authCtl, buyerCtl, inventoryCtl, serviceCtl, paymentCtl, dashboardCtl, meCtl } from '../controllers/index.js';

const r = Router();
const admin = requireRole('ADMIN', 'SUPER_ADMIN');

r.get('/health', (_q, s) => s.json({ ok: true }));

// --- auth
r.post('/auth/login', loginLimiter, v({ body: S.loginBody }), h(authCtl.login));
r.post('/auth/refresh', loginLimiter, v({ body: S.refreshBody }), h(authCtl.refresh));
r.post('/auth/logout', authenticate, h(authCtl.logout));
r.get('/auth/me', authenticate, h(authCtl.me));
r.post('/auth/change-password', authenticate, loginLimiter, v({ body: S.changePasswordBody }), h(authCtl.changePassword));

// --- admin area
const a = Router();
a.get('/dashboard/stats', h(dashboardCtl.stats));
a.get('/services', h(serviceCtl.list));
a.post('/services', v({ body: S.createServiceBody }), h(serviceCtl.create));
a.get('/buyers', v({ query: S.paging }), h(buyerCtl.list));
a.post('/buyers', v({ body: S.createBuyerBody }), h(buyerCtl.create));
a.get('/buyers/:id', v({ params: S.idParam }), h(buyerCtl.get));
a.get('/inventory', v({ query: S.inventoryQuery }), h(inventoryCtl.list));
a.post('/inventory', v({ body: S.createInventoryBody }), h(inventoryCtl.create));
a.get('/inventory/:id', v({ params: S.idParam }), h(inventoryCtl.get));
a.post('/inventory/:id/assign', v({ params: S.idParam, body: S.assignBody }), h(inventoryCtl.assign));
a.post('/inventory/:id/credential', v({ params: S.idParam }), h(inventoryCtl.reveal));
a.get('/payments', v({ query: S.paymentQuery }), h(paymentCtl.list));
a.get('/payments/:id', v({ params: S.idParam }), h(paymentCtl.get));
a.post('/payments/:id/verify', paymentLimiter, v({ params: S.idParam }), h(paymentCtl.verify));
a.post('/payments/:id/reject', paymentLimiter, v({ params: S.idParam, body: S.rejectBody }), h(paymentCtl.reject));
r.use(['/dashboard', '/services', '/buyers', '/inventory', '/payments'], authenticate, noTemp, admin);
r.use(a);

// --- buyer portal (/me)
const m = Router();
m.use(authenticate, noTemp, requireRole('BUYER'), buyerScope);
m.get('/overview', h(meCtl.overview));
m.get('/sets', h(meCtl.sets));
m.post('/sets/:assignmentId/credential', v({ params: S.buyerAssignmentParam }), h(meCtl.reveal));
m.get('/payments', v({ query: S.paymentQuery }), h(meCtl.payments));
m.get('/payments/:id', v({ params: S.idParam }), h(meCtl.payment));
m.post('/payments', paymentLimiter, v({ body: S.submitPaymentBody }), h(meCtl.submit));
m.get('/notifications', v({ query: S.paging }), h(meCtl.notifications));
r.use('/me', m);

export default r;
