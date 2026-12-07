# HV Fleet & Leasing — Car Leasing Management System

Centralised, full-stack operational, financial, and governance platform built for **Harold & Victor**'s vehicle leasing business. Designed with strict backend role-based access control (RBAC), transactional booking/lease integrity, integer-cent Kenyan Shilling (`KSh`) accounting, private document storage, immutable audit logging, and a responsive interface across mobile, tablet, laptop, and desktop viewports.

---

## Core Modules

| Module | Access | Capabilities |
| :--- | :--- | :--- |
| **Overview** | All Roles | Role-tailored operational KPIs, overdue/upcoming return alerts, payment queue, and live fleet status summaries. |
| **Vehicles** | All Roles | Fleet register (`AVAILABLE`, `RESERVED`, `LEASED`, `OVERDUE`, `MAINTENANCE`, `REPAIR`, `UNAVAILABLE`), mileage, insurance expiry, and service intervals. |
| **Clients** | Admin, Employee | Client directory, National ID/Passport & license tracking, returning-client status, and lease/incident history. |
| **Bookings & Leases** | Admin, Employee | Conflict-checked enquiries/confirmations, collection-inspection lease activation, return processing, and inspection logging. |
| **Payments** | Admin, Employee | Payment recording (`MPESA_PAYBILL`, `BANK_TRANSFER`) with duplicate external reference rejection, admin verification, and audit-preserving adjustments/reversals. |
| **Ownership & Profit** | Admin Only | Confidential vehicle ownership (`BUSINESS_OWNED`, `EXTERNAL_OWNER`, `FINANCED`), owner records, payout tracking, expenses, and per-vehicle net contribution. |
| **Maintenance & Incidents** | Admin, Employee | Scheduled servicing, repairs, insurance renewals, and damage/violation/late-return incident resolution. |
| **Contracts & Docs** | Admin, Employee\* | Client lease agreements and confidential owner agreements (\*strictly hidden and download-blocked for `EMPLOYEE` and `DEVELOPER`). |
| **Reports** | Admin, Employee\* | Fleet utilisation, payment summaries, overdue tracking, and admin-only profitability/expense exports. |
| **Governance & Audit** | Admin, Developer\* | RBAC & per-user permission overrides, filterable immutable audit trail with CSV export, 25 tracked business decisions, and demonstration data lifecycle tools. |

---

## Tech Stack & Architecture

- **Server (`server.ts`, `server/`)**: Express + TypeScript running on port `3000`, serving `/api/*` endpoints and mounting Vite dev middleware (`ws: { server: httpServer }`) in development or static `dist/` assets in production.
- **Database (`server/db-adapter.ts`, `server/db.ts`, `supabase/schema.sql`)**: Dual-dialect async relational database layer supporting **Supabase PostgreSQL** via server-only `DATABASE_URL` (`pg.Pool` with SSL and `ROW LEVEL SECURITY` enabled on all 18 tables in `supabase/schema.sql`), with automatic fallback to embedded **SQLite** (`node:sqlite`, `car_leasing.db` in WAL mode) when `DATABASE_URL` is unset:
  - `users`, `vehicle_owners`, `vehicles`, `vehicle_ownership_arrangements`, `clients`, `bookings`, `leases`, `payments`, `payment_adjustments`, `expenses`, `owner_payments`, `maintenance_records`, `inspections`, `incidents`, `contracts`, `notifications`, `audit_logs`, `business_decisions`.
- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, `@supabase/supabase-js` (`src/lib/supabase.ts` configured via public `VITE_SUPABASE_*` env vars), Chart.js, Motion, and Lucide icons. Responsive layout with mobile drawer navigation, fluid grids, and zero horizontal page overflow.
- **Document Storage (`storage/documents/`)**: Private server-side document vault validated by extension, MIME type, 5 MB cap, and binary magic bytes (`PDF`, `PNG`, `JPEG`, `TXT`), served strictly through authenticated, role-authorised download routes.

---

## Security & Role-Based Access Control

### Authentication & Session Hardening
- **Password Hashing**: `crypto.scryptSync` with per-user 16-byte random salts and `crypto.timingSafeEqual` verification.
- **Sessions**: HMAC-SHA256 signed 8-hour shift tokens stored in `HttpOnly` cookies (`SameSite=None; Secure` over HTTPS proxies, `SameSite=Lax` on local HTTP) with `Authorization: Bearer` header fallback for embedded iframe contexts.
- **CSRF & Rate Limiting**: Double-submit CSRF cookie/header validation on cookie-authenticated mutations and in-memory brute-force lockout (5 failed attempts within 5 minutes triggers a 5-minute cooldown).

