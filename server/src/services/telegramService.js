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
const REMOVE_KEYBOARD = { remove_keyboard: true };

export const REP_FORMAT_HELP = [
  '📋 Replacement Format (send in 1 message — typing /rep is optional):',
  '',
  'Without password:',
  'old@email.com new@email.com',
  '',
  'With optional password:',
  'old@email.com new@email.com password123',
  'or',
  'old@email.com new@email.com,password123',
].join('\n');

export const SEARCH_FORMAT_HELP = [
  '🔍 Search Format (send in 1 message — typing /search is optional):',
  'email@domain.com',
].join('\n');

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

async function sendChatMessage(chatId, text, { tokenOverride = null, replyMarkup = REMOVE_KEYBOARD } = {}) {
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

async function deliverNotificationRow(notif, telegramId, token) {
  try {
    await sendChatMessage(telegramId, notif.body, { tokenOverride: token, replyMarkup: null });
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
export async function sendTelegramToUser(userId, title, text) {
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
    return await deliverNotificationRow(notif, acct.telegramId, token);
  } catch (e) {
    return { sent: false, error: e.message };
  }
}

/** Notify all active linked admins on Telegram (best-effort, non-blocking). */
export async function sendTelegramToAdmins(title, text) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, isActive: true, deletedAt: null, telegramAccount: { isNot: null } },
      select: { id: true },
    });
    await Promise.all(admins.map((a) => sendTelegramToUser(a.id, title, text)));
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

/** Parse two-email replacement: "old@x.com new@x.com [pass]" (supports space, newline, comma, colon). */
export function parseRepArgs(rawArgs) {
  const trimmed = (rawArgs || '').trim();
  if (!trimmed) return null;
  const first = trimmed.match(/^(\S+)[\s,]+([\s\S]+)$/);
  if (!first) return null;

  const oldEmail = first[1].replace(/[,:]+$/, '').trim();
  const rest = first[2].replace(/^->\s*/, '').trim();
  if (!rest) return null;

  let newEmail = '';
  let credential = '';

  const spaced = rest.match(/^(\S+)\s+([\s\S]+)$/);
  if (spaced) {
    newEmail = spaced[1].replace(/[,:]+$/, '').trim();
    credential = spaced[2].trim();
  } else {
    const sepIdx = rest.search(/[,:]/);
    if (sepIdx !== -1) {
      newEmail = rest.slice(0, sepIdx).trim();
      credential = rest.slice(sepIdx + 1).trim();
    } else {
      newEmail = rest;
    }
  }

  if (!oldEmail || !newEmail) return null;
  return { oldEmail, newEmail, credential: credential || undefined };
}

