import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { config } from '../lib/config.js';
import { audit } from '../lib/audit.js';
import { decryptSecret, encryptSecret, sha256 } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { replaceSetEmail } from './inventoryService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SETTING_KEY = 'telegramBotToken';
const SESSION_TTL_MS = 10 * 60_000;

export const BTN_REPLACE = '🔄 Replace';
export const BTN_SEARCH = '🔍 Search';
export const BTN_ISSUES = '📋 Hold / Wipe / Remove';

export const ADMIN_KEYBOARD = {
  keyboard: [
    [{ text: BTN_REPLACE }, { text: BTN_SEARCH }],
    [{ text: BTN_ISSUES }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

const CANCEL_INLINE = {
  inline_keyboard: [[{ text: '✖ Cancel', callback_data: 'cancel' }]],
};

export const REP_FORMAT_HELP = [
  '🔄 Easy Ways to Replace an Email (no /rep needed!):',
  '',
  '1️⃣ Tap "📋 Hold / Wipe / Remove" below → tap [🔄 Replace] on any email → paste new email.',
  '2️⃣ Paste 1 email to search it → tap [🔄 Replace] under it → paste new email.',
  '3️⃣ Or paste old & new email together in one message:',
  'old@email.com new@email.com',
  'old@email.com new@email.com password123',
].join('\n');

export const SEARCH_FORMAT_HELP = [
  '🔍 Easy Search:',
  'Just send any email (or part of an email) directly in chat — no /search needed!',
].join('\n');

// Per-admin interactive prompt state: telegramId -> { mode, itemId?, oldEmail?, expiresAt }
const adminSessions = new Map();

function getSession(telegramId) {
  const s = adminSessions.get(telegramId);
  if (!s) return null;
  if (s.expiresAt < Date.now()) {
    adminSessions.delete(telegramId);
    return null;
  }
  return s;
}

function setSession(telegramId, data) {
  adminSessions.set(telegramId, { ...data, expiresAt: Date.now() + SESSION_TTL_MS });
}

export function clearTelegramSessions() {
  adminSessions.clear();
}

async function defaultTransport(token, method, payload, signal) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    const err = new Error(data?.description || `Telegram HTTP ${res.status}`);
    err.statusCode = res.status;
    err.telegramCode = data?.error_code ?? res.status;
    throw err;
  }
  return data.result;
}

let transport = defaultTransport;
export function setTelegramTransport(fn) {
  transport = fn || defaultTransport;
}

let cachedBotInfo = null; // { username, firstName, tokenHash }
let pollGeneration = 0;
let pollAbort = null;
let retryTimer = null;

async function resolveBotToken() {
  if (config.telegramBotToken) {
    return { token: config.telegramBotToken, source: 'env' };
  }
  const row = await prisma.setting.findUnique({ where: { key: SETTING_KEY } });
  const val = row?.value;
  if (val && typeof val === 'object' && val.credentialEnc && val.credentialIv && val.credentialTag) {
    try {
      const token = decryptSecret(val);
      if (token) return { token, source: 'settings' };
    } catch {
      return { token: '', source: null };
    }
  }
  return { token: '', source: null };
}

async function getBotProfile(token) {
  if (!token) return null;
  const h = sha256(token);
  if (cachedBotInfo && cachedBotInfo.tokenHash === h) return cachedBotInfo;
  try {
    const me = await transport(token, 'getMe', {});
    cachedBotInfo = { username: me.username || null, firstName: me.first_name || 'Bot', tokenHash: h };
    return cachedBotInfo;
  } catch {
    return null;
  }
}

async function sendChatMessage(chatId, text, { tokenOverride = null, replyMarkup = null } = {}) {
  const token = tokenOverride || (await resolveBotToken()).token;
  if (!token) throw new Error('Telegram bot token is not configured');
  return transport(token, 'sendMessage', {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

/** Generate a single-use 15-minute linking code for /start <CODE>. */
export async function createLinkCode(userId) {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await prisma.telegramLinkCode.create({
    data: { userId, codeHash: sha256(code), expiresAt },
  });
  const { token } = await resolveBotToken();
  const profile = token ? await getBotProfile(token) : null;
  const botUsername = profile?.username || null;
  return {
    code,
    command: `/start ${code}`,
    expiresAt,
    botUsername,
    deepLink: botUsername ? `https://t.me/${botUsername}?start=${code}` : null,
  };
}

/** Return current user's Telegram link state + bot status. */
export async function getTelegramStatus(user) {
  const [acct, resolved] = await Promise.all([
    prisma.telegramAccount.findUnique({ where: { userId: user.id } }),
    resolveBotToken(),
  ]);
  const profile = resolved.token ? await getBotProfile(resolved.token) : null;
  const isAdmin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
  return {
    linked: Boolean(acct),
    telegramId: acct?.telegramId ?? null,
    linkedAt: acct?.linkedAt ?? null,
    botConfigured: Boolean(resolved.token),
    botUsername: profile?.username ?? null,
    botName: profile?.firstName ?? null,
    ...(isAdmin ? { tokenSource: resolved.source } : {}),
  };
}

export async function unlinkTelegram(user, ip) {
  const existing = await prisma.telegramAccount.findUnique({ where: { userId: user.id } });
  if (existing) {
    adminSessions.delete(existing.telegramId);
    await prisma.telegramAccount.delete({ where: { userId: user.id } });
    await audit(user.id, 'TELEGRAM_UNLINKED', 'TelegramAccount', existing.id, { telegramId: existing.telegramId }, ip);
  }
  return { linked: false };
}

/** Admin saves or clears a BotFather token (encrypted at rest with AES-256-GCM). */
export async function updateBotToken(actor, rawToken, ip) {
  if (config.telegramBotToken) {
    throw new AppError(409, 'TOKEN_FROM_ENV', 'TELEGRAM_BOT_TOKEN is controlled via server environment variables');
  }
  const trimmed = (rawToken || '').trim();
  if (!trimmed) {
    await prisma.setting.deleteMany({ where: { key: SETTING_KEY } });
    cachedBotInfo = null;
    stopTelegramBot();
    await audit(actor.id, 'TELEGRAM_BOT_TOKEN_CLEARED', 'Setting', SETTING_KEY, {}, ip);
    return { botConfigured: false, botUsername: null, tokenSource: null };
  }

  let me;
  try {
    me = await transport(trimmed, 'getMe', {});
  } catch (e) {
    throw new AppError(400, 'INVALID_BOT_TOKEN', `Telegram rejected token: ${e.message}`);
  }

  const enc = encryptSecret(trimmed);
  await prisma.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: enc },
    create: { key: SETTING_KEY, value: enc },
  });
  cachedBotInfo = { username: me.username || null, firstName: me.first_name || 'Bot', tokenHash: sha256(trimmed) };
  await audit(actor.id, 'TELEGRAM_BOT_TOKEN_UPDATED', 'Setting', SETTING_KEY, { botUsername: me.username || null }, ip);

  if (!config.isTest) {
    restartTelegramBot();
  }
  return {
    botConfigured: true,
    botUsername: cachedBotInfo.username,
    botName: cachedBotInfo.firstName,
    tokenSource: 'settings',
  };
}

async function deliverNotificationRow(notif, telegramId, token, replyMarkup = null) {
  try {
    await sendChatMessage(telegramId, notif.body, { tokenOverride: token, replyMarkup });
    await prisma.notification.update({
      where: { id: notif.id },
      data: { status: 'SENT', attempts: { increment: 1 }, lastError: null },
    });
    return { sent: true };
  } catch (e) {
    await prisma.notification.update({
      where: { id: notif.id },
      data: {
        status: 'FAILED',
        attempts: { increment: 1 },
        lastError: String(e.message || e).slice(0, 400),
      },
    });
    return { sent: false, error: e.message };
  }
}

/**
 * Queue and immediately attempt sending a Telegram DM to a user (if linked).
 * Never throws — if Telegram is unreachable, the notification stays FAILED for background retry.
 */
export async function sendTelegramToUser(userId, title, text, { replyMarkup = null } = {}) {
  try {
    const acct = await prisma.telegramAccount.findUnique({ where: { userId } });
    if (!acct) return { sent: false, skipped: 'not_linked' };

    const notif = await prisma.notification.create({
      data: { userId, channel: 'TELEGRAM', title, body: text, status: 'PENDING', attempts: 0 },
    });
    const { token } = await resolveBotToken();
    if (!token) {
      await prisma.notification.update({
        where: { id: notif.id },
        data: { status: 'FAILED', lastError: 'Telegram bot token not configured' },
      });
      return { sent: false, skipped: 'no_token' };
    }
    return await deliverNotificationRow(notif, acct.telegramId, token, replyMarkup);
  } catch (e) {
    return { sent: false, error: e.message };
  }
}

/** Notify all active linked admins on Telegram (best-effort, non-blocking). */
export async function sendTelegramToAdmins(title, text, { replyMarkup = null } = {}) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, isActive: true, deletedAt: null, telegramAccount: { isNot: null } },
      select: { id: true },
    });
    await Promise.all(admins.map((a) => sendTelegramToUser(a.id, title, text, { replyMarkup })));
  } catch {
    // Non-fatal
  }
}

