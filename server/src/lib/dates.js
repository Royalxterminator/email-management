// All "calendar date" logic is evaluated in Asia/Kolkata. Dates are passed around as 'YYYY-MM-DD'.
const TZ = 'Asia/Kolkata';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export function istDateString(d = new Date()) {
  return fmt.format(d); // en-CA => YYYY-MM-DD
}
export const todayIST = () => istDateString(new Date());

/** 'YYYY-MM-DD' -> Date at UTC midnight (what Prisma @db.Date expects). */
export const toDateOnly = (s) => new Date(`${s}T00:00:00.000Z`);
export const fromDateOnly = (d) => (d ? d.toISOString().slice(0, 10) : null);

export function addDays(dateStr, n) {
  const d = toDateOnly(dateStr);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function diffDays(a, b) {
  return Math.round((toDateOnly(a) - toDateOnly(b)) / 86400000);
}
