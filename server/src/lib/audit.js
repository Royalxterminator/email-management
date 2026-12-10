import { prisma } from './prisma.js';

/** Writes an audit entry. Pass `tx` to make it part of a transaction. Never put secrets in metadata. */
export function audit(actorId, action, entityType, entityId, metadata, ip, tx = prisma) {
  return tx.auditLog.create({
    data: { actorId: actorId ?? null, action, entityType, entityId, metadata: metadata ?? undefined, ip: ip ?? null },
  });
}