export async function flushPendingTelegramNotifications() {
  const { token } = await resolveBotToken();
  if (!token) return 0;
  const pending = await prisma.notification.findMany({
    where: { channel: 'TELEGRAM', status: { in: ['PENDING', 'FAILED'] }, attempts: { lt: 5 } },
    orderBy: { createdAt: 'asc' },
    take: 25,
    include: { user: { select: { telegramAccount: { select: { telegramId: true } } } } },
  });
  let delivered = 0;
  for (const row of pending) {
    const tgId = row.user?.telegramAccount?.telegramId;
    if (!tgId) {
      await prisma.notification.update({
        where: { id: row.id },
        data: { status: 'FAILED', attempts: 5, lastError: 'User unlinked Telegram' },
      });
      continue;
    }
    const r = await deliverNotificationRow(row, tgId, token);
    if (r.sent) delivered += 1;
  }
  return delivered;
}

/** Parse single new-email + optional password (e.g. "new@x.com", "new@x.com pass", "new@x.com,pass", "new@x.com:pass"). */
export function parseSingleEmailAndPass(rawText) {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;
  const spaced = trimmed.match(/^(\S+)\s+([\s\S]+)$/);
  if (spaced) {
    const email = spaced[1].replace(/[,:]+$/, '').trim();
    const credential = spaced[2].trim();
    return { email, credential: credential || undefined };
  }
  const sepIdx = trimmed.search(/[,:]/);
  if (sepIdx !== -1) {
    const email = trimmed.slice(0, sepIdx).trim();
    const credential = trimmed.slice(sepIdx + 1).trim();
    return { email, credential: credential || undefined };
  }
  return { email: trimmed, credential: undefined };
}

