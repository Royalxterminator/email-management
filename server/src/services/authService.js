import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma.js';
import { config } from '../lib/config.js';
import { audit } from '../lib/audit.js';
import { AppError, unauthorized, badRequest } from '../lib/errors.js';
import { safeUser } from '../lib/serialize.js';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

export const hashPassword = (p) => bcrypt.hash(p, 12);

function issueTokens(user) {
  const base = { sub: user.id, tv: user.tokenVersion };
  return {
    accessToken: jwt.sign({ ...base, role: user.role }, config.jwtAccessSecret, { expiresIn: config.accessTtl }),
    refreshToken: jwt.sign({ ...base, typ: 'refresh' }, config.jwtRefreshSecret, { expiresIn: config.refreshTtl }),
  };
}

export async function login(username, password, ip) {
  const user = await prisma.user.findUnique({ where: { username }, include: { buyerProfile: true } });
  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    await audit(user.id, 'LOGIN_BLOCKED_LOCKED', 'User', user.id, null, ip);
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked due to repeated failed attempts. Try again later.');
  }
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || !user.isActive || user.deletedAt || user.buyerProfile?.deletedAt) {
    if (user) {
      const fails = user.failedLogins + 1;
      const lock = fails >= MAX_FAILS;
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : fails, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : undefined },
      });
    }
    await audit(user?.id, 'LOGIN_FAILED', 'User', user?.id ?? null, { username: user ? undefined : '(unknown)' }, ip);
    throw unauthorized('Invalid username or password');
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await audit(user.id, 'LOGIN_SUCCESS', 'User', user.id, null, ip);
  return { user: safeUser(user), ...issueTokens(user) };
}

export async function refresh(refreshToken) {
  let p;
  try { p = jwt.verify(refreshToken, config.jwtRefreshSecret); } catch { throw unauthorized('Invalid refresh token'); }
  if (p.typ !== 'refresh') throw unauthorized('Invalid refresh token');
  const user = await prisma.user.findUnique({ where: { id: p.sub }, include: { buyerProfile: true } });
  if (!user || !user.isActive || user.deletedAt || user.tokenVersion !== p.tv) throw unauthorized('Session expired');
  return { user: safeUser(user), ...issueTokens(user) };
}

/** Invalidates every token issued so far for this user. */
export async function logout(user, ip) {
  await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
  await audit(user.id, 'LOGOUT', 'User', user.id, null, ip);
}

export async function changePassword(user, currentPassword, newPassword, ip) {
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect');
  if (currentPassword === newPassword) throw badRequest('New password must differ from the current one');
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false, tokenVersion: { increment: 1 } },
    include: { buyerProfile: true },
  });
  await audit(user.id, 'PASSWORD_CHANGED', 'User', user.id, null, ip);
  return { user: safeUser(updated), ...issueTokens(updated) };
}
