# Expiry Warn Settings Implementation Plan

> **For agentic workers:** superpowers:executing-plans (native). Steps use checkboxes.

**Goal:** Admin sets expiry warning days per reagent from Settings.
**Architecture:** Append-only table (latest row = current), one read RPC for all users, one admin write RPC; UI passes days into `reagentStatus`.
**Tech Stack:** Next.js 16, pg, PGlite, vitest.
**Spec:** docs/superpowers/specs/2026-12-24-expiry-warn-settings-design.md

## Global Constraints
- Defaults 7/7/7, integers 1–90, Thai UI, touch targets min-h-11.
- Tests only via heavy-lock.sh with `--maxWorkers=1`. No commit, push or production DB.
- Migration number 0007 (0005 is reserved by PR #33); do not touch admin_audit.

## Review Focus
- Non-integer, string, 0, 91, empty input: rejected.
- Table missing / request fails: card still warns with defaults.
- Duplicate requestId: one row. Non-admin write: Forbidden. Technician read: harmless.

## Task 1: status logic
- [ ] test: 4th arg `warnDays` (14 → day 14 replace, day 15 ok); StatusCard default 7 each; prop `warnDays`
- [ ] `lib/status.ts`: `ExpiryWarnDays {reagent,wash,qc}`, `DEFAULT_WARN_DAYS`, `reagentStatus(percent, expiry, now?, warnDays = 7)`
- [ ] `StatusCard` prop `warnDays?: ExpiryWarnDays`

## Task 2: DB + RPC
- [ ] test `server/actions/expiry-warn.test.ts`; add 0007 to `test/pglite.ts` and `schema.db.test.ts`
- [ ] `db/migrations/0007_expiry_warn_settings{,_rollback}.sql`
- [ ] `server/actions/expiry-warn.ts` `getExpiryWarnDaysForUser(db,user)` → `{success,days,updatedBy,updatedAt}`
- [ ] `server/admin/expiry-warn.ts` `adminSetExpiryWarnDays(db,actor,{days,requestId})`, error `Invalid warn days`
- [ ] register `getExpiryWarnDays`, `adminSetExpiryWarnDays` in `rpc.ts`; mockApi; messages

## Task 3: UI
- [ ] tests for settings page and hook fallback
- [ ] `lib/useExpiryWarnDays.ts`, `app/dashboard/settings/expiry/page.tsx`, menu item
- [ ] dashboard page passes days to StatusCard; help page and `buildLessons(days)` show them

## Task 4: verify
- [ ] tsc, eslint, full vitest, build through heavy-lock