/** Parse two-email replacement: "old@x.com new@x.com [pass]" (supports space, newline, comma, colon). */
export function parseRepArgs(rawArgs) {
  const trimmed = (rawArgs || '').trim();
  if (!trimmed) return null;
  const first = trimmed.match(/^(\S+)[\s,]+([\s\S]+)$/);
  if (!first) return null;

  const oldEmail = first[1].replace(/[,:]+$/, '').trim();
  const rest = first[2].replace(/^->\s*/, '').trim();
  if (!rest) return null;

  const parsedNew = parseSingleEmailAndPass(rest);
  if (!parsedNew || !oldEmail || !parsedNew.email) return null;
  return { oldEmail, newEmail: parsedNew.email, credential: parsedNew.credential };
}

function adminWelcomeText(user) {
  return [
    `✅ Linked as Admin (${user.name} · @${user.username})`,
    '',
    'No commands needed — just paste or tap:',
    '• Paste 1 email → instant Search + [🔄 Replace] button',
    '• Paste 2 emails ("old@x.com new@x.com [pass]") → instant Replace',
    '• Or use the buttons at the bottom of your screen!',
  ].join('\n');
}

function buyerWelcomeText(user) {
  const code = user.buyerProfile?.buyerCode ? ` (${user.buyerProfile.buyerCode})` : '';
  return [
    `✅ Linked to ${user.name}${code}`,
    '',
    'You will automatically receive replacement updates here (old email, new email, and password if set).',
  ].join('\n');
}

const ITEM_WITH_BUYER_INCLUDE = {
  inventory: {
    select: {
      id: true,
      inventoryCode: true,
      status: true,
      service: { select: { name: true } },
      assignments: {
        where: { endedAt: null },
        take: 1,
        select: {
          buyer: {
            select: {
              buyerCode: true,
              user: { select: { id: true, name: true, telegramAccount: { select: { id: true } } } },
            },
          },
        },
      },
    },
  },
};

