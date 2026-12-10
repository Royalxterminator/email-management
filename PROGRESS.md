# PROGRESS

## Phase 1 — foundation + vertical slice  ✅ (see caveats)

### Works (covered by 24 automated tests unless noted)
- Project layout, Prisma schema for **all** models in the spec, init migration with partial unique indexes, CHECK constraints and a deferred allocation-sum trigger.
- Auth: login, refresh, logout (token invalidation), change password, forced change for temporary passwords, lockout after 5 failures, login audit, rate limiting (disabled under test).
- RBAC (Super Admin / Admin / Buyer) and backend buyer scoping under `/me`.
- Inventory: create (encrypted credential), list/search/filter/paginate, detail with movement history, assign (row-locked; race tested), audited credential reveal (admin + owning buyer).
- Buyers: create (auto `BUY###`, temp password), list, get. Services: list/create.
- Payments: buyer submits one payment for one or many sets (idempotency key, allocation lock, amount = sum), admin verify (idempotent, concurrency-tested, creates SubscriptionPeriod, advances renewal), admin reject (releases allocations), audit entries, in-app notifications.
- Renewal rules (first payment covers initial period; later payments extend from the current renewal date; grace period) — unit tested.
- Admin dashboard stats from real queries (inventory by status, buyers, revenue, today's sales, pending, overdue, upcoming renewals, monthly revenue, recent activity).
- Frontend: login, forced password change, dark/light theme, admin Dashboard / Inventory / Buyers / Payments, buyer Overview / My Sets & Pay / Payment History / Notifications. Loading, error and empty states; toasts; confirmation modals.
- Seed (re-runnable): 1 super admin, 2 admins, 5 buyers, 4 services, 16 inventory items (8 assigned with varied renewal dates).

### Partial
- Seed is a **Phase 1 subset**: no payment history, no hold/wiped/issue items, no multi-month data (charts will be empty until payments are verified). Full seed due before Phase 6.
- Dashboard: no global Ctrl+K search yet; no "pending payment" / renewal alert panels beyond counts.
- Docker Compose file is provided but was **not run** here (Docker daemon was offline); development used a local PostgreSQL 16 instead.
- Data isolation tests cover payments, sets and credentials; broader coverage comes with later endpoints.

### Missing (later phases)
- Phase 2: super-admin admin management, buyer edit/disable/reset, CSV import/export, status changes, wipe, hold/issue stock movement, replacement workflow, audit log viewer, buyer profile page.
- Phase 3: proof upload, financial reports, per-buyer reports/CSV.
- Phase 4: reminders, cron scheduler, ReminderLog dedupe, settings UI.
- Phase 5: Telegram bot, linking, commands, notification queue/retry.
- Phase 6: forgot-password flow, remaining tests, security review, deployment docs.

### Decisions to confirm
- A set's first payment covers `[assignedAt, initial renewalDate]` and does not move the renewal date; every later payment extends from the current renewal date. Buyers may pay the next period once within `paymentWindowDays` (default 7) of renewal.
- Using `bcryptjs` (pure JS bcrypt) instead of native `bcrypt` to avoid build tooling.
- Express 5 and Prisma 6 are used (Prisma 7 changes config format).
