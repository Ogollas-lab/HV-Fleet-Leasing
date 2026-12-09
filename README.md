# Dragonkite Kenya Ltd — Dragon Kite Management System

**Car Hire & Chauffeur Services** · *Your Journey. Our Priority.*

Centralised, full-stack operational, financial, and governance platform for Dragonkite Kenya Ltd. Built with strict portal-isolated role-based access control (RBAC), transactional booking/lease integrity, integer-cent Kenyan Shilling (`KSh`) accounting, private document storage, audited Platform Developer troubleshooting sessions, organisation billing/access governance, immutable audit logging, and responsive mobile-to-desktop ergonomics.

---

## Core Modules

| Module | Access | Capabilities |
| :--- | :--- | :--- |
| **Overview** | All Roles | Role-tailored operational KPIs, overdue/upcoming return alerts, payment queue, and live fleet status summaries. |
| **Vehicles** | All Roles | Fleet register (`AVAILABLE`, `RESERVED`, `LEASED`, `OVERDUE`, `MAINTENANCE`, `REPAIR`, `UNAVAILABLE`), mileage, insurance expiry, and service intervals. |
| **Clients** | Admin, Employee, Support\* | Client directory, National ID/Passport & license tracking, returning-client status, and lease/incident history. |
| **Bookings & Leases** | Admin, Employee, Support\* | Conflict-checked enquiries/confirmations, collection-inspection lease activation, return processing, and inspection logging. |
| **Payments** | Admin, Employee, Support\* | Payment recording (`MPESA_PAYBILL`, `BANK_TRANSFER`) with duplicate external reference rejection, admin verification, and audit-preserving adjustments/reversals. |
| **Ownership & Profit** | Admin, Audited Support\* | Confidential vehicle ownership (`BUSINESS_OWNED`, `EXTERNAL_OWNER`, `FINANCED`), owner records, payout tracking, expenses, and per-vehicle net contribution. |
| **Maintenance & Incidents** | Admin, Employee, Support\* | Scheduled servicing, repairs, insurance renewals, and damage/violation/late-return incident resolution. |
| **Contracts & Docs** | Admin, Employee\*, Support\* | Client lease agreements and confidential owner agreements (\*strictly hidden and download-blocked for `EMPLOYEE`, and blocked for `PLATFORM_DEVELOPER` unless an audited support session is active). |
| **Reports** | Admin, Employee\*, Support\* | Fleet utilisation, payment summaries, overdue tracking, and confidential profitability/expense exports. |
| **Governance & Audit** | Admin, Platform Developer | Company staff lifecycle (`ADMIN`/`EMPLOYEE` onboarding, temporary passwords, session revocation), filterable immutable audit trail with CSV export, and business rule decisions. |
| **Platform Control** | Platform Developer Only | Unlisted super-access console (`SteveDev`) for TOTP MFA security, audited support session start/revocation (`READ_ONLY` or `FULL_TROUBLESHOOTING`), organisation billing/access governance, and emergency session revocation. |

---

## Tech Stack & Architecture

- **Server (`server.ts`, `server/`)**: Express + TypeScript running on port `3000`, serving `/api/*` endpoints and mounting Vite dev middleware (`ws: { server: httpServer }`) in development or static `dist/` assets in production.
- **Database (`server/db-adapter.ts`, `server/db.ts`, `supabase/schema.sql`)**: Dual-dialect async relational database layer supporting **Supabase PostgreSQL** via server-only `DATABASE_URL` (`pg.Pool` with SSL and `ROW LEVEL SECURITY` enabled on all **21 tables** in `supabase/schema.sql`), with automatic fallback to embedded **SQLite** (`node:sqlite`, `car_leasing.db` in WAL mode) when `DATABASE_URL` is unset:
  - `users`, `vehicle_owners`, `vehicles`, `vehicle_ownership_arrangements`, `clients`, `bookings`, `leases`, `payments`, `payment_adjustments`, `expenses`, `owner_payments`, `maintenance_records`, `inspections`, `incidents`, `contracts`, `notifications`, `audit_logs`, `business_decisions`, `organisation_access_control`, `organisation_access_history`, `platform_support_sessions`.
- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, `@supabase/supabase-js` (`src/lib/supabase.ts` configured via public `VITE_SUPABASE_*` env vars), Chart.js, Motion, and Lucide icons. Dark charcoal and amber/gold brand styling matching Dragonkite Kenya Ltd identity.
- **Document Storage (`storage/documents/`)**: Private server-side document vault validated by extension, MIME type, 5 MB cap, and binary magic bytes (`PDF`, `PNG`, `JPEG`, `TXT`), served strictly through authenticated, role-authorised download routes.

---

## Security, Portals & Governance

### Authentication & Portal Isolation
- **Public Sign-In Portals (`/`)**: Displays **Employee** and **Administrator** access cards only. Portal role enforcement verifies that `EMPLOYEE` accounts sign in via the Employee portal and `ADMIN` accounts sign in via the Administrator portal (`HTTP 403 PORTAL_ROLE_MISMATCH` otherwise).
- **Unlisted Platform Developer Portal (`/developer-access`)**: Completely separated from public company login screens and not linked from company login UI. Dedicated to `SteveDev` (`PLATFORM_DEVELOPER`) with optional/recommended **RFC-6238 TOTP MFA** (`6-digit` authenticator verification).
- **Password & Session Hardening**:
  - `crypto.scryptSync` with per-user 16-byte random salts and `crypto.timingSafeEqual` verification.
  - HMAC-SHA256 signed 8-hour shift tokens containing `session_version` (`sv`) stored in `HttpOnly` cookies (`SameSite=None; Secure; Partitioned` over HTTPS) with `Authorization: Bearer` header support.
  - Administrators can generate CSPRNG temporary passwords for new/reset staff accounts (`must_change_password = 1`, forcing an immediate password change before accessing the workspace) and immediately revoke active sessions (`POST /api/users/:id/revoke-sessions`).
  - Double-submit CSRF cookie/header validation and brute-force login rate limiting.