async function executeReplaceForMatch(adminUser, match, newEmail, credential) {
  if (!EMAIL_RE.test(newEmail)) {
    return { ok: false, text: `❌ Invalid new email address: ${newEmail}` };
  }
  if (match.email.toLowerCase() === newEmail.toLowerCase()) {
    return { ok: false, text: '❌ Old email and new email cannot be the same.' };
  }

  const buyer = match.inventory.assignments[0]?.buyer ?? null;
  try {
    await replaceSetEmail(
      adminUser,
      match.inventory.id,
      match.id,
      { email: newEmail, credential, reason: 'Replaced via Telegram bot' },
      'telegram',
    );
  } catch (e) {
    return { ok: false, text: `❌ Could not replace email: ${e.message || 'Unknown error'}` };
  }

  const buyerLabel = buyer ? `${buyer.user.name} (${buyer.buyerCode})` : 'Unassigned';
  const notifyStatus = !buyer
    ? 'No buyer assigned'
    : buyer.user.telegramAccount
      ? 'Website + Telegram'
      : 'Website (Buyer has not linked Telegram yet)';

  return {
    ok: true,
    text: [
      '✅ Email Replaced',
      '',
      `Buyer: ${buyerLabel}`,
      `Set: ${match.inventory.inventoryCode} (${match.inventory.service.name})`,
      `Old email: ${match.email}`,
      `New email: ${newEmail}`,
      `Password: ${credential ? 'Set' : 'Not set'}`,
      `Notified: ${notifyStatus}`,
    ].join('\n'),
  };
}

async function handleStartCommand(telegramId, argText) {
  adminSessions.delete(telegramId);
  const codeArg = (argText || '').trim().toUpperCase();
  if (codeArg) {
    const linkRow = await prisma.telegramLinkCode.findUnique({
      where: { codeHash: sha256(codeArg) },
    });
    if (!linkRow || linkRow.usedAt || linkRow.expiresAt < new Date()) {
      return {
        text: '❌ Invalid or expired link code.\nGenerate a fresh code from the MailStock website and send /start <CODE>.',
        replyMarkup: null,
      };
    }
    const targetUser = await prisma.user.findUnique({
      where: { id: linkRow.userId },
      include: { buyerProfile: true },
    });
    if (!targetUser || !targetUser.isActive || targetUser.deletedAt) {
      return { text: '❌ Account is inactive or not found.', replyMarkup: null };
    }

    await prisma.$transaction(async (tx) => {
      await tx.telegramLinkCode.update({
        where: { id: linkRow.id },
        data: { usedAt: new Date() },
      });
      await tx.telegramAccount.deleteMany({
        where: { OR: [{ userId: targetUser.id }, { telegramId }] },
      });
      const created = await tx.telegramAccount.create({
        data: { userId: targetUser.id, telegramId },
      });
      await audit(targetUser.id, 'TELEGRAM_LINKED', 'TelegramAccount', created.id, { telegramId }, 'telegram', tx);
    });

    const isAdmin = targetUser.role === 'ADMIN' || targetUser.role === 'SUPER_ADMIN';
    return {
      text: isAdmin ? adminWelcomeText(targetUser) : buyerWelcomeText(targetUser),
      replyMarkup: isAdmin ? ADMIN_KEYBOARD : null,
    };
  }

  const acct = await prisma.telegramAccount.findUnique({
    where: { telegramId },
    include: { user: { include: { buyerProfile: true } } },
  });
  const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
  if (!linkedUser) {
    return {
      text: [
        '👋 Welcome to MailStock Bot!',
        '',
        'Your Telegram is not linked yet:',
        '1. Sign in on the MailStock website',
        '2. Open Settings (Admin) or Notifications (Buyer) → Connect Telegram',
        '3. Tap "Open in Telegram" or send /start <CODE> here',
      ].join('\n'),
      replyMarkup: null,
    };
  }

  const isAdmin = linkedUser.role === 'ADMIN' || linkedUser.role === 'SUPER_ADMIN';
  return {
    text: isAdmin ? adminWelcomeText(linkedUser) : buyerWelcomeText(linkedUser),
    replyMarkup: isAdmin ? ADMIN_KEYBOARD : null,
  };
}

