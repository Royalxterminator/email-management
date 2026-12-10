import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { config } from '../lib/config.js';
import { prisma } from '../lib/prisma.js';
import { AppError, unauthorized, forbidden } from '../lib/errors.js';

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** validate({ body, query, params }) with Zod schemas; replaces req.* with parsed values. */
export const validate = (schemas) => (req, _res, next) => {
  try {
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const parsed = schemas[part].parse(req[part] ?? {});
      // Express 5: req.query is a getter, so redefine it
      Object.defineProperty(req, part, { value: parsed, writable: true, configurable: true, enumerable: true });
    }
    next();
  } catch (e) { next(e); }
};

export async function authenticate(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try { payload = jwt.verify(token, config.jwtAccessSecret); }
    catch { throw unauthorized('Invalid or expired token'); }
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, include: { buyerProfile: true } });
    if (!user || !user.isActive || user.deletedAt || user.tokenVersion !== payload.tv) throw unauthorized('Session is no longer valid');
    if (user.buyerProfile?.deletedAt) throw unauthorized('Account removed');
    req.user = user;
    next();
  } catch (e) { next(e); }
}

/** Users with a temporary password may only reach /auth endpoints until they change it. */
export const blockIfMustChangePassword = (req, _res, next) =>
  req.user?.mustChangePassword
    ? next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must change your temporary password first'))
    : next();

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user?.role) ? next() : next(forbidden('Insufficient permissions'));

/** Resolves the BuyerProfile for the logged-in buyer. All buyer queries MUST be scoped with req.buyerId. */
export const buyerScope = (req, _res, next) => {
  if (req.user?.role !== 'BUYER' || !req.user.buyerProfile) return next(forbidden());
  req.buyerId = req.user.buyerProfile.id;
  next();
};

const limiter = (windowMs, max, message) =>
  config.isTest ? (_q, _s, n) => n()
    : rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false,
        handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message } }) });

export const globalLimiter = limiter(60_000, 300, 'Too many requests, slow down');
export const loginLimiter = limiter(15 * 60_000, 20, 'Too many login attempts, try again later');
export const paymentLimiter = limiter(60_000, 20, 'Too many payment requests');

export function notFoundHandler(_req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.code === 'P2002') {
    return res.status(409).json({ error: { code: 'CONFLICT', message: 'Duplicate value violates a uniqueness rule', details: err.meta?.target } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
  }
  console.error('[unhandled]', err?.message); // never log request bodies (may contain secrets)
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
}

export const pageParams = (q) => {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(q.limit) || 20));
  return { page, limit, skip: (page - 1) * limit, take: limit };
};
export const paged = (items, total, { page, limit }) => ({ items, page, limit, total });