### Role Tiers & Granular Permissions
The backend enforces **23 granular permissions** across `OPERATIONS`, `CONFIDENTIAL_FINANCE`, `GOVERNANCE`, and `PLATFORM`:

1. **Administrator (`ADMIN`)**: Full company access across operations, payment verification, confidential owner contracts, financing arrangements, expenses, profitability, staff account lifecycle, decisions, and audit logs.
2. **Employee (`EMPLOYEE`)**: Fleet operations, clients, bookings, lease activation/returns, inspections, maintenance, incidents, client-facing contracts, and unverified payment recording. Blocked (`403 Forbidden`) from confidential owner contracts, ownership arrangements, expenses, profitability, and governance.
3. **Platform Developer (`PLATFORM_DEVELOPER`, `SteveDev`)**:
   - Outside a support session: restricted strictly to **Platform Control**, **Governance & Audit**, **Diagnostics**, and organisation access governance (`403 SUPPORT_ACCESS_REASON_REQUIRED` on company operational/financial endpoints).
   - Inside an audited Support Session (`READ_ONLY` or `FULL_TROUBLESHOOTING` with mandatory reason and time limit): transparent non-impersonating **Developer Support Active** banner with immutable audit trail logging (`DEVELOPER_SENSITIVE_DATA_ACCESSED`).

### First-Time Onboarding & Developer Provisioning
No default company accounts are seeded in production:
- **Initial Dragonkite Administrator**: When no `ADMIN` or `EMPLOYEE` accounts exist (`GET /api/auth/bootstrap-status` counts company users only), the Administrator sign-in card unlocks initial Admin registration (`POST /api/auth/setup-admin`, optionally protected by `INITIAL_ADMIN_SETUP_TOKEN`).
- **Platform Developer (`SteveDev`) Provisioning**: Provisioned privately via CLI (`npm run platform:provision-dev`) or server environment variables (`PLATFORM_DEVELOPER_PASSWORD`), never exposed in public company user lists (`/api/users`).

### Organisation Access & Billing Governance
- Tracks Dragonkite Kenya Ltd account standing (`ACTIVE`, `PAYMENT_PENDING`, `SUSPENDED`, `REACTIVATION_PENDING`, `DEACTIVATED`) with immutable status history (`organisation_access_history`).
- Suspension revokes company staff sessions while preserving all fleet, client, lease, payment, and contract records intact.
- When suspended or pending reactivation, company staff see a clear billing status notice and verified Administrators can submit payment confirmation references directly to trigger review and reactivation.

---

## Project Structure

```text
.
├── server.ts                  # Express + Vite HTTP/WS server entry point (port 3000)
├── server/
│   ├── db-adapter.ts          # Dual PostgreSQL (pg) & SQLite async adapter + SQL placeholder translator
│   ├── db.ts                  # 21-table schema initialization, migrations & opt-in dev seeding
│   ├── provision-developer.ts # CLI to securely provision SteveDev (npm run platform:provision-dev)
│   ├── cleanup-demo.ts        # Production cleanup CLI (`npm run db:cleanup-demo`)
│   ├── routes.ts              # Portal-isolated, RBAC & support-gated /api/* REST endpoints
│   ├── security.ts            # scrypt, HMAC sessions (session_version), TOTP MFA, CSRF & uploads
│   ├── services.ts            # Domain logic, financial summaries, alerts & governance policies
│   └── types.ts               # Shared backend TypeScript contracts
├── supabase/
│   └── schema.sql             # Supabase PostgreSQL DDL (21 tables, indexes & Row Level Security)
├── src/
│   ├── api/client.ts          # Fetch client with CSRF, Bearer session & org-suspended handler
│   ├── lib/supabase.ts        # Frontend @supabase/supabase-js client (public VITE_SUPABASE_* env vars)
│   ├── components/            # Layout, Modal, and Governance sub-panels (RBAC, Demo Data)
│   ├── pages/                 # Login/Developer portals, Platform Control & operational views
│   ├── types/index.ts         # Frontend TypeScript types
│   └── utils/format.ts        # KSh currency, date, permission & support-access helpers
├── tests/
│   ├── api.test.ts            # End-to-end integration, portal isolation, MFA & billing-access tests
│   └── db-adapter.test.ts     # PostgreSQL adapter, 21-table RLS & secret-isolation tests
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Commands

```bash
# Install dependencies
npm install

# Provision private Platform Developer account (SteveDev) cleanly
npm run platform:provision-dev

# Clean any demonstration rows/files and back up SQLite before production launch
npm run db:cleanup-demo

# Start development server (Express API + Vite SPA on http://localhost:3000)
npm run dev

# Run integration & security test suite
npm test

# Type-check TypeScript across frontend and server
npm run lint

# Build production frontend bundle into dist/ (used by Vercel)
npm run build

# Run production API server (used by Render with NODE_ENV=production)
NODE_ENV=production npm start
```