async function handleRepCommand(adminUser, argText) {
  const parsed = parseRepArgs(argText);
  if (!parsed) return { text: REP_FORMAT_HELP, replyMarkup: ADMIN_KEYBOARD };

  const { oldEmail, newEmail, credential } = parsed;
  if (!EMAIL_RE.test(oldEmail) || !EMAIL_RE.test(newEmail)) {
    return { text: `❌ Please enter valid email addresses.\n\n${REP_FORMAT_HELP}`, replyMarkup: ADMIN_KEYBOARD };
  }

  const matches = await prisma.setItem.findMany({
    where: {
      email: { equals: oldEmail, mode: 'insensitive' },
      inventory: { deletedAt: null },
    },
    include: ITEM_WITH_BUYER_INCLUDE,
  });

  if (matches.length === 0) {
    return { text: `❌ Email not found in any active set: ${oldEmail}`, replyMarkup: ADMIN_KEYBOARD };
  }
  if (matches.length > 1) {
    const buttons = matches.slice(0, 8).map((m) => {
      const b = m.inventory.assignments[0]?.buyer;
      const buyerTxt = b ? b.user.name : 'Unassigned';
      return [{ text: `🔄 ${m.inventory.inventoryCode} (${m.inventory.service.name}) · ${buyerTxt}`, callback_data: `rep:${m.id}` }];
    });
    return {
      text: `⚠️ ${oldEmail} exists in ${matches.length} sets. Tap which one to replace:`,
      replyMarkup: { inline_keyboard: buttons },
    };
  }

  const res = await executeReplaceForMatch(adminUser, matches[0], newEmail, credential);
  return { text: res.text, replyMarkup: ADMIN_KEYBOARD };
}

async function handleSearchQuery(argText) {
  const query = (argText || '').trim();
  if (!query) return { text: SEARCH_FORMAT_HELP, replyMarkup: ADMIN_KEYBOARD };

  let matches = await prisma.setItem.findMany({
    where: { email: { equals: query, mode: 'insensitive' }, inventory: { deletedAt: null } },
    include: ITEM_WITH_BUYER_INCLUDE,
    take: 10,
  });

  if (matches.length === 0) {
    matches = await prisma.setItem.findMany({
      where: { email: { contains: query, mode: 'insensitive' }, inventory: { deletedAt: null } },
      include: ITEM_WITH_BUYER_INCLUDE,
      orderBy: { email: 'asc' },
      take: 10,
    });
  }

  if (matches.length === 0) {
    return { text: `🔍 No email found matching: ${query}`, replyMarkup: ADMIN_KEYBOARD };
  }

  const blocks = matches.map((m) => {
    const buyer = m.inventory.assignments[0]?.buyer;
    const buyerName = buyer ? `${buyer.user.name} (${buyer.buyerCode})` : 'Unassigned';
    return [
      `Email: ${m.email}`,
      `Buyer: ${buyerName}`,
      `Set: ${m.inventory.inventoryCode} (${m.inventory.service.name})`,
      `Status: ${m.status}`,
    ].join('\n');
  });

  const buttons = matches.slice(0, 6).map((m) => [
    { text: `🔄 Replace ${m.email}`, callback_data: `rep:${m.id}` },
  ]);

  const header = matches.length === 1 ? '🔍 Email Found:' : `🔍 Found ${matches.length} matching emails:`;
  return {
    text: `${header}\n\n${blocks.join('\n\n')}`,
    replyMarkup: { inline_keyboard: buttons },
  };
}

async function handlePendingIssuesList() {
  const rows = await prisma.setItem.findMany({
    where: {
      status: { in: ['HOLD', 'WIPED', 'REMOVED'] },
      inventory: { deletedAt: null },
    },
    orderBy: [{ statusUpdatedAt: 'desc' }, { createdAt: 'desc' }],
    take: 10,
    include: {
      ...ITEM_WITH_BUYER_INCLUDE,
      reportedByBuyer: { select: { buyerCode: true, user: { select: { name: true } } } },
    },
  });

  if (rows.length === 0) {
    return {
      text: '✅ No emails currently in Hold, Wipe, or Remove.',
      replyMarkup: ADMIN_KEYBOARD,
    };
  }

  const lines = rows.map((r, idx) => {
    const b = r.reportedByBuyer || r.inventory.assignments[0]?.buyer;
    const buyerTxt = b ? `${b.user.name} (${b.buyerCode})` : 'Unassigned';
    return `${idx + 1}. [${r.status}] ${r.email}\n   ${buyerTxt} · ${r.inventory.inventoryCode} (${r.inventory.service.name})`;
  });

  const buttons = rows.map((r) => [
    { text: `🔄 Replace ${r.email}`, callback_data: `rep:${r.id}` },
  ]);

  return {
    text: `📋 Reported Emails (tap any email below to replace it):\n\n${lines.join('\n\n')}`,
    replyMarkup: { inline_keyboard: buttons },
  };
}