function adminWelcomeText(user) {
  return [
    `✅ Linked as Admin (${user.name} · @${user.username})`,
    '',
    'Send everything in 1 single message (no need to type /rep or /search):',
    '',
    '🔄 Replace:',
    'old@email.com new@email.com',
    'old@email.com new@email.com password123',
    '',
    '🔍 Search:',
    'any@email.com',
    '',
    '(/rep, /r, /search, /s also work if you prefer commands)',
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

async function handleStartCommand(telegramId, argText) {
  const codeArg = (argText || '').trim().toUpperCase();
  if (codeArg) {
    const linkRow = await prisma.telegramLinkCode.findUnique({
      where: { codeHash: sha256(codeArg) },
    });
    if (!linkRow || linkRow.usedAt || linkRow.expiresAt < new Date()) {
      return '❌ Invalid or expired link code.\nGenerate a fresh code from the MailStock website and send /start <CODE>.';
    }
    const targetUser = await prisma.user.findUnique({
      where: { id: linkRow.userId },
      include: { buyerProfile: true },
    });
    if (!targetUser || !targetUser.isActive || targetUser.deletedAt) {
      return '❌ Account is inactive or not found.';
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

    return targetUser.role === 'ADMIN' || targetUser.role === 'SUPER_ADMIN'
      ? adminWelcomeText(targetUser)
      : buyerWelcomeText(targetUser);
  }

  const acct = await prisma.telegramAccount.findUnique({
    where: { telegramId },
    include: { user: { include: { buyerProfile: true } } },
  });
  const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
  if (!linkedUser) {
    return [
      '👋 Welcome to MailStock Bot!',
      '',
      'Your Telegram is not linked yet:',
      '1. Sign in on the MailStock website',
      '2. Open Settings (Admin) or Notifications (Buyer) → Connect Telegram',
      '3. Tap "Open in Telegram" or send /start <CODE> here',
    ].join('\n');
  }

  return linkedUser.role === 'ADMIN' || linkedUser.role === 'SUPER_ADMIN'
    ? adminWelcomeText(linkedUser)
    : buyerWelcomeText(linkedUser);
}

async function handleRepCommand(adminUser, argText) {
  const parsed = parseRepArgs(argText);
  if (!parsed) return REP_FORMAT_HELP;

  const { oldEmail, newEmail, credential } = parsed;
  if (!EMAIL_RE.test(oldEmail) || !EMAIL_RE.test(newEmail)) {
    return `❌ Please enter valid email addresses.\n\n${REP_FORMAT_HELP}`;
  }
  if (oldEmail.toLowerCase() === newEmail.toLowerCase()) {
    return '❌ Old email and new email cannot be the same.';
  }

  const matches = await prisma.setItem.findMany({
    where: {
      email: { equals: oldEmail, mode: 'insensitive' },
      inventory: { deletedAt: null },
    },
    include: {
      inventory: {
        select: {
          id: true,
          inventoryCode: true,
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
    },
  });

  if (matches.length === 0) {
    return `❌ Email not found in any active set: ${oldEmail}`;
  }
  if (matches.length > 1) {
    const lines = matches.map((m) => {
      const b = m.inventory.assignments[0]?.buyer;
      const buyerTxt = b ? `${b.user.name} (${b.buyerCode})` : 'Unassigned';
      return `• ${m.inventory.inventoryCode} (${m.inventory.service.name}) — ${buyerTxt}`;
    });
    return [
      `⚠️ ${oldEmail} exists in multiple services. Please replace it from the website for the specific set:`,
      ...lines,
    ].join('\n');
  }

  const match = matches[0];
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
    return `❌ Could not replace email: ${e.message || 'Unknown error'}`;
  }

  const buyerLabel = buyer ? `${buyer.user.name} (${buyer.buyerCode})` : 'Unassigned';
  const notifyStatus = !buyer
    ? 'No buyer assigned'
    : buyer.user.telegramAccount
      ? 'Website + Telegram'
      : 'Website (Buyer has not linked Telegram yet)';

  return [
    '✅ Email Replaced',
    '',
    `Buyer: ${buyerLabel}`,
    `Set: ${match.inventory.inventoryCode} (${match.inventory.service.name})`,
    `Old email: ${match.email}`,
    `New email: ${newEmail}`,
    `Password: ${credential ? 'Set' : 'Not set'}`,
    `Notified: ${notifyStatus}`,
  ].join('\n');
}

async function handleSearchCommand(argText) {
  const query = (argText || '').trim();
  if (!query) return SEARCH_FORMAT_HELP;

  const includeShape = {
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
            buyer: { select: { buyerCode: true, user: { select: { name: true } } } },
          },
        },
      },
    },
  };

  let matches = await prisma.setItem.findMany({
    where: { email: { equals: query, mode: 'insensitive' }, inventory: { deletedAt: null } },
    include: includeShape,
    take: 10,
  });

  if (matches.length === 0) {
    matches = await prisma.setItem.findMany({
      where: { email: { contains: query, mode: 'insensitive' }, inventory: { deletedAt: null } },
      include: includeShape,
      orderBy: { email: 'asc' },
      take: 10,
    });
  }

  if (matches.length === 0) {
    return `🔍 No email found matching: ${query}`;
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

  const header = matches.length === 1 ? '🔍 Email Found:' : `🔍 Found ${matches.length} matching emails:`;
  return `${header}\n\n${blocks.join('\n\n')}`;
}

/**
 * Single-message plain text handler for Admin (no /rep or /search required):
 * - "old@email.com new@email.com [password]" -> Replace in 1 message
 * - "any@email.com" -> Search in 1 message
 */
async function handleAdminDirectMessage(adminUser, text) {
  const parsed = parseRepArgs(text);
  if (parsed && EMAIL_RE.test(parsed.oldEmail) && EMAIL_RE.test(parsed.newEmail)) {
    return handleRepCommand(adminUser, text);
  }
  if (parsed && EMAIL_RE.test(parsed.oldEmail) && !EMAIL_RE.test(parsed.newEmail)) {
    return `❌ Invalid second email "${parsed.newEmail}".\n\n${REP_FORMAT_HELP}`;
  }
  return handleSearchCommand(text);
}

/**
 * Process an incoming Telegram message object and return the reply string (also sending it to chat.id).
 */
export async function handleTelegramMessage(msg, { sendReply = true } = {}) {
  const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
  const chatId = msg?.chat?.id;
  if (!text || chatId === undefined || chatId === null) return null;

  const telegramId = String(msg.from?.id ?? chatId);
  let reply = null;

  if (text.startsWith('/')) {
    const cmdMatch = text.match(/^\/([a-zA-Z0-9_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/);
    if (!cmdMatch) return null;
    const cmd = cmdMatch[1].toLowerCase();
    const argText = (cmdMatch[2] || '').trim();

    if (cmd === 'start' || cmd === 'help') {
      reply = await handleStartCommand(telegramId, cmd === 'start' ? argText : '');
    } else if (cmd === 'rep' || cmd === 'r' || cmd === 'replace' || cmd === 'search' || cmd === 's') {
      const acct = await prisma.telegramAccount.findUnique({ where: { telegramId }, include: { user: true } });
      const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
      if (!linkedUser) {
        reply = '🔒 Unauthorized. Link your Admin account from Website → Settings → Telegram Bot first.';
      } else if (linkedUser.role !== 'ADMIN' && linkedUser.role !== 'SUPER_ADMIN') {
        reply = '🔒 Admin access required for this command.';
      } else if (cmd === 'search' || cmd === 's') {
        reply = await handleSearchCommand(argText);
      } else {
        reply = await handleRepCommand(linkedUser, argText);
      }
    } else {
      reply = `${REP_FORMAT_HELP}\n\n${SEARCH_FORMAT_HELP}`;
    }
  } else {
    const acct = await prisma.telegramAccount.findUnique({ where: { telegramId }, include: { user: true } });
    const linkedUser = acct?.user && acct.user.isActive && !acct.user.deletedAt ? acct.user : null;
    if (!linkedUser) {
      reply = '🔒 Link your account first from the MailStock website (Settings or Notifications → Connect Telegram).';
    } else if (linkedUser.role !== 'ADMIN' && linkedUser.role !== 'SUPER_ADMIN') {
      reply = '✅ Your Telegram is connected! You will automatically receive email replacement updates here.';
    } else {
      reply = await handleAdminDirectMessage(linkedUser, text);
    }
  }

  if (reply && sendReply) {
    try {
      await sendChatMessage(chatId, reply, { replyMarkup: REMOVE_KEYBOARD });
    } catch (e) {
      console.error('[telegram] failed to send reply:', e.message);
    }
  }
  return reply;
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
            { command: 'rep', description: 'Show 1-line replace format' },
            { command: 'search', description: 'Show search format' },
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
        { offset, timeout: 25, allowed_updates: ['message'] },
        controller.signal,
      );
      if (gen !== pollGeneration) break;
      if (Array.isArray(updates)) {
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1);
          if (u.message) {
            await handleTelegramMessage(u.message, { sendReply: true });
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
