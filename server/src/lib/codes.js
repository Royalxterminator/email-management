/** Sequential human-readable codes, race-safe via a transaction-scoped advisory lock. */
export async function nextCode(tx, name, prefix, width, counter) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${name}))`;
  const n = (await counter()) + 1;
  return `${prefix}${String(n).padStart(width, '0')}`;
}