async function promptNewEmailForItem(telegramId, item) {
  const buyer = item.inventory.assignments[0]?.buyer;
  const buyerLabel = buyer ? `${buyer.user.name} (${buyer.buyerCode})` : 'Unassigned';
  setSession(telegramId, { mode: 'AWAIT_NEW_EMAIL', itemId: item.id, oldEmail: item.email });
  return {
    text: [
      `🔄 Replacing: ${item.email}`,
      `Buyer: ${buyerLabel} · ${item.inventory.inventoryCode} (${item.inventory.service.name})`,
      '',
      'Send the NEW email now:',
      '• new@email.com',
      '• new@email.com password123 (with optional password)',
    ].join('\n'),
    replyMarkup: CANCEL_INLINE,
  };
}

async function handleAdminPlainText(telegramId, adminUser, text) {
  // 1. Bottom keyboard buttons always take priority and reset any stale prompt
  if (text === BTN_ISSUES || text.toLowerCase() === 'issues') {
    adminSessions.delete(telegramId);
    return handlePendingIssuesList();
  }
  if (text === BTN_SEARCH) {
    setSession(telegramId, { mode: 'AWAIT_SEARCH' });
    return {
      text: '🔍 Send the email (or part of an email) to check Buyer & Set:',
      replyMarkup: CANCEL_INLINE,
    };
  }
  if (text === BTN_REPLACE) {
    setSession(telegramId, { mode: 'AWAIT_OLD_EMAIL' });
    return {
      text: [
        '🔄 Send the OLD email to replace:',
        '(Tip: you can also paste "old@mail.com new@mail.com" together anytime!)',
      ].join('\n'),
      replyMarkup: CANCEL_INLINE,
    };
  }

  // 2. Active step-by-step prompt
  const session = getSession(telegramId);
  if (session?.mode === 'AWAIT_SEARCH') {
    adminSessions.delete(telegramId);
    return handleSearchQuery(text);
  }

  if (session?.mode === 'AWAIT_OLD_EMAIL') {
    const maybeBoth = parseRepArgs(text);
    if (maybeBoth && EMAIL_RE.test(maybeBoth.oldEmail) && EMAIL_RE.test(maybeBoth.newEmail)) {
      adminSessions.delete(telegramId);
      return handleRepCommand(adminUser, text);
    }
    const oldCandidate = text.trim();
    if (!EMAIL_RE.test(oldCandidate)) {
      return {
        text: '❌ Please send a valid email address (e.g. user@domain.com), or tap Cancel.',
        replyMarkup: CANCEL_INLINE,
      };
    }
    const matches = await prisma.setItem.findMany({
      where: { email: { equals: oldCandidate, mode: 'insensitive' }, inventory: { deletedAt: null } },
      include: ITEM_WITH_BUYER_INCLUDE,
    });
    if (matches.length === 0) {
      return {
        text: `❌ Email not found in any set: ${oldCandidate}\nSend another email or tap Cancel.`,
        replyMarkup: CANCEL_INLINE,
      };
    }
    if (matches.length > 1) {
      adminSessions.delete(telegramId);
      const buttons = matches.slice(0, 8).map((m) => {
        const b = m.inventory.assignments[0]?.buyer;
        return [{ text: `🔄 ${m.inventory.inventoryCode} (${m.inventory.service.name}) · ${b ? b.user.name : 'Unassigned'}`, callback_data: `rep:${m.id}` }];
      });
      return {
        text: `⚠️ Found ${oldCandidate} in ${matches.length} sets. Tap which one to replace:`,
        replyMarkup: { inline_keyboard: buttons },
      };
    }
    return promptNewEmailForItem(telegramId, matches[0]);
  }

  if (session?.mode === 'AWAIT_NEW_EMAIL') {
    // Handle if admin pasted "old@x.com new@x.com [pass]" even though oldEmail was already chosen
    const maybePair = parseRepArgs(text);
    let newEmail = '';
    let credential;
    if (
      maybePair &&
      EMAIL_RE.test(maybePair.oldEmail) &&
      EMAIL_RE.test(maybePair.newEmail) &&
      maybePair.oldEmail.toLowerCase() !== maybePair.newEmail.toLowerCase()
    ) {
      if (maybePair.oldEmail.toLowerCase() !== session.oldEmail.toLowerCase()) {
        adminSessions.delete(telegramId);
        return handleRepCommand(adminUser, text);
      }
      newEmail = maybePair.newEmail;
      credential = maybePair.credential;
    } else {
      const parsed = parseSingleEmailAndPass(text);
      newEmail = parsed?.email || '';
      credential = parsed?.credential;
    }

    if (!EMAIL_RE.test(newEmail)) {
      return {
        text: `❌ "${newEmail}" is not a valid email.\nSend "new@email.com" (or "new@email.com password123"), or tap Cancel.`,
        replyMarkup: CANCEL_INLINE,
      };
    }

    const item = await prisma.setItem.findFirst({
      where: { id: session.itemId, inventory: { deletedAt: null } },
      include: ITEM_WITH_BUYER_INCLUDE,
    });
    adminSessions.delete(telegramId);
    if (!item) {
      return { text: '❌ That email/set no longer exists.', replyMarkup: ADMIN_KEYBOARD };
    }
    const res = await executeReplaceForMatch(adminUser, item, newEmail, credential);
    return { text: res.text, replyMarkup: ADMIN_KEYBOARD };
  }

  // 3. No active session -> Smart Auto-Detect!
  //    - 2 valid emails ("old@x.com new@x.com [optionalPass]") -> instant Replace!
  //    - 1 email (or partial query) -> instant Search + [🔄 Replace] button!
  const maybeRep = parseRepArgs(text);
  if (maybeRep && EMAIL_RE.test(maybeRep.oldEmail) && EMAIL_RE.test(maybeRep.newEmail)) {
    return handleRepCommand(adminUser, text);
  }
  if (maybeRep && EMAIL_RE.test(maybeRep.oldEmail) && !EMAIL_RE.test(maybeRep.newEmail)) {
    return {
      text: [
        `⚠️ Looks like you sent 1 email ("${maybeRep.oldEmail}") plus extra text without a second email.`,
        '',
        '• To search: send just the email',
        '• To replace: send "old@mail.com new@mail.com" (or tap 🔄 Replace below)',
      ].join('\n'),
      replyMarkup: ADMIN_KEYBOARD,
    };
  }

  return handleSearchQuery(text);
}

