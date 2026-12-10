// JSON-safe helpers: Decimal -> string already via toJSON; keep dates as ISO.
export const safeUser = (u) =>
  u && {
    id: u.id, username: u.username, name: u.name, role: u.role,
    mustChangePassword: u.mustChangePassword, isActive: u.isActive,
    buyerCode: u.buyerProfile?.buyerCode ?? null, buyerId: u.buyerProfile?.id ?? null,
  };
