# MailStock — Subscription & Email Inventory Management

Manage authorized digital subscription inventory, buyers, assignments, renewals and payments.
Stack: React + Vite + Tailwind (client) · Node/Express (server) · PostgreSQL + Prisma · JWT + bcrypt · Vitest.

> Status: **Phase 1 complete** (vertical slice). See [PROGRESS.md](PROGRESS.md) for exactly what works and what is pending.

## Setup

Prerequisites: Node 20+, PostgreSQL 16 (via Docker Compose or local).

```bash
# 1. Database (Docker)
docker compose up -d
#    ...or use any local PostgreSQL and point DATABASE_URL at it.

# 2. Server
cd server
cp .env.example .env        # then fill in secrets (generation commands are in the file)
npm install
npx prisma migrate deploy   # applies migrations incl. partial unique indexes & CHECK constraints
npm run seed                # re-runnable; WIPES ALL DATA and recreates demo data
npm run dev                 # http://localhost:4000/api/v1/health

# 3. Client
cd ../client
npm install
npm run dev                 # http://localhost:5173 (proxies /api to :4000)
```

Seed prints demo logins: `superadmin`, `admin1`, `admin2`, `buyer1..buyer5`. Passwords come from the `SEED_*_PASSWORD` values in `server/.env`.
Note: dotenv treats `#` as a comment start, so avoid `#` in env values unless quoted.

## Tests

Tests run against a **separate** database (`mailstock_test`), which they truncate.

```bash
# create server/.env.test as a copy of .env with DATABASE_URL pointing to .../mailstock_test
cd server && npm test
```
The runner refuses to run if `DATABASE_URL` does not contain `mailstock_test`.

## Architecture

```
server/src
  routes/        URL → middleware chain → controller
  controllers/   thin HTTP handlers
  services/      business logic (transactions, locking)
  middleware/    auth, RBAC, buyer scoping, validation, rate limiting, errors
  lib/           config, crypto (AES-256-GCM), dates (IST), audit, renewal rules
  jobs/          node-cron jobs (Phase 4)
server/prisma    schema.prisma, migrations (with hand-written constraints), seed.js
client/src       pages, components, API client with refresh-token handling
```

Key conventions: money is `Decimal(12,2)` (INR); timestamps UTC, renewal dates are IST calendar dates; REST under `/api/v1`; errors as `{ error: { code, message, details } }`; list endpoints return `{ items, page, limit, total }`.

### Integrity guarantees (enforced in the database, not just code)
- One active assignment per inventory item (partial unique index).
- One ACTIVE payment allocation per assignment (partial unique index) — a set can't be in two submitted payments.
- Deferred constraint trigger: allocations must sum to the payment amount at commit.
- CHECK constraints for positive amounts; wiped items cannot keep a credential.
- Verify/reject lock the payment row (`FOR UPDATE`) and are idempotent; assignment locks use `FOR UPDATE` too.
- Payment submission requires an `idempotencyKey` (unique per buyer).

### Security notes
- Credentials encrypted with AES-256-GCM (random IV, auth tag stored); never in list/detail/log responses; reveal is an explicit audited call.
- Buyer endpoints live under `/me` and are always scoped by the authenticated buyer's id.
- Login rate limit + account lock after 5 failures (15 min). Logout bumps `tokenVersion`, invalidating all tokens.
- Access token 15 min, refresh token 7 days. Tokens are kept in `localStorage` (simple; httpOnly cookies would be a hardening step).