/**
 * Process an incoming Telegram message object and return the reply string (also sending it to chat.id).
 */
export async function handleTelegramMessage(msg, { sendReply = true } = {}) {
  const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
  const chatId = msg?.chat?.id;
  if (!text || chatId === undefined || chatId === null) return null;

  const telegramId = String(msg.from?.id ?? chatId);
  let out = null;

  if (text.startsWith('/')) {
    const cmdMatch = text.match(/^\/([a-zA-Z0-9_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/);
    if (!cmdMatch) return null;
    const cmd = cmdMatch[1].toLowerCase();
    const argText = (cmdMatch[2] || '').trim();

    if (cmd === 'start' || cmd === 'help' || cmd === 'menu') {
      out = await handleStartCommand(telegramId, cmd === 'start' ? argText : '');
    } else if (cmd === 'cancel') {
      adminSessions.delete(telegramId);
      out = { text: '✖ Cancelled.', replyMarkup: ADMIN_KEYBOARD };
    } else if (cmd === 'rep' || cmd === 'replace' || cmd === 'search' || cmd === 'issues') {
      adminSessions.delete(telegramId);
      const acct = await prisma.telegramAccount.findUnique({ where: { telegramId }, include: { user: true } });
      const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
      if (!linkedUser) {
        out = { text: '🔒 Unauthorized. Link your Admin account from Website → Settings → Telegram Bot first.' };
      } else if (linkedUser.role !== 'ADMIN' && linkedUser.role !== 'SUPER_ADMIN') {
        out = { text: '🔒 Admin access required for this command.' };
      } else if (cmd === 'search') {
        out = await handleSearchQuery(argText);
      } else if (cmd === 'issues') {
        out = await handlePendingIssuesList();
      } else {
        out = await handleRepCommand(linkedUser, argText);
      }
    } else {
      out = { text: 'Just paste an email to search, paste "old@mail.com new@mail.com" to replace, or use the buttons below!' };
    }
  } else {
    const acct = await prisma.telegramAccount.findUnique({ where: { telegramId }, include: { user: true } });
    const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
    if (!linkedUser) {
      out = { text: '🔒 Link your account first from the MailStock website (Settings or Notifications → Connect Telegram).' };
    } else if (linkedUser.role !== 'ADMIN' && linkedUser.role !== 'SUPER_ADMIN') {
      out = { text: '✅ Your Telegram is connected! You will automatically receive email replacement updates here.' };
    } else {
      out = await handleAdminPlainText(telegramId, linkedUser, text);
    }
  }

  if (out?.text && sendReply) {
    try {
      await sendChatMessage(chatId, out.text, { replyMarkup: out.replyMarkup ?? null });
    } catch (e) {
      console.error('[telegram] failed to send reply:', e.message);
    }
  }
  return out?.text ?? null;
}

/** Process an inline button tap (callback_query) such as [🔄 Replace <email>] or [✖ Cancel]. */
export async function handleTelegramCallback(cb, { sendReply = true } = {}) {
  const data = typeof cb?.data === 'string' ? cb.data : '';
  const chatId = cb?.message?.chat?.id;
  const telegramId = String(cb?.from?.id ?? chatId ?? '');
  if (!data || chatId === undefined || chatId === null) return null;

  const { token } = await resolveBotToken();
  if (token && cb.id && sendReply) {
    transport(token, 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  }

  const acct = await prisma.telegramAccount.findUnique({ where: { telegramId }, include: { user: true } });
  const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
  if (!linkedUser || (linkedUser.role !== 'ADMIN' && linkedUser.role !== 'SUPER_ADMIN')) {
    const msg = '🔒 Admin access required.';
    if (sendReply) await sendChatMessage(chatId, msg).catch(() => {});
    return msg;
  }

  let out = null;
  if (data === 'cancel') {
    adminSessions.delete(telegramId);
    out = { text: '✖ Cancelled.', replyMarkup: ADMIN_KEYBOARD };
  } else if (data.startsWith('rep:')) {
    const itemId = data.slice(4).trim();
    const item = await prisma.setItem.findFirst({
      where: { id: itemId, inventory: { deletedAt: null } },
      include: ITEM_WITH_BUYER_INCLUDE,
    });
    if (!item) {
      out = { text: '❌ That email/set was not found or was deleted.', replyMarkup: ADMIN_KEYBOARD };
    } else {
      out = await promptNewEmailForItem(telegramId, item);
    }
  }

  if (out?.text && sendReply) {
    try {
      await sendChatMessage(chatId, out.text, { replyMarkup: out.replyMarkup ?? null });
    } catch (e) {
      console.error('[telegram] failed to send callback reply:', e.message);
    }
  }
  return out?.text ?? null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runPollingLoop(gen) {
  let offset = 0;
  let webhookCleared = false;
  let activeTokenHash = null;

  while (gen === pollGeneration) {
    const { token } = await resolveBotToken();
    if (!token) {
      await sleep(10_000);
      continue;
    }

    const th = sha256(token);
    if (th !== activeTokenHash) {
      activeTokenHash = th;
      webhookCleared = false;
      offset = 0;
    }

    if (!webhookCleared) {
      try {
        await transport(token, 'deleteWebhook', { drop_pending_updates: false });
        await transport(token, 'setMyCommands', {
          commands: [
            { command: 'start', description: 'Show quick action buttons' },
            { command: 'issues', description: 'View Hold / Wipe / Remove emails to replace' },
            { command: 'cancel', description: 'Cancel current prompt' },
          ],
        }).catch(() => {});
        const me = await getBotProfile(token);
        console.log(`[telegram] Bot polling active${me?.username ? ` as @${me.username}` : ''}`);
      } catch (e) {
        console.warn('[telegram] Bot init warning:', e.message);
      }
      webhookCleared = true;
    }

    const controller = new AbortController();
    pollAbort = controller;
    try {
      const updates = await transport(
        token,
        'getUpdates',
        { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
        controller.signal,
      );
      if (gen !== pollGeneration) break;
      if (Array.isArray(updates)) {
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          if (u.message) {
            await handleTelegramMessage(u.message, { sendReply: true });
          } else if (u.callback_query) {
            await handleTelegramCallback(u.callback_query, { sendReply: true });
          }
        }
      }
    } catch (e) {
      if (controller.signal.aborted || gen !== pollGeneration) break;
      if (e.telegramCode === 409) {
        await sleep(5_000);
      } else if (e.telegramCode === 401 || e.telegramCode === 404) {
        console.error('[telegram] Bot token unauthorized:', e.message);
        await sleep(30_000);
      } else {
        await sleep(4_000);
      }
    } finally {
      if (pollAbort === controller) pollAbort = null;
    }
  }
}

export function startTelegramBot() {
  if (config.isTest) return;
  stopTelegramBot();
  const gen = ++pollGeneration;
  runPollingLoop(gen).catch((e) => console.error('[telegram] loop crashed:', e.message));
  retryTimer = setInterval(() => {
    flushPendingTelegramNotifications().catch(() => {});
  }, 60_000);
  retryTimer.unref?.();
}

export function stopTelegramBot() {
  pollGeneration += 1;
  if (pollAbort) {
    pollAbort.abort();
    pollAbort = null;
  }
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
}

export function restartTelegramBot() {
  stopTelegramBot();
  startTelegramBot();
}