### Role Tiers & Granular Permissions
The backend defines **20 granular permissions** grouped into `OPERATIONS`, `CONFIDENTIAL_FINANCE`, and `GOVERNANCE`, with support for per-user overrides (`permissions_override_json`):

1. **Administrator (`ADMIN`)**: Full access across operations, payment verification, confidential owner contracts, financing arrangements, expenses, profitability, user/RBAC management, decisions, demo data, and audit logs.
2. **Employee (`EMPLOYEE`)**: Fleet operations, clients, bookings, lease activation/returns, inspections, maintenance, incidents, client-facing contracts, and unverified payment recording. Blocked (`403 Forbidden`) from confidential owner contracts, ownership arrangements, expenses, and profitability endpoints.
3. **Software Developer (`DEVELOPER`)**: Technical governance access (`view_vehicles`, `view_audit_logs`, `reset_demo_data`) for diagnostics, audit inspection, decision visibility, and demonstration resets without confidential financial mutations.

### Demonstration Sign-In Accounts

| Account | Role | Username | Password |
| :--- | :--- | :--- | :--- |
| **Harold Mwangi** | `ADMIN` | `harold` | `HaroldDemo!2026` |
| **Victor Ochieng** | `ADMIN` | `victor` | `VictorDemo!2026` |
| **Grace Wanjiku** | `EMPLOYEE` | `grace` | `EmployeeDemo!2026` |
| **David Kamau** | `EMPLOYEE` | `david` | `EmployeeDemo!2026` |
| **System Developer** | `DEVELOPER` | `devops` | `DevOpsDemo!2026` |

> Quick one-click demonstration login buttons are also available on the Sign-In screen.

---

## Key Business Integrity Rules

1. **Booking vs. Active Lease Separation**: Enquiries and confirmed bookings are managed independently of active leases. Activating a lease requires handover mileage and a `COLLECTION` inspection.
2. **Overdue & Return Gating**: Passing `expected_return_at` never automatically flips a vehicle to `AVAILABLE`. Overdue leases block new bookings and keep the vehicle unavailable until an actual return and `RETURN` inspection are completed.
3. **Double-Booking Prevention**: Booking creation and lease activation execute inside database transactions (`BEGIN` on PostgreSQL / `BEGIN IMMEDIATE` on SQLite) that reject overlapping `CONFIRMED` bookings or `ACTIVE`/`OVERDUE`/`RETURNED_PENDING_INSPECTION` leases.
4. **Two-Step Payment Verification**: Staff-recorded payments enter as `RECORDED_UNVERIFIED` and enforce unique `external_reference` values. Only authorised administrators can mark payments `VERIFIED`/`FLAGGED` or post `CORRECTION`, `REVERSAL`, and `DAMAGE_CHARGE` adjustments.
5. **Revenue vs. Net Vehicle Contribution**: All monetary values are stored as integer cents (`amount_cents`) and formatted in `KSh`. Net Contribution equals:
   ```text
   Net Contribution = Verified Rental Revenue - Owner Obligations - Attributable Expenses
   ```
   *(Demonstration baseline on `KDM 412T`: `KSh 20,000 - KSh 12,000 - KSh 5,000 = KSh 3,000`)*

---

## Technical & Audit Console (Governance & Audit)

Authorized users in **Governance & Audit** can oversee system security, compliance, and demonstration state with full audit traceability:

- **Users & RBAC**: Create accounts, change roles, toggle active status, customise individual permission checklists, or reset accounts back to role defaults.
- **Immutable Audit Trail**: Filter chronologically by actor role, action, entity type, keyword search, or date range; inspect before/after JSON snapshots; and export filtered logs to CSV.
- **Business Rules & Unresolved Decisions**: Track all **25 pending commercial, financial, operations, legal, and technical decisions** (pricing matrices, grace periods, late hourly fees, owner payout splits, Daraja M-Pesa API scope, SMS/WhatsApp providers, contract wording, retention policies, and cloud hosting) across `PENDING_CONFIRMATION`, `IN_REVIEW`, `APPROVED`, and `DEFERRED` states.
- **Demonstration Data Management**: Inspect demo vs. live record counts, create/edit/delete demonstration records across entities, selectively clear demo records, or restore the baseline demonstration dataset.

---

## Project Structure

