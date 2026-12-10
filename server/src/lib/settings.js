import { prisma } from './prisma.js';

export const DEFAULT_SETTINGS = {
  graceDays: 3,
  reminderSchedule: [-3, -1, 0, 1, 3], // days relative to renewal date
  lowStockThreshold: 5,
  paymentWindowDays: 7, // how many days before renewal a buyer may pay the next period
};

export async function getSetting(key, tx = prisma) {
  const row = await tx.setting.findUnique({ where: { key } });
  return row ? row.value : DEFAULT_SETTINGS[key];
}
