import bcrypt from 'bcryptjs';
import { createApp } from './app.js';
import { config } from './lib/config.js';
import { prisma } from './lib/prisma.js';
import { startTelegramBot, stopTelegramBot } from './services/telegramService.js';

/** First-boot safety net for fresh Railway PostgreSQL: creates initial admin only if User table is empty. */
async function bootstrapIfEmpty() {
  const count = await prisma.user.count();
  if (count > 0) return;
  const pw = process.env.SEED_ADMIN_PASSWORD;
  if (!pw) {
    console.warn('[bootstrap] Database has 0 users and SEED_ADMIN_PASSWORD is not set.');
    return;
  }
  await prisma.user.create({
    data: { username: 'admin', name: 'Admin', role: 'ADMIN', passwordHash: bcrypt.hashSync(pw, 12) },
  });
  await prisma.setting.createMany({
    skipDuplicates: true,
    data: [
      { key: 'graceDays', value: 3 },
      { key: 'reminderSchedule', value: [-3, -1, 0, 1, 3] },
      { key: 'lowStockThreshold', value: 5 },
      { key: 'paymentWindowDays', value: 7 },
    ],
  });
  console.log('[bootstrap] Created initial admin account (username: admin).');
}

const app = createApp();
bootstrapIfEmpty()
  .catch((e) => console.error('[bootstrap] failed:', e.message))
  .finally(() => {
    const server = app.listen(config.port, () => {
      console.log(`MailStock API listening on :${config.port}`);
      startTelegramBot();
    });
    const stop = async () => {
      stopTelegramBot();
      server.close();
      await prisma.$disconnect();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