```text
.
├── server.ts                  # Express + Vite HTTP/WS server entry point (port 3000)
├── server/
│   ├── db-adapter.ts          # Dual PostgreSQL (pg) & SQLite async adapter + SQL placeholder translator
│   ├── db.ts                  # 18-table schema initialization, migrations & demonstration seeding
│   ├── routes.ts              # Authenticated & RBAC-enforced /api/* REST endpoints
│   ├── security.ts            # scrypt hashing, HMAC sessions, CSRF, RBAC & upload validation
│   ├── services.ts            # Domain logic, financial summaries, alerts & 25 business decisions
│   └── types.ts               # Shared backend TypeScript contracts
├── supabase/
│   └── schema.sql             # Supabase PostgreSQL DDL (18 tables, indexes & Row Level Security)
├── src/
│   ├── api/client.ts          # Fetch client with CSRF & Bearer session support
│   ├── lib/supabase.ts        # Frontend @supabase/supabase-js client (public VITE_SUPABASE_* env vars)
│   ├── components/            # Layout, Modal, and Governance sub-panels (RBAC, Demo Data)
│   ├── pages/                 # 11 application views (Dashboard through Governance & Audit)
│   ├── types/index.ts         # Frontend TypeScript types
│   └── utils/format.ts        # KSh currency, date, and label formatters
├── tests/
│   ├── api.test.ts            # 9 end-to-end integration & security tests
│   └── db-adapter.test.ts     # PostgreSQL adapter, schema RLS & frontend secret-isolation tests
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Local Development, Supabase Setup, Testing & Production

### Prerequisites
- **Node.js 22+** (required for built-in `node:sqlite` fallback and `--experimental-strip-types` test execution)
- Optional: A **Supabase** PostgreSQL project (if omitted, the server runs locally on embedded SQLite `car_leasing.db`)

### Environment Variables
Configure server variables in **Render** (Environment) and `VITE_*` variables in **Vercel** (Project Environment Variables) — see `.env.example`, never commit real credentials:

| Variable | Scope | Platform | Purpose |
| :--- | :--- | :--- | :--- |
| `PORT` | Server-only | Render | Port assigned automatically by Render (defaults to `3000` locally). |
| `NODE_ENV` | Server-only | Render | Set to `"production"` on Render so Express skips Vite dev middleware. |
| `DATABASE_URL` | Server-only | Render | Supabase PostgreSQL connection string (`postgresql://...`). When set, Express connects directly to Supabase Postgres and auto-creates/seeds the schema (`supabase/schema.sql`). |
| `REQUIRE_POSTGRES` | Server-only | Render | Set to `"true"` on Render to prevent silent fallback to ephemeral SQLite if `DATABASE_URL` fails. |
| `SUPABASE_DB_SSL` | Server-only | Render | Set to `"false"` only for local non-SSL Postgres instances (defaults to SSL enabled for remote/Supabase hosts). |
| `SESSION_SECRET` | Server-only | Render | Strong 64-char HMAC signing key for session tokens (required in production so sessions persist across restarts). |
| `CORS_ORIGIN` | Server-only | Render | Comma-separated allowed Vercel frontend origins (e.g. `https://your-app.vercel.app`). |
| `CORS_ALLOW_VERCEL_PREVIEWS` | Server-only | Render | Set to `"true"` to allow `https://*.vercel.app` preview deployment origins. |
| `APP_URL` | Server-only | Render | Optional primary public URL of the application. |
| `SUPABASE_URL` | Server-only | Render | Optional server-side Supabase project URL reference. |
| `GEMINI_API_KEY` | Server-only | Render | Optional Gemini API key reserved for server-side capabilities if enabled. |
| `VITE_API_BASE_URL` | Public Frontend | Vercel | Full URL of the deployed Render backend (e.g. `https://your-api.onrender.com`). Leave unset for local `/api`. |
| `VITE_SUPABASE_URL` | Public Frontend | Vercel | Supabase project URL for browser client initialization (`src/lib/supabase.ts`). |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Public Frontend | Vercel | Active Supabase publishable (`sb_publishable_...` / anon) key safe for browser usage. |
| `VITE_ENABLE_DEMO_LOGIN` | Public Frontend | Vercel | Set to `"false"` in production to hide quick-login demo credential buttons on the Sign-In page. |
| `DISABLE_HMR` | Dev | Local | Set to `"true"` to disable Vite HMR/file watching during automated edits. |

### Commands

```bash
# Install dependencies
npm install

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

