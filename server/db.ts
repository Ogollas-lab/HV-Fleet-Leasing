import fs from 'node:fs';
import path from 'node:path';
import {
  createPostgresDatabase,
  createSqliteDatabase,
  type AppDatabase,
  type DbClient,
} from './db-adapter.ts';
import { hashPassword, validateStrongPassword } from './security.ts';
import { UNRESOLVED_DECISIONS } from './services.ts';

let dbInstance: AppDatabase | null = null;
let initPromise: Promise<AppDatabase> | null = null;
let databaseFallbackReason: string | null = null;

export function getDatabaseFallbackReason(): string | null {
  return databaseFallbackReason;
}

const KNOWN_SAFE_DB_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ECONNRESET',
  'EPIPE',
]);

function extractSafeDbErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && KNOWN_SAFE_DB_ERROR_CODES.has(code)) {
      return code;
    }
    if (typeof code === 'string' && /^[A-Z0-9_]{2,24}$/.test(code)) {
      return code;
    }
  }
  const msg = err instanceof Error ? err.message : '';
  for (const known of KNOWN_SAFE_DB_ERROR_CODES) {
    if (msg.includes(known)) return known;
  }
  if (/timeout/i.test(msg)) return 'TIMEOUT';
  return 'CONNECTION_FAILED';
}

const SQLITE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER')),
    password_hash TEXT NOT NULL,
    permissions_override_json TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    session_version INTEGER NOT NULL DEFAULT 1,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    mfa_secret TEXT,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    suspended_until TEXT,
    suspension_reason TEXT,
    last_login_at TEXT,
    updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS vehicle_owners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_name TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    contact_email TEXT,
    id_or_company_ref TEXT NOT NULL,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    registration_number TEXT NOT NULL UNIQUE,
    make TEXT NOT NULL,
    model TEXT NOT NULL,
    year INTEGER NOT NULL,
    vin_or_chassis TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK(category IN ('SUV', 'Sedan', 'Crossover', 'Executive')),
    color TEXT NOT NULL,
    current_mileage INTEGER NOT NULL DEFAULT 0,
    condition_summary TEXT NOT NULL DEFAULT 'Good operational condition',
    status TEXT NOT NULL CHECK(status IN ('AVAILABLE', 'RESERVED', 'LEASED', 'OVERDUE', 'MAINTENANCE', 'REPAIR', 'UNAVAILABLE')),
    daily_rate_cents INTEGER NOT NULL DEFAULT 0,
    insurance_provider TEXT NOT NULL,
    insurance_policy_number TEXT NOT NULL,
    insurance_expiry_date TEXT NOT NULL,
    service_interval_km INTEGER NOT NULL DEFAULT 10000,
    next_service_mileage INTEGER NOT NULL DEFAULT 10000,
    next_service_date TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS vehicle_ownership_arrangements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL UNIQUE REFERENCES vehicles(id) ON DELETE CASCADE,
    ownership_type TEXT NOT NULL CHECK(ownership_type IN ('BUSINESS_OWNED', 'EXTERNAL_OWNER', 'FINANCED')),
    owner_id INTEGER REFERENCES vehicle_owners(id) ON DELETE SET NULL,
    acquisition_date TEXT NOT NULL,
    acquisition_cost_cents INTEGER NOT NULL DEFAULT 0,
    financing_institution TEXT,
    total_loan_cents INTEGER NOT NULL DEFAULT 0,
    outstanding_loan_cents INTEGER NOT NULL DEFAULT 0,
    monthly_financing_cents INTEGER NOT NULL DEFAULT 0,
    owner_payout_rule_note TEXT NOT NULL,
    confidential_notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    national_id_or_passport TEXT NOT NULL UNIQUE,
    driver_license_no TEXT NOT NULL,
    address TEXT NOT NULL,
    is_returning INTEGER NOT NULL DEFAULT 0,
    internal_notes TEXT,
    assessment_summary TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_ref TEXT NOT NULL UNIQUE,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    collection_at TEXT NOT NULL,
    expected_return_at TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    agreed_charge_cents INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('ENQUIRY', 'CONFIRMED', 'CANCELLED', 'CONVERTED')),
    assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    destination TEXT,
    purpose_of_hire TEXT,
    purpose_other_detail TEXT,
    journey_description TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS leases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lease_ref TEXT NOT NULL UNIQUE,
    booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    collection_at TEXT NOT NULL,
    expected_return_at TEXT NOT NULL,
    actual_return_at TEXT,
    duration_days INTEGER NOT NULL,
    agreed_charge_cents INTEGER NOT NULL,
    terms_summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION', 'COMPLETED')),
    collection_mileage INTEGER NOT NULL,
    return_mileage INTEGER,
    inspection_completed INTEGER NOT NULL DEFAULT 0,
    assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    destination TEXT,
    purpose_of_hire TEXT,
    purpose_other_detail TEXT,
    journey_description TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_ref TEXT NOT NULL UNIQUE,
    lease_id INTEGER NOT NULL REFERENCES leases(id) ON DELETE RESTRICT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    amount_charged_cents INTEGER NOT NULL,
    amount_paid_cents INTEGER NOT NULL,
    payment_date TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('MPESA_PAYBILL', 'BANK_TRANSFER')),
    external_reference TEXT NOT NULL UNIQUE,
    verification_status TEXT NOT NULL CHECK(verification_status IN ('RECORDED_UNVERIFIED', 'VERIFIED', 'FLAGGED', 'REVERSED')),
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_at TEXT,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payment_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    adjustment_type TEXT NOT NULL CHECK(adjustment_type IN ('CORRECTION', 'REVERSAL', 'DAMAGE_CHARGE')),
    amount_delta_cents INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    category TEXT NOT NULL CHECK(category IN ('MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING')),
    description TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    expense_date TEXT NOT NULL,
    reference TEXT NOT NULL,
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_reversed INTEGER NOT NULL DEFAULT 0,
    reversal_reason TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS owner_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    owner_id INTEGER NOT NULL REFERENCES vehicle_owners(id) ON DELETE RESTRICT,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    amount_due_cents INTEGER NOT NULL,
    amount_paid_cents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK(status IN ('DUE', 'PARTIAL', 'PAID')),
    due_date TEXT NOT NULL,
    paid_date TEXT,
    payment_reference TEXT,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS maintenance_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    record_type TEXT NOT NULL CHECK(record_type IN ('SCHEDULED_SERVICE', 'REPAIR', 'INSURANCE_RENEWAL')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    mileage_at_service INTEGER NOT NULL,
    scheduled_date TEXT NOT NULL,
    completed_date TEXT,
    status TEXT NOT NULL CHECK(status IN ('UPCOMING', 'IN_PROGRESS', 'COMPLETED')),
    cost_cents INTEGER NOT NULL DEFAULT 0,
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    inspection_type TEXT NOT NULL CHECK(inspection_type IN ('COLLECTION', 'RETURN')),
    mileage_reading INTEGER NOT NULL,
    condition_notes TEXT NOT NULL,
    damage_found INTEGER NOT NULL DEFAULT 0,
    damage_description TEXT,
    estimated_repair_cost_cents INTEGER NOT NULL DEFAULT 0,
    inspected_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    inspected_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    incident_type TEXT NOT NULL CHECK(incident_type IN ('VEHICLE_DAMAGE', 'TRAFFIC_VIOLATION', 'SPEEDING', 'UNPAID_CHARGE', 'LATE_RETURN', 'OTHER')),
    occurred_at TEXT NOT NULL,
    description TEXT NOT NULL,
    evidence_note TEXT NOT NULL,
    client_liable INTEGER NOT NULL DEFAULT 0,
    charge_amount_cents INTEGER NOT NULL DEFAULT 0,
    resolution_status TEXT NOT NULL CHECK(resolution_status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED')),
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_ref TEXT NOT NULL UNIQUE,
    contract_scope TEXT NOT NULL CHECK(contract_scope IN ('CLIENT_LEASE', 'OWNER_AGREEMENT')),
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    owner_id INTEGER REFERENCES vehicle_owners(id) ON DELETE SET NULL,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    terms_text TEXT NOT NULL,
    document_filename TEXT,
    stored_filename TEXT,
    document_mime TEXT,
    document_size INTEGER,
    document_data_base64 TEXT,
    uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_role TEXT NOT NULL CHECK(target_role IN ('ALL', 'ADMIN', 'EMPLOYEE')),
    category TEXT NOT NULL CHECK(category IN ('UPCOMING_RETURN', 'OVERDUE', 'UPCOMING_BOOKING', 'MAINTENANCE_DUE', 'INSURANCE_EXPIRY', 'PAYMENT_PENDING')),
    severity TEXT NOT NULL CHECK(severity IN ('INFO', 'WARNING', 'CRITICAL')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    dedupe_key TEXT UNIQUE,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    username_snapshot TEXT NOT NULL,
    user_role_snapshot TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    before_json TEXT,
    after_json TEXT,
    context_note TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS business_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL')),
    impact TEXT NOT NULL,
    current_placeholder TEXT NOT NULL,
    proposed_resolution TEXT,
    owner TEXT NOT NULL DEFAULT 'Harold & Victor',
    status TEXT NOT NULL CHECK(status IN ('PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED')) DEFAULT 'PENDING_CONFIRMATION',
    decided_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_by_name TEXT,
    decided_at TEXT,
    is_demo INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS organisation_access_control (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    organisation_name TEXT NOT NULL DEFAULT 'Dragonkite Kenya Ltd',
    access_status TEXT NOT NULL CHECK (access_status IN ('ACTIVE', 'PAYMENT_PENDING', 'SUSPENDED', 'REACTIVATION_PENDING', 'DEACTIVATED')) DEFAULT 'ACTIVE',
    billing_status_note TEXT,
    payment_policy_summary TEXT,
    agreed_amount_ksh INTEGER,
    payment_due_date TEXT,
    grace_period_days INTEGER NOT NULL DEFAULT 7,
    grace_period_ends_at TEXT,
    payment_reference TEXT,
    notice_sent_at TEXT,
    suspension_reason TEXT,
    suspended_at TEXT,
    reactivated_at TEXT,
    support_contact_email TEXT,
    support_contact_phone TEXT,
    updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_by_username TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS organisation_access_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    previous_status TEXT NOT NULL,
    new_status TEXT NOT NULL,
    reason TEXT NOT NULL,
    billing_note TEXT,
    payment_reference TEXT,
    grace_period_days INTEGER,
    changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    changed_by_username TEXT NOT NULL,
    changed_by_role TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS platform_support_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username_snapshot TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('READ_ONLY', 'FULL_TROUBLESHOOTING')),
    reason TEXT NOT NULL,
    ticket_ref TEXT,
    granted_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    requested_ip TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    session_version INTEGER NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_reason TEXT
  );

  CREATE TABLE IF NOT EXISTS user_security_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    severity TEXT NOT NULL CHECK(severity IN ('INFO', 'WARNING', 'CRITICAL')),
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    actor_username TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
  CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_dates ON bookings(vehicle_id, collection_at, expected_return_at);
  CREATE INDEX IF NOT EXISTS idx_leases_vehicle_status ON leases(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_payments_lease ON payments(lease_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_vehicle ON expenses(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_records(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_incidents_client ON incidents(client_id);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_support_sessions_user ON platform_support_sessions(user_id, revoked_at);
  CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id, used_at);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_user_sec_notif_user ON user_security_notifications(user_id, is_read, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_platform_dev ON users(role) WHERE role = 'PLATFORM_DEVELOPER';
`;

const PG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER')),
    password_hash TEXT NOT NULL,
    permissions_override_json TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    session_version INTEGER NOT NULL DEFAULT 1,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    mfa_secret TEXT,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    suspended_until TEXT,
    suspension_reason TEXT,
    last_login_at TEXT,
    updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS vehicle_owners (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    owner_name TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    contact_email TEXT,
    id_or_company_ref TEXT NOT NULL,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    registration_number TEXT NOT NULL UNIQUE,
    make TEXT NOT NULL,
    model TEXT NOT NULL,
    year INTEGER NOT NULL,
    vin_or_chassis TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK (category IN ('SUV', 'Sedan', 'Crossover', 'Executive')),
    color TEXT NOT NULL,
    current_mileage INTEGER NOT NULL DEFAULT 0,
    condition_summary TEXT NOT NULL DEFAULT 'Good operational condition',
    status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'RESERVED', 'LEASED', 'OVERDUE', 'MAINTENANCE', 'REPAIR', 'UNAVAILABLE')),
    daily_rate_cents BIGINT NOT NULL DEFAULT 0,
    insurance_provider TEXT NOT NULL,
    insurance_policy_number TEXT NOT NULL,
    insurance_expiry_date TEXT NOT NULL,
    service_interval_km INTEGER NOT NULL DEFAULT 10000,
    next_service_mileage INTEGER NOT NULL DEFAULT 10000,
    next_service_date TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS vehicle_ownership_arrangements (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER NOT NULL UNIQUE REFERENCES vehicles(id) ON DELETE CASCADE,
    ownership_type TEXT NOT NULL CHECK (ownership_type IN ('BUSINESS_OWNED', 'EXTERNAL_OWNER', 'FINANCED')),
    owner_id INTEGER REFERENCES vehicle_owners(id) ON DELETE SET NULL,
    acquisition_date TEXT NOT NULL,
    acquisition_cost_cents BIGINT NOT NULL DEFAULT 0,
    financing_institution TEXT,
    total_loan_cents BIGINT NOT NULL DEFAULT 0,
    outstanding_loan_cents BIGINT NOT NULL DEFAULT 0,
    monthly_financing_cents BIGINT NOT NULL DEFAULT 0,
    owner_payout_rule_note TEXT NOT NULL,
    confidential_notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    national_id_or_passport TEXT NOT NULL UNIQUE,
    driver_license_no TEXT NOT NULL,
    address TEXT NOT NULL,
    is_returning INTEGER NOT NULL DEFAULT 0,
    internal_notes TEXT,
    assessment_summary TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    booking_ref TEXT NOT NULL UNIQUE,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    collection_at TEXT NOT NULL,
    expected_return_at TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    agreed_charge_cents BIGINT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ENQUIRY', 'CONFIRMED', 'CANCELLED', 'CONVERTED')),
    assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    destination TEXT,
    purpose_of_hire TEXT,
    purpose_other_detail TEXT,
    journey_description TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS leases (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    lease_ref TEXT NOT NULL UNIQUE,
    booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    collection_at TEXT NOT NULL,
    expected_return_at TEXT NOT NULL,
    actual_return_at TEXT,
    duration_days INTEGER NOT NULL,
    agreed_charge_cents BIGINT NOT NULL,
    terms_summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION', 'COMPLETED')),
    collection_mileage INTEGER NOT NULL,
    return_mileage INTEGER,
    inspection_completed INTEGER NOT NULL DEFAULT 0,
    assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    destination TEXT,
    purpose_of_hire TEXT,
    purpose_other_detail TEXT,
    journey_description TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    payment_ref TEXT NOT NULL UNIQUE,
    lease_id INTEGER NOT NULL REFERENCES leases(id) ON DELETE RESTRICT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    amount_charged_cents BIGINT NOT NULL,
    amount_paid_cents BIGINT NOT NULL,
    payment_date TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('MPESA_PAYBILL', 'BANK_TRANSFER')),
    external_reference TEXT NOT NULL UNIQUE,
    verification_status TEXT NOT NULL CHECK (verification_status IN ('RECORDED_UNVERIFIED', 'VERIFIED', 'FLAGGED', 'REVERSED')),
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    verified_at TEXT,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS payment_adjustments (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('CORRECTION', 'REVERSAL', 'DAMAGE_CHARGE')),
    amount_delta_cents BIGINT NOT NULL,
    reason TEXT NOT NULL,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    category TEXT NOT NULL CHECK (category IN ('MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING')),
    description TEXT NOT NULL,
    amount_cents BIGINT NOT NULL,
    expense_date TEXT NOT NULL,
    reference TEXT NOT NULL,
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_reversed INTEGER NOT NULL DEFAULT 0,
    reversal_reason TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS owner_payments (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    owner_id INTEGER NOT NULL REFERENCES vehicle_owners(id) ON DELETE RESTRICT,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    amount_due_cents BIGINT NOT NULL,
    amount_paid_cents BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('DUE', 'PARTIAL', 'PAID')),
    due_date TEXT NOT NULL,
    paid_date TEXT,
    payment_reference TEXT,
    notes TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS maintenance_records (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    record_type TEXT NOT NULL CHECK (record_type IN ('SCHEDULED_SERVICE', 'REPAIR', 'INSURANCE_RENEWAL')),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    mileage_at_service INTEGER NOT NULL,
    scheduled_date TEXT NOT NULL,
    completed_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('UPCOMING', 'IN_PROGRESS', 'COMPLETED')),
    cost_cents BIGINT NOT NULL DEFAULT 0,
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    inspection_type TEXT NOT NULL CHECK (inspection_type IN ('COLLECTION', 'RETURN')),
    mileage_reading INTEGER NOT NULL,
    condition_notes TEXT NOT NULL,
    damage_found INTEGER NOT NULL DEFAULT 0,
    damage_description TEXT,
    estimated_repair_cost_cents BIGINT NOT NULL DEFAULT 0,
    inspected_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    inspected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    incident_type TEXT NOT NULL CHECK (incident_type IN ('VEHICLE_DAMAGE', 'TRAFFIC_VIOLATION', 'SPEEDING', 'UNPAID_CHARGE', 'LATE_RETURN', 'OTHER')),
    occurred_at TEXT NOT NULL,
    description TEXT NOT NULL,
    evidence_note TEXT NOT NULL,
    client_liable INTEGER NOT NULL DEFAULT 0,
    charge_amount_cents BIGINT NOT NULL DEFAULT 0,
    resolution_status TEXT NOT NULL CHECK (resolution_status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED')),
    recorded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    contract_ref TEXT NOT NULL UNIQUE,
    contract_scope TEXT NOT NULL CHECK (contract_scope IN ('CLIENT_LEASE', 'OWNER_AGREEMENT')),
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    owner_id INTEGER REFERENCES vehicle_owners(id) ON DELETE SET NULL,
    lease_id INTEGER REFERENCES leases(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    terms_text TEXT NOT NULL,
    document_filename TEXT,
    stored_filename TEXT,
    document_mime TEXT,
    document_size INTEGER,
    document_data_base64 TEXT,
    uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    target_role TEXT NOT NULL CHECK (target_role IN ('ALL', 'ADMIN', 'EMPLOYEE')),
    category TEXT NOT NULL CHECK (category IN ('UPCOMING_RETURN', 'OVERDUE', 'UPCOMING_BOOKING', 'MAINTENANCE_DUE', 'INSURANCE_EXPIRY', 'PAYMENT_PENDING')),
    severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    dedupe_key TEXT UNIQUE,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    username_snapshot TEXT NOT NULL,
    user_role_snapshot TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    before_json TEXT,
    after_json TEXT,
    context_note TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS business_decisions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    topic TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL')),
    impact TEXT NOT NULL,
    current_placeholder TEXT NOT NULL,
    proposed_resolution TEXT,
    owner TEXT NOT NULL DEFAULT 'Harold & Victor',
    status TEXT NOT NULL CHECK (status IN ('PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED')) DEFAULT 'PENDING_CONFIRMATION',
    decided_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_by_name TEXT,
    decided_at TEXT,
    is_demo INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS organisation_access_control (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    organisation_name TEXT NOT NULL DEFAULT 'Dragonkite Kenya Ltd',
    access_status TEXT NOT NULL CHECK (access_status IN ('ACTIVE', 'PAYMENT_PENDING', 'SUSPENDED', 'REACTIVATION_PENDING', 'DEACTIVATED')) DEFAULT 'ACTIVE',
    billing_status_note TEXT,
    payment_policy_summary TEXT,
    agreed_amount_ksh INTEGER,
    payment_due_date TEXT,
    grace_period_days INTEGER NOT NULL DEFAULT 7,
    grace_period_ends_at TEXT,
    payment_reference TEXT,
    notice_sent_at TEXT,
    suspension_reason TEXT,
    suspended_at TEXT,
    reactivated_at TEXT,
    support_contact_email TEXT,
    support_contact_phone TEXT,
    updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_by_username TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS organisation_access_history (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    previous_status TEXT NOT NULL,
    new_status TEXT NOT NULL,
    reason TEXT NOT NULL,
    billing_note TEXT,
    payment_reference TEXT,
    grace_period_days INTEGER,
    changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    changed_by_username TEXT NOT NULL,
    changed_by_role TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS platform_support_sessions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username_snapshot TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('READ_ONLY', 'FULL_TROUBLESHOOTING')),
    reason TEXT NOT NULL,
    ticket_ref TEXT,
    granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    requested_ip TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    session_version INTEGER NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_reason TEXT
  );

  CREATE TABLE IF NOT EXISTS user_security_notifications (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    severity TEXT NOT NULL CHECK(severity IN ('INFO', 'WARNING', 'CRITICAL')),
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    actor_username TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP::TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
  CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_dates ON bookings(vehicle_id, collection_at, expected_return_at);
  CREATE INDEX IF NOT EXISTS idx_leases_vehicle_status ON leases(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_payments_lease ON payments(lease_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_vehicle ON expenses(vehicle_id);
  CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_records(vehicle_id, status);
  CREATE INDEX IF NOT EXISTS idx_incidents_client ON incidents(client_id);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_support_sessions_user ON platform_support_sessions(user_id, revoked_at);
  CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id, used_at);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at);
  CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_user_sec_notif_user ON user_security_notifications(user_id, is_read, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_platform_dev ON users(role) WHERE role = 'PLATFORM_DEVELOPER';

  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE vehicle_owners ENABLE ROW LEVEL SECURITY;
  ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
  ALTER TABLE vehicle_ownership_arrangements ENABLE ROW LEVEL SECURITY;
  ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
  ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE leases ENABLE ROW LEVEL SECURITY;
  ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE payment_adjustments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
  ALTER TABLE owner_payments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE maintenance_records ENABLE ROW LEVEL SECURITY;
  ALTER TABLE inspections ENABLE ROW LEVEL SECURITY;
  ALTER TABLE incidents ENABLE ROW LEVEL SECURITY;
  ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE business_decisions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE organisation_access_control ENABLE ROW LEVEL SECURITY;
  ALTER TABLE organisation_access_history ENABLE ROW LEVEL SECURITY;
  ALTER TABLE platform_support_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
  ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE user_security_notifications ENABLE ROW LEVEL SECURITY;
`;

function isValidScryptHash(hash: unknown): boolean {
  if (typeof hash !== 'string') return false;
  const parts = hash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  return Boolean(salt && keyHex && keyHex.length === 128 && /^[0-9a-f]+$/i.test(keyHex));
}

export async function provisionPlatformDeveloperAccount(
  db: AppDatabase,
  options: {
    password: string;
    email?: string;
    fullName?: string;
    mfaSecret?: string;
    mustChangePassword?: boolean;
    preserveExistingPassword?: boolean;
  }
): Promise<{ status: 'created' | 'updated'; userId: number }> {
  const pwError = validateStrongPassword(options.password);
  if (pwError) {
    throw new Error(`Invalid PLATFORM_DEVELOPER password: ${pwError}`);
  }

  const username = 'SteveDev';
  const email = (options.email || process.env.PLATFORM_DEVELOPER_EMAIL || 'stevedev@dragonkite.platform').trim().toLowerCase();
  const fullName = (options.fullName || 'SteveDev (Platform Developer)').trim();
  const passwordHash = hashPassword(options.password);
  const nowIso = new Date().toISOString();
  const mfaSecretInput = options.mfaSecret?.trim() || null;
  const mustChange = options.mustChangePassword ? 1 : 0;

  const existing = await db.queryOne<{
    id: number;
    password_hash: string;
    mfa_enabled: number;
    mfa_secret: string | null;
    must_change_password: number;
    session_version: number;
  }>(
    `
    SELECT id, password_hash, mfa_enabled, mfa_secret, must_change_password, session_version
    FROM users
    WHERE LOWER(username) = LOWER(?)
    ORDER BY id ASC
    LIMIT 1
    `,
    username
  );

  if (existing) {
    const keepPassword = Boolean(options.preserveExistingPassword && isValidScryptHash(existing.password_hash));
    const nextPasswordHash = keepPassword ? existing.password_hash : passwordHash;
    const nextMustChange = keepPassword ? Number(existing.must_change_password) : mustChange;
    const nextMfaSecret = mfaSecretInput ?? existing.mfa_secret ?? null;
    const nextMfaEnabled = mfaSecretInput ? 1 : Number(existing.mfa_enabled || 0);
    const nextSessionVersion = keepPassword
      ? Number(existing.session_version || 1)
      : Number(existing.session_version || 1) + 1;

    await db.run(
      `
      UPDATE users
      SET username = ?,
          full_name = ?,
          email = ?,
          role = 'PLATFORM_DEVELOPER',
          password_hash = ?,
          is_active = 1,
          failed_login_attempts = 0,
          locked_until = NULL,
          must_change_password = ?,
          session_version = ?,
          mfa_enabled = ?,
          mfa_secret = ?,
          updated_at = ?
      WHERE id = ?
      `,
      username,
      fullName,
      email,
      nextPasswordHash,
      nextMustChange,
      nextSessionVersion,
      nextMfaEnabled,
      nextMfaSecret,
      nowIso,
      existing.id
    );
    return { status: 'updated', userId: Number(existing.id) };
  }

  const mfaEnabled = mfaSecretInput ? 1 : 0;
  const inserted = await db.run(
    `
    INSERT INTO users (
      username, full_name, email, role, password_hash,
      is_active, must_change_password, session_version, mfa_enabled, mfa_secret,
      failed_login_attempts, locked_until, updated_at
    ) VALUES (?, ?, ?, 'PLATFORM_DEVELOPER', ?, 1, ?, 1, ?, ?, 0, NULL, ?)
    `,
    username,
    fullName,
    email,
    passwordHash,
    mustChange,
    mfaEnabled,
    mfaSecretInput,
    nowIso
  );

  return { status: 'created', userId: Number(inserted.lastInsertRowid) };
}

export async function ensurePlatformDeveloperProvisioned(db: AppDatabase): Promise<void> {
  const rawEnvPassword = process.env.PLATFORM_DEVELOPER_PASSWORD;
  const configuredPassword =
    typeof rawEnvPassword === 'string' && rawEnvPassword.trim().length > 0 ? rawEnvPassword : '';
  const envMfaSecret = process.env.PLATFORM_DEVELOPER_MFA_SECRET?.trim() || null;

  const existing = await db.queryOne<{
    id: number;
    username: string;
    role: string;
    password_hash: string;
    is_active: number;
    must_change_password: number;
    failed_login_attempts: number;
    locked_until: string | null;
    mfa_enabled: number;
    mfa_secret: string | null;
  }>(
    `
    SELECT id, username, role, password_hash, is_active, must_change_password,
           failed_login_attempts, locked_until, mfa_enabled, mfa_secret
    FROM users
    WHERE LOWER(username) = LOWER('SteveDev')
    ORDER BY id ASC
    LIMIT 1
    `
  );

  if (existing) {
    const nowIso = new Date().toISOString();
    const hasValidHash = isValidScryptHash(existing.password_hash);
    let repairedHash = existing.password_hash;
    let nextMustChange = Number(existing.must_change_password || 0);
    if (!hasValidHash && configuredPassword) {
      const pwError = validateStrongPassword(configuredPassword);
      if (!pwError) {
        repairedHash = hashPassword(configuredPassword);
        nextMustChange = 1;
      }
    }

    const nextMfaSecret = existing.mfa_secret || envMfaSecret || null;
    const nextMfaEnabled = existing.mfa_secret ? Number(existing.mfa_enabled) : envMfaSecret ? 1 : Number(existing.mfa_enabled);

    const needsRepair =
      existing.username !== 'SteveDev' ||
      existing.role !== 'PLATFORM_DEVELOPER' ||
      Number(existing.is_active) !== 1 ||
      existing.locked_until !== null ||
      Number(existing.failed_login_attempts) > 0 ||
      repairedHash !== existing.password_hash ||
      nextMustChange !== Number(existing.must_change_password || 0) ||
      nextMfaSecret !== (existing.mfa_secret ?? null) ||
      nextMfaEnabled !== Number(existing.mfa_enabled || 0);

    if (needsRepair) {
      await db.run(
        `
        UPDATE users
        SET username = 'SteveDev',
            role = 'PLATFORM_DEVELOPER',
            password_hash = ?,
            is_active = 1,
            failed_login_attempts = 0,
            locked_until = NULL,
            must_change_password = ?,
            mfa_enabled = ?,
            mfa_secret = ?,
            updated_at = ?
        WHERE id = ?
        `,
        repairedHash,
        nextMustChange,
        nextMfaEnabled,
        nextMfaSecret,
        nowIso,
        existing.id
      );
    }
    return;
  }

  if (!configuredPassword) return;

  const pwError = validateStrongPassword(configuredPassword);
  if (pwError) {
    console.warn(`PLATFORM_DEVELOPER_PASSWORD rejected (${pwError}). Run npm run platform:provision-dev to provision SteveDev securely.`);
    return;
  }

  const mustChangeOnInitialProvision = process.env.PLATFORM_DEVELOPER_FORCE_ROTATE !== 'false';
  const result = await provisionPlatformDeveloperAccount(db, {
    password: configuredPassword,
    email: process.env.PLATFORM_DEVELOPER_EMAIL?.trim(),
    mfaSecret: envMfaSecret || undefined,
    mustChangePassword: mustChangeOnInitialProvision,
  });

  await db.run(
    `
    INSERT INTO audit_logs (
      user_id, username_snapshot, user_role_snapshot, action, entity_type, entity_id, context_note
    ) VALUES (?, 'SteveDev', 'PLATFORM_DEVELOPER', 'PLATFORM_DEV_PROVISIONED', 'USER', ?, ?)
    `,
    result.userId,
    String(result.userId),
    `Provisioned SteveDev PLATFORM_DEVELOPER account on startup (database: ${db.dialect}, mustChangePassword: ${mustChangeOnInitialProvision}).`
  );
}

async function initializeAndSeedDatabase(db: AppDatabase, autoSeedDemo?: boolean): Promise<void> {
  await initializeSchema(db);
  await ensurePlatformDeveloperProvisioned(db);

  const allowAutoSeed =
    process.env.NODE_ENV !== 'production' &&
    (autoSeedDemo ?? process.env.AUTO_SEED_DEMO === 'true');

  if (allowAutoSeed) {
    const userCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM users WHERE role IN (\'ADMIN\', \'EMPLOYEE\')');
    if (!userCount || Number(userCount.cnt) === 0) {
      await seedDemonstrationData(db, false);
    }

    const decisionCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM business_decisions');
    if (!decisionCount || Number(decisionCount.cnt) === 0) {
      await seedBusinessDecisions(db);
    }
  }
}

export async function createResilientDatabase(options?: {
  databaseUrl?: string;
  sqlitePath?: string;
  autoSeedDemo?: boolean;
}): Promise<{ db: AppDatabase; fallbackReason: string | null }> {
  const databaseUrl = options?.databaseUrl !== undefined ? options.databaseUrl.trim() : process.env.DATABASE_URL?.trim();
  let fallbackReason: string | null = null;

  if (databaseUrl) {
    const pgDb = createPostgresDatabase(databaseUrl);
    try {
      await pgDb.queryOne('SELECT 1 AS ok');
      await initializeAndSeedDatabase(pgDb, options?.autoSeedDemo);
      return { db: pgDb, fallbackReason: null };
    } catch (err) {
      await pgDb.close().catch(() => {});
      fallbackReason = extractSafeDbErrorCode(err);
      console.warn(
        `Configured PostgreSQL database is unreachable (${fallbackReason}); falling back to local SQLite car_leasing.db.`
      );
    }
  }

  const sqliteDb = createSqliteDatabase(options?.sqlitePath);
  try {
    await initializeAndSeedDatabase(sqliteDb, options?.autoSeedDemo);
    return { db: sqliteDb, fallbackReason };
  } catch (err) {
    await sqliteDb.close().catch(() => {});
    throw err;
  }
}

export async function initDb(options?: {
  databaseUrl?: string;
  sqlitePath?: string;
  autoSeedDemo?: boolean;
}): Promise<AppDatabase> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { db, fallbackReason } = await createResilientDatabase(options);
    databaseFallbackReason = fallbackReason;
    dbInstance = db;
    return db;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

export async function closeDb(): Promise<void> {
  const current = dbInstance;
  dbInstance = null;
  initPromise = null;
  databaseFallbackReason = null;
  if (current) {
    await current.close();
  }
}

export function getDb(): AppDatabase {
  if (!dbInstance) {
    throw new Error('Database has not been initialized. Await initDb() before handling requests.');
  }
  return dbInstance;
}

async function seedOrganisationAccessDefault(db: AppDatabase): Promise<void> {
  await db.run(
    `
    INSERT INTO organisation_access_control (
      id, organisation_name, access_status, billing_status_note, payment_policy_summary,
      grace_period_days, support_contact_email, updated_at
    ) VALUES (
      1,
      'Dragonkite Kenya Ltd',
      'ACTIVE',
      'Organisation account active and in good standing.',
      'Access is governed by agreed platform billing & maintenance terms.',
      7,
      ?,
      ?
    )
    ON CONFLICT (id) DO NOTHING
    `,
    process.env.PLATFORM_SUPPORT_EMAIL?.trim() || 'support@dragonkite.platform',
    new Date().toISOString()
  );
}

async function initializeSchema(db: AppDatabase): Promise<void> {
  if (db.dialect === 'postgres') {
    await db.exec(PG_SCHEMA_SQL);
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions_override_json TEXT;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password INTEGER NOT NULL DEFAULT 0;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled INTEGER NOT NULL DEFAULT 0;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TEXT;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_until TEXT;');
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS suspension_reason TEXT;');
    await db.exec('ALTER TABLE contracts ADD COLUMN IF NOT EXISTS document_data_base64 TEXT;');
    await db.exec('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS destination TEXT;');
    await db.exec('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS purpose_of_hire TEXT;');
    await db.exec('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS purpose_other_detail TEXT;');
    await db.exec('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS journey_description TEXT;');
    await db.exec('ALTER TABLE leases ADD COLUMN IF NOT EXISTS destination TEXT;');
    await db.exec('ALTER TABLE leases ADD COLUMN IF NOT EXISTS purpose_of_hire TEXT;');
    await db.exec('ALTER TABLE leases ADD COLUMN IF NOT EXISTS purpose_other_detail TEXT;');
    await db.exec('ALTER TABLE leases ADD COLUMN IF NOT EXISTS journey_description TEXT;');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_purpose ON bookings(purpose_of_hire);');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_leases_purpose ON leases(purpose_of_hire);');
    await db.exec("UPDATE users SET role = 'PLATFORM_DEVELOPER' WHERE role = 'DEVELOPER';");
    await db.exec('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;');
    await db.exec("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'));");
    await db.exec(`
      CREATE OR REPLACE FUNCTION prevent_super_admin_tampering()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'DELETE' AND OLD.role = 'PLATFORM_DEVELOPER' THEN
          RAISE EXCEPTION 'SUPER_ADMIN_PROTECTED: Cannot delete Super Admin account.';
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.role = 'PLATFORM_DEVELOPER' THEN
          IF NEW.role <> 'PLATFORM_DEVELOPER' OR NEW.is_active <> 1 OR NEW.suspended_until IS NOT NULL THEN
            RAISE EXCEPTION 'SUPER_ADMIN_PROTECTED: Cannot disable, suspend, or downgrade Super Admin account.';
          END IF;
        END IF;
        RETURN COALESCE(NEW, OLD);
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_protect_super_admin ON users;
      CREATE TRIGGER trg_protect_super_admin
      BEFORE UPDATE OR DELETE ON users
      FOR EACH ROW EXECUTE FUNCTION prevent_super_admin_tampering();
    `);
    await seedOrganisationAccessDefault(db);
    return;
  }

  await db.exec(SQLITE_SCHEMA_SQL);
  const tableDef = await db.queryOne<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
  );
  const userCols = await db.queryAll<{ name: string }>('PRAGMA table_info(users)');
  const needsRoleMigration = Boolean(
    tableDef?.sql &&
      tableDef.sql.includes("'DEVELOPER'") &&
      !tableDef.sql.includes("'PLATFORM_DEVELOPER'")
  );

  if (needsRoleMigration) {
    await db.exec('PRAGMA foreign_keys = OFF;');
    try {
      await db.transaction(async (tx) => {
        await tx.exec(`
          CREATE TABLE users_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            role TEXT NOT NULL CHECK(role IN ('ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER')),
            password_hash TEXT NOT NULL,
            permissions_override_json TEXT,
            is_active INTEGER NOT NULL DEFAULT 1,
            must_change_password INTEGER NOT NULL DEFAULT 0,
            session_version INTEGER NOT NULL DEFAULT 1,
            mfa_enabled INTEGER NOT NULL DEFAULT 0,
            mfa_secret TEXT,
            created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT,
            suspended_until TEXT,
            suspension_reason TEXT,
            last_login_at TEXT,
            updated_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
        `);
        const hasPermOverride = userCols.some((c) => c.name === 'permissions_override_json');
        await tx.exec(`
          INSERT INTO users_new (
            id, username, full_name, email, role, password_hash, permissions_override_json,
            is_active, failed_login_attempts, locked_until, last_login_at, created_at
          )
          SELECT
            id,
            username,
            full_name,
            email,
            CASE WHEN role = 'DEVELOPER' THEN 'PLATFORM_DEVELOPER' ELSE role END,
            password_hash,
            ${hasPermOverride ? 'permissions_override_json' : 'NULL'},
            is_active,
            failed_login_attempts,
            locked_until,
            last_login_at,
            created_at
          FROM users;
        `);
        await tx.exec('DROP TABLE users;');
        await tx.exec('ALTER TABLE users_new RENAME TO users;');
      });
    } finally {
      await db.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    const addCols: Array<[string, string]> = [
      ['permissions_override_json', 'TEXT'],
      ['must_change_password', 'INTEGER NOT NULL DEFAULT 0'],
      ['session_version', 'INTEGER NOT NULL DEFAULT 1'],
      ['mfa_enabled', 'INTEGER NOT NULL DEFAULT 0'],
      ['mfa_secret', 'TEXT'],
      ['created_by_user_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL'],
      ['suspended_until', 'TEXT'],
      ['suspension_reason', 'TEXT'],
      ['updated_at', 'TEXT'],
    ];
    for (const [colName, colDef] of addCols) {
      if (!userCols.some((c) => c.name === colName)) {
        await db.exec(`ALTER TABLE users ADD COLUMN ${colName} ${colDef};`);
      }
    }
  }

  // Recreate SQLite DB-level protection triggers for Super Admin (PLATFORM_DEVELOPER)
  await db.exec(`
    DROP TRIGGER IF EXISTS trg_protect_super_admin_delete;
    DROP TRIGGER IF EXISTS trg_protect_super_admin_update;
    CREATE TRIGGER trg_protect_super_admin_delete
    BEFORE DELETE ON users
    WHEN OLD.role = 'PLATFORM_DEVELOPER'
    BEGIN
      SELECT RAISE(ABORT, 'SUPER_ADMIN_PROTECTED: Cannot delete Super Admin account.');
    END;
    CREATE TRIGGER trg_protect_super_admin_update
    BEFORE UPDATE ON users
    WHEN OLD.role = 'PLATFORM_DEVELOPER'
      AND (NEW.role != 'PLATFORM_DEVELOPER' OR NEW.is_active != 1 OR NEW.suspended_until IS NOT NULL)
    BEGIN
      SELECT RAISE(ABORT, 'SUPER_ADMIN_PROTECTED: Cannot disable, suspend, or downgrade Super Admin account.');
    END;
  `);

  const contractCols = await db.queryAll<{ name: string }>('PRAGMA table_info(contracts)');
  if (!contractCols.some((c) => c.name === 'document_data_base64')) {
    await db.exec('ALTER TABLE contracts ADD COLUMN document_data_base64 TEXT;');
  }

  const journeyCols: Array<[string, string]> = [
    ['destination', 'TEXT'],
    ['purpose_of_hire', 'TEXT'],
    ['purpose_other_detail', 'TEXT'],
    ['journey_description', 'TEXT'],
  ];
  const bookingCols = await db.queryAll<{ name: string }>('PRAGMA table_info(bookings)');
  for (const [colName, colDef] of journeyCols) {
    if (!bookingCols.some((c) => c.name === colName)) {
      await db.exec(`ALTER TABLE bookings ADD COLUMN ${colName} ${colDef};`);
    }
  }
  const leaseCols = await db.queryAll<{ name: string }>('PRAGMA table_info(leases)');
  for (const [colName, colDef] of journeyCols) {
    if (!leaseCols.some((c) => c.name === colName)) {
      await db.exec(`ALTER TABLE leases ADD COLUMN ${colName} ${colDef};`);
    }
  }
  await db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_purpose ON bookings(purpose_of_hire);');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_leases_purpose ON leases(purpose_of_hire);');

  await seedOrganisationAccessDefault(db);
}

export async function seedBusinessDecisions(db: DbClient): Promise<void> {
  for (const d of UNRESOLVED_DECISIONS) {
    await db.run(
      `
      INSERT INTO business_decisions (
        id, topic, category, impact, current_placeholder, proposed_resolution, owner, status, is_demo
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 1)
      ON CONFLICT (id) DO NOTHING
      `,
      d.id,
      d.topic,
      d.category,
      d.impact,
      d.currentPlaceholder,
      d.owner,
      d.status
    );
  }

  if (db.dialect === 'postgres') {
    await db.exec(
      "SELECT setval(pg_get_serial_sequence('business_decisions', 'id'), COALESCE((SELECT MAX(id) FROM business_decisions), 1));"
    );
  }
}

function isoOffsetDays(days: number, hour = 10, minute = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

function dateOffsetDays(days: number): string {
  return isoOffsetDays(days).slice(0, 10);
}

export async function seedDemonstrationData(db: AppDatabase, wipeExisting: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    if (wipeExisting) {
      if (tx.dialect === 'postgres') {
        await tx.exec(`
          TRUNCATE TABLE
            audit_logs,
            notifications,
            business_decisions,
            contracts,
            incidents,
            inspections,
            maintenance_records,
            owner_payments,
            expenses,
            payment_adjustments,
            payments,
            leases,
            bookings,
            vehicle_ownership_arrangements,
            vehicles,
            vehicle_owners,
            clients,
            users
          RESTART IDENTITY CASCADE;
        `);
      } else {
        await tx.exec(`
          DELETE FROM audit_logs;
          DELETE FROM notifications;
          DELETE FROM business_decisions;
          DELETE FROM contracts;
          DELETE FROM incidents;
          DELETE FROM inspections;
          DELETE FROM maintenance_records;
          DELETE FROM owner_payments;
          DELETE FROM expenses;
          DELETE FROM payment_adjustments;
          DELETE FROM payments;
          DELETE FROM leases;
          DELETE FROM bookings;
          DELETE FROM vehicle_ownership_arrangements;
          DELETE FROM vehicles;
          DELETE FROM vehicle_owners;
          DELETE FROM clients;
          DELETE FROM users;
        `);
      }
    }

    const storageDir = path.resolve(process.cwd(), 'storage', 'documents');
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true });
    }

    const sampleClientPdf = 'demo_client_agreement_LSE2026_001.txt';
    const sampleOwnerPdf = 'demo_owner_agreement_OWN_KDM412T.txt';
    const sampleClientText =
      'ILLUSTRATIVE DEMONSTRATION CLIENT LEASE AGREEMENT\nSubject to legal wording approval by Harold & Victor.\nLease Ref: LSE-2026-001\nVehicle: KDM 412T (Toyota Land Cruiser Prado)\nAgreed Rental Charge: KSh 20,000\nConditions: Return with full tank; damage assessed upon return inspection.\n';
    const sampleOwnerText =
      'CONFIDENTIAL BUSINESS-TO-VEHICLE-OWNER AGREEMENT (DEMONSTRATION)\nRestricted to Administrators (Harold & Victor).\nVehicle: KDM 412T\nOwner Payout Demonstration Example: KSh 12,000 per lease cycle (subject to confirmed contract terms).\n';
    fs.writeFileSync(path.join(storageDir, sampleClientPdf), sampleClientText, 'utf8');
    fs.writeFileSync(path.join(storageDir, sampleOwnerPdf), sampleOwnerText, 'utf8');
    const sampleClientBase64 = Buffer.from(sampleClientText, 'utf8').toString('base64');
    const sampleOwnerBase64 = Buffer.from(sampleOwnerText, 'utf8').toString('base64');

    const insertUserSql = `
      INSERT INTO users (username, full_name, email, role, password_hash, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `;

    const haroldId = (await tx.run(insertUserSql, 'harold', 'Harold Mwangi (Co-Owner)', 'harold@dragonkite.co.ke', 'ADMIN', hashPassword('HaroldDemo!2026'))).lastInsertRowid;
    const victorId = (await tx.run(insertUserSql, 'victor', 'Victor Ochieng (Co-Owner)', 'victor@dragonkite.co.ke', 'ADMIN', hashPassword('VictorDemo!2026'))).lastInsertRowid;
    const graceId = (await tx.run(insertUserSql, 'grace', 'Grace Wanjiku (Fleet Officer)', 'grace@dragonkite.co.ke', 'EMPLOYEE', hashPassword('EmployeeDemo!2026'))).lastInsertRowid;
    const davidId = (await tx.run(insertUserSql, 'david', 'David Kamau (Leasing Desk)', 'david@dragonkite.co.ke', 'EMPLOYEE', hashPassword('EmployeeDemo!2026'))).lastInsertRowid;
    await tx.run(insertUserSql, 'devops', 'Platform Demo User', 'devops@dragonkite.platform', 'ADMIN', hashPassword('DevOpsDemo!2026'));

    const insertOwnerSql = `
      INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
      VALUES (?, ?, ?, ?, ?, 1)
    `;
    const owner1Id = (await tx.run(insertOwnerSql, 'Demonstration Partner A (Private Fleet Owner)', '+254 712 000 101', 'partner.a@example.ke', 'DEMO-OWN-001', 'Illustrative external vehicle owner record — confirm final terms with Harold & Victor.')).lastInsertRowid;
    const owner2Id = (await tx.run(insertOwnerSql, 'Demonstration Partner B (Executive Holdings)', '+254 722 000 202', 'partner.b@example.ke', 'DEMO-OWN-002', 'Illustrative external fleet partner.')).lastInsertRowid;

    const insertVehicleSql = `
      INSERT INTO vehicles (
        registration_number, make, model, year, vin_or_chassis, category, color,
        current_mileage, condition_summary, status, daily_rate_cents,
        insurance_provider, insurance_policy_number, insurance_expiry_date,
        service_interval_km, next_service_mileage, next_service_date, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;

    const v1 = (await tx.run(insertVehicleSql, 'KDM 412T', 'Toyota', 'Land Cruiser Prado', 2022, 'JTEBR3FJ00K204120', 'SUV', 'Silver Metallic', 48200, 'Clean interior & exterior; minor scuff on rear bumper noted.', 'AVAILABLE', 1000000, 'Jubilee General Insurance', 'JUB-MOT-88412', dateOffsetDays(18), 10000, 50000, dateOffsetDays(14))).lastInsertRowid;
    const v2 = (await tx.run(insertVehicleSql, 'KDL 889R', 'Toyota', 'Corolla Axio', 2021, 'NZE161-7098891', 'Sedan', 'Pearl White', 61450, 'Good mechanical condition.', 'LEASED', 450000, 'APA Insurance Kenya', 'APA-COM-44901', dateOffsetDays(95), 10000, 65000, dateOffsetDays(28))).lastInsertRowid;
    const v3 = (await tx.run(insertVehicleSql, 'KDJ 204K', 'Subaru', 'Forester XT', 2020, 'SJG-044204', 'Crossover', 'Dark Grey', 74300, 'Currently overdue for return; inspection pending upon return.', 'OVERDUE', 650000, 'Britam General Insurance', 'BRT-910204', dateOffsetDays(12), 10000, 75000, dateOffsetDays(5))).lastInsertRowid;
    const v4 = (await tx.run(insertVehicleSql, 'KDN 115M', 'Mercedes-Benz', 'C200 Executive', 2023, 'W1K2060422R11500', 'Executive', 'Obsidian Black', 21900, 'Showroom condition; reserved for confirmed executive booking.', 'RESERVED', 1400000, 'ICEA Lion Insurance', 'ICEA-77115', dateOffsetDays(140), 10000, 30000, dateOffsetDays(60))).lastInsertRowid;
    const v5 = (await tx.run(insertVehicleSql, 'KDK 732P', 'Toyota', 'RAV4 Hybrid', 2021, 'AXAH54-007321', 'Crossover', 'Deep Navy', 54800, 'Scheduled 55,000 km brake pad & hybrid fluid service.', 'MAINTENANCE', 800000, 'UAP Old Mutual', 'UAP-55732', dateOffsetDays(62), 10000, 55000, dateOffsetDays(1))).lastInsertRowid;
    const v6 = (await tx.run(insertVehicleSql, 'KDG 591H', 'Mazda', 'CX-5 Touring', 2019, 'KF2P-305910', 'Crossover', 'Titanium Flash', 88400, 'Rear quarter panel repair in workshop after return inspection.', 'REPAIR', 600000, 'Jubilee General Insurance', 'JUB-MOT-33591', dateOffsetDays(45), 10000, 90000, dateOffsetDays(20))).lastInsertRowid;
    const v7 = (await tx.run(insertVehicleSql, 'KDH 308B', 'Toyota', 'Fielder Wagon', 2020, 'NZE161-883082', 'Sedan', 'Silver', 67200, 'Ready for immediate client collection.', 'AVAILABLE', 420000, 'APA Insurance Kenya', 'APA-COM-22308', dateOffsetDays(120), 10000, 70000, dateOffsetDays(35))).lastInsertRowid;
    const v8 = (await tx.run(insertVehicleSql, 'KDM 927V', 'Volkswagen', 'Tiguan R-Line', 2022, 'WVGZZZ5NZNW92700', 'SUV', 'Slate Grey', 39500, 'Temporarily held awaiting NTSA inspection renewal.', 'UNAVAILABLE', 950000, 'Britam General Insurance', 'BRT-910927', dateOffsetDays(9), 10000, 45000, dateOffsetDays(30))).lastInsertRowid;

    const insertOwnershipSql = `
      INSERT INTO vehicle_ownership_arrangements (
        vehicle_id, ownership_type, owner_id, acquisition_date, acquisition_cost_cents,
        financing_institution, total_loan_cents, outstanding_loan_cents, monthly_financing_cents,
        owner_payout_rule_note, confidential_notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;

    await tx.run(insertOwnershipSql, v1, 'EXTERNAL_OWNER', owner1Id, '2024-05-10', 0, null, 0, 0, 0, 'Illustrative demo: KSh 12,000 owner share on KSh 20,000 lease (confirm final split rule).', 'Demonstration external-owner arrangement matching business proposal example.');
    await tx.run(insertOwnershipSql, v2, 'BUSINESS_OWNED', null, '2023-03-14', 185000000, null, 0, 0, 0, '100% Business Owned — no external owner payout.', 'Wholly owned company sedan.');
    await tx.run(insertOwnershipSql, v3, 'FINANCED', null, '2023-11-01', 290000000, 'NCBA Asset Finance (Demo)', 210000000, 94500000, 7850000, 'Financed fleet asset — monthly loan obligation tracked.', 'Confirm exact financing interest allocation with Harold & Victor.');
    await tx.run(insertOwnershipSql, v4, 'EXTERNAL_OWNER', owner2Id, '2024-08-20', 0, null, 0, 0, 0, 'Illustrative external executive partner arrangement (pending final rules).', 'Executive fleet consignment.');
    await tx.run(insertOwnershipSql, v5, 'FINANCED', null, '2024-01-15', 340000000, 'KCB Asset Finance (Demo)', 240000000, 152000000, 8900000, 'Financed crossover — monthly bank obligation.', 'Active loan schedule.');
    await tx.run(insertOwnershipSql, v6, 'BUSINESS_OWNED', null, '2022-06-05', 220000000, null, 0, 0, 0, '100% Business Owned.', 'Paid off.');
    await tx.run(insertOwnershipSql, v7, 'BUSINESS_OWNED', null, '2023-09-12', 165000000, null, 0, 0, 0, '100% Business Owned.', 'High-utilisation economy wagon.');
    await tx.run(insertOwnershipSql, v8, 'EXTERNAL_OWNER', owner1Id, '2024-10-03', 0, null, 0, 0, 0, 'Illustrative external owner arrangement.', 'Awaiting annual inspection certificate.');

    const insertClientSql = `
      INSERT INTO clients (
        full_name, phone, email, national_id_or_passport, driver_license_no,
        address, is_returning, internal_notes, assessment_summary, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    const c1 = (await tx.run(insertClientSql, 'Demo Client 01 — Safari Logistics Ltd', '+254 711 234 501', 'fleet@safarilogistics.example', 'DEMO-ID-30112201', 'DL-KEN-88101', 'Westlands, Nairobi', 1, 'Corporate repeat client. Always pays via M-Pesa PayBill.', '2 completed leases on record, 0 late returns, 0 damage incidents.')).lastInsertRowid;
    const c2 = (await tx.run(insertClientSql, 'Demo Client 02 — Amina Hassan', '+254 722 345 602', 'amina.h@example.ke', 'DEMO-ID-29844102', 'DL-KEN-77202', 'Kilimani, Nairobi', 1, 'Returning individual client.', '1 completed lease, 1 active lease. Verified payment history.')).lastInsertRowid;
    const c3 = (await tx.run(insertClientSql, 'Demo Client 03 — Brian Mutua', '+254 733 456 703', 'b.mutua@example.ke', 'DEMO-ID-31455203', 'DL-KEN-66303', 'Kileleshwa, Nairobi', 1, 'Follow-up required on overdue return for KDJ 204K.', 'Documented late return on active lease LSE-2026-003; 1 prior minor speeding notice recorded.')).lastInsertRowid;
    const c4 = (await tx.run(insertClientSql, 'Demo Client 04 — Claire Njoroge', '+254 701 567 804', 'claire.n@example.ke', 'DEMO-ID-34900104', 'DL-KEN-55404', 'Karen, Nairobi', 0, 'First-time corporate executive booking.', 'New client — ID and driver license verified prior to upcoming collection.')).lastInsertRowid;
    const c5 = (await tx.run(insertClientSql, 'Demo Client 05 — Samuel Kiprop', '+254 720 678 905', 's.kiprop@example.ke', 'DEMO-ID-28561005', 'DL-KEN-44505', 'Lavington, Nairobi', 1, 'Returned KDG 591H with rear bumper damage.', '1 documented vehicle damage incident under review; repair charge pending confirmation.')).lastInsertRowid;

    const insertBookingSql = `
      INSERT INTO bookings (
        booking_ref, client_id, vehicle_id, collection_at, expected_return_at,
        duration_days, agreed_charge_cents, status, assigned_user_id, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    const b1 = (await tx.run(insertBookingSql, 'BKG-2026-001', c1, v1, isoOffsetDays(-12, 9), isoOffsetDays(-10, 17), 2, 2000000, 'CONVERTED', graceId, 'Converted to Lease LSE-2026-001 (Proposal Example).')).lastInsertRowid;
    const b2 = (await tx.run(insertBookingSql, 'BKG-2026-002', c2, v2, isoOffsetDays(-2, 8), isoOffsetDays(1, 15), 3, 1350000, 'CONVERTED', davidId, 'Converted to Lease LSE-2026-002. Expected back tomorrow 3:00 PM.')).lastInsertRowid;
    const b3 = (await tx.run(insertBookingSql, 'BKG-2026-003', c3, v3, isoOffsetDays(-5, 10), isoOffsetDays(-1, 16), 4, 2600000, 'CONVERTED', graceId, 'Converted to Lease LSE-2026-003.')).lastInsertRowid;
    await tx.run(insertBookingSql, 'BKG-2026-004', c4, v4, isoOffsetDays(1, 9), isoOffsetDays(4, 17), 3, 4200000, 'CONFIRMED', graceId, 'Confirmed executive reservation; collection tomorrow morning.');
    await tx.run(insertBookingSql, 'BKG-2026-005', c1, v7, isoOffsetDays(3, 10), isoOffsetDays(6, 10), 3, 1260000, 'ENQUIRY', davidId, 'Tentative client enquiry awaiting confirmation.');

    const insertLeaseSql = `
      INSERT INTO leases (
        lease_ref, booking_id, client_id, vehicle_id, collection_at, expected_return_at,
        actual_return_at, duration_days, agreed_charge_cents, terms_summary, status,
        collection_mileage, return_mileage, inspection_completed, assigned_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    const l1 = (await tx.run(insertLeaseSql, 'LSE-2026-001', b1, c1, v1, isoOffsetDays(-12, 9), isoOffsetDays(-10, 17), isoOffsetDays(-10, 16), 2, 2000000, 'Standard 2-day SUV lease (demo terms).', 'COMPLETED', 47800, 48200, 1, graceId)).lastInsertRowid;
    const l2 = (await tx.run(insertLeaseSql, 'LSE-2026-002', b2, c2, v2, isoOffsetDays(-2, 8), isoOffsetDays(1, 15), null, 3, 1350000, 'Standard 3-day sedan lease; expected return tomorrow 3:00 PM.', 'ACTIVE', 61020, null, 0, davidId)).lastInsertRowid;
    const l3 = (await tx.run(insertLeaseSql, 'LSE-2026-003', b3, c3, v3, isoOffsetDays(-5, 10), isoOffsetDays(-1, 16), null, 4, 2600000, '4-day SUV/Crossover lease; vehicle overdue.', 'OVERDUE', 73750, null, 0, graceId)).lastInsertRowid;
    const l4 = (await tx.run(insertLeaseSql, 'LSE-2026-004', null, c5, v6, isoOffsetDays(-8, 9), isoOffsetDays(-3, 17), isoOffsetDays(-3, 18), 5, 3000000, '5-day crossover lease; returned with rear panel damage.', 'COMPLETED', 87900, 88400, 1, davidId)).lastInsertRowid;
    const l5 = (await tx.run(insertLeaseSql, 'LSE-2026-005', null, c2, v7, isoOffsetDays(-20, 9), isoOffsetDays(-16, 17), isoOffsetDays(-16, 15), 4, 1680000, '4-day economy wagon lease.', 'COMPLETED', 66650, 67200, 1, graceId)).lastInsertRowid;

    const insertPaymentSql = `
      INSERT INTO payments (
        payment_ref, lease_id, client_id, vehicle_id, amount_charged_cents,
        amount_paid_cents, payment_date, payment_method, external_reference,
        verification_status, recorded_by_user_id, verified_by_user_id, verified_at, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await tx.run(insertPaymentSql, 'PAY-2026-001', l1, c1, v1, 2000000, 2000000, dateOffsetDays(-12), 'MPESA_PAYBILL', 'UJK812DEMO1', 'VERIFIED', graceId, haroldId, isoOffsetDays(-12, 11), 'Full upfront M-Pesa payment verified by Harold (Proposal Demo Example).');
    await tx.run(insertPaymentSql, 'PAY-2026-002', l2, c2, v2, 1350000, 800000, dateOffsetDays(-2), 'MPESA_PAYBILL', 'UJK904DEMO2', 'VERIFIED', davidId, victorId, isoOffsetDays(-2, 10), 'Partial payment (KSh 8,000) verified; KSh 5,500 balance remaining.');
    await tx.run(insertPaymentSql, 'PAY-2026-003', l2, c2, v2, 1350000, 550000, dateOffsetDays(0), 'BANK_TRANSFER', 'EQBK-772019-DEMO', 'RECORDED_UNVERIFIED', davidId, null, null, 'Balance transfer recorded by employee — awaiting bank statement verification.');
    await tx.run(insertPaymentSql, 'PAY-2026-004', l3, c3, v3, 2600000, 1500000, dateOffsetDays(-5), 'MPESA_PAYBILL', 'UJK551DEMO4', 'VERIFIED', graceId, haroldId, isoOffsetDays(-5, 14), 'Initial partial deposit verified; KSh 11,000 balance outstanding.');
    await tx.run(insertPaymentSql, 'PAY-2026-005', l4, c5, v6, 3000000, 3000000, dateOffsetDays(-8), 'BANK_TRANSFER', 'KCB-440192-DEMO', 'VERIFIED', davidId, victorId, isoOffsetDays(-8, 12), 'Base lease charge verified; damage repair assessment separate.');
    await tx.run(insertPaymentSql, 'PAY-2026-006', l5, c2, v7, 1680000, 1680000, dateOffsetDays(-20), 'MPESA_PAYBILL', 'UJK110DEMO6', 'VERIFIED', graceId, haroldId, isoOffsetDays(-20, 13), 'Full payment verified.');

    const insertOwnerPaymentSql = `
      INSERT INTO owner_payments (
        vehicle_id, owner_id, lease_id, amount_due_cents, amount_paid_cents,
        status, due_date, paid_date, payment_reference, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await tx.run(insertOwnerPaymentSql, v1, owner1Id, l1, 1200000, 1200000, 'PAID', dateOffsetDays(-9), dateOffsetDays(-9), 'OWN-PAY-DEMO-001', 'Illustrative owner payout (KSh 12,000) matching business proposal example.');
    await tx.run(insertOwnerPaymentSql, v4, owner2Id, null, 2500000, 0, 'DUE', dateOffsetDays(5), null, null, 'Pending owner payout scheduled for executive consignment.');

    const insertExpenseSql = `
      INSERT INTO expenses (
        vehicle_id, category, description, amount_cents, expense_date,
        reference, recorded_by_user_id, is_reversed, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
    `;
    await tx.run(insertExpenseSql, v1, 'MAINTENANCE', 'Post-lease wash, oil top-up & inspection consumables (Proposal Demo Example)', 500000, dateOffsetDays(-10), 'EXP-DEMO-001', haroldId);
    await tx.run(insertExpenseSql, v2, 'INSURANCE', 'Monthly prorated comprehensive insurance allocation (Demo)', 420000, dateOffsetDays(-15), 'EXP-DEMO-002', victorId);
    await tx.run(insertExpenseSql, v3, 'FINANCING', 'Monthly NCBA asset finance installment (Demo)', 7850000, dateOffsetDays(-4), 'EXP-DEMO-003', haroldId);
    await tx.run(insertExpenseSql, v5, 'MAINTENANCE', '55,000 km scheduled brake pad & hybrid service (Demo)', 1450000, dateOffsetDays(0), 'EXP-DEMO-004', victorId);
    await tx.run(insertExpenseSql, v6, 'REPAIR', 'Rear quarter panel bodywork & paint repair estimate (Demo)', 1850000, dateOffsetDays(-2), 'EXP-DEMO-005', haroldId);
    await tx.run(insertExpenseSql, v7, 'OPERATING', 'Routine tyre rotation & alignment (Demo)', 320000, dateOffsetDays(-16), 'EXP-DEMO-006', haroldId);

    const insertMaintSql = `
      INSERT INTO maintenance_records (
        vehicle_id, record_type, title, description, mileage_at_service,
        scheduled_date, completed_date, status, cost_cents, recorded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await tx.run(insertMaintSql, v1, 'SCHEDULED_SERVICE', '50,000 km Major Service (Upcoming)', 'Oil, filters, suspension check due at 50,000 km.', 48200, dateOffsetDays(14), null, 'UPCOMING', 0, graceId);
    await tx.run(insertMaintSql, v5, 'SCHEDULED_SERVICE', '55,000 km Hybrid & Brake Service', 'Brake pads replacement and hybrid cooling fluid flush.', 54800, dateOffsetDays(0), null, 'IN_PROGRESS', 1450000, victorId);
    await tx.run(insertMaintSql, v6, 'REPAIR', 'Rear Quarter Panel Bodywork', 'Bodywork repair following return inspection damage finding.', 88400, dateOffsetDays(-2), null, 'IN_PROGRESS', 1850000, haroldId);
    await tx.run(insertMaintSql, v7, 'SCHEDULED_SERVICE', 'Tyre Rotation & Wheel Alignment', 'Completed routine tyre service.', 67200, dateOffsetDays(-16), dateOffsetDays(-16), 'COMPLETED', 320000, graceId);

    const insertInspSql = `
      INSERT INTO inspections (
        vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
        damage_found, damage_description, estimated_repair_cost_cents, inspected_by_user_id, inspected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    await tx.run(insertInspSql, v1, l1, 'COLLECTION', 47800, 'Clean exterior, full fuel tank, spare wheel verified.', 0, null, 0, graceId, isoOffsetDays(-12, 9));
    await tx.run(insertInspSql, v1, l1, 'RETURN', 48200, 'Returned clean and on time; no new damage.', 0, null, 0, graceId, isoOffsetDays(-10, 16));
    await tx.run(insertInspSql, v2, l2, 'COLLECTION', 61020, 'Clean condition, all documents in glovebox.', 0, null, 0, davidId, isoOffsetDays(-2, 8));
    await tx.run(insertInspSql, v3, l3, 'COLLECTION', 73750, 'Verified body condition prior to dispatch.', 0, null, 0, graceId, isoOffsetDays(-5, 10));
    await tx.run(insertInspSql, v6, l4, 'RETURN', 88400, 'Dent and paint scrape observed on rear left quarter panel.', 1, 'Rear left quarter panel dent (~18 cm) and tail-light scuff.', 1850000, davidId, isoOffsetDays(-3, 18));

    const insertIncidentSql = `
      INSERT INTO incidents (
        vehicle_id, client_id, lease_id, incident_type, occurred_at, description,
        evidence_note, client_liable, charge_amount_cents, resolution_status, recorded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await tx.run(insertIncidentSql, v3, c3, l3, 'LATE_RETURN', isoOffsetDays(-1, 16), 'Vehicle KDJ 204K not returned by expected time (yesterday 16:00). Client contacted via phone.', 'Lease LSE-2026-003 expected return timestamp elapsed; call log recorded.', 1, 0, 'OPEN', graceId);
    await tx.run(insertIncidentSql, v6, c5, l4, 'VEHICLE_DAMAGE', isoOffsetDays(-3, 18), 'Rear left quarter panel damage identified during return inspection.', 'Return inspection report + workshop estimate (KSh 18,500).', 1, 1850000, 'UNDER_REVIEW', davidId);
    await tx.run(insertIncidentSql, v3, c3, null, 'SPEEDING', isoOffsetDays(-35, 14), 'Previous NTSA speed camera notice along Mombasa Road during earlier enquiry period.', 'Verified traffic notice reference NTSA-DEMO-409.', 1, 0, 'RESOLVED', haroldId);

    const insertContractSql = `
      INSERT INTO contracts (
        contract_ref, contract_scope, vehicle_id, client_id, owner_id, lease_id,
        title, terms_text, document_filename, stored_filename, document_mime, document_size,
        document_data_base64, uploaded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await tx.run(insertContractSql, 'CTR-CLI-2026-001', 'CLIENT_LEASE', v1, c1, null, l1, 'Client Lease Agreement — KDM 412T (Safari Logistics)', 'Standard client-facing lease template (pending formal legal wording sign-off by Harold & Victor). Covers collection condition, return schedule, and damage liability.', 'demo_client_agreement_LSE2026_001.txt', sampleClientPdf, 'text/plain', Buffer.byteLength(sampleClientText, 'utf8'), sampleClientBase64, graceId);
    await tx.run(insertContractSql, 'CTR-CLI-2026-002', 'CLIENT_LEASE', v2, c2, null, l2, 'Client Lease Agreement — KDL 889R (Amina Hassan)', 'Standard 3-day client lease agreement. Expected return tomorrow 3:00 PM.', null, null, null, null, null, davidId);
    await tx.run(insertContractSql, 'CTR-OWN-2026-001', 'OWNER_AGREEMENT', v1, null, owner1Id, null, 'Confidential Owner Consignment Agreement — KDM 412T', 'CONFIDENTIAL: Business-to-Vehicle-Owner agreement between Dragonkite Kenya Ltd and Demonstration Partner A. Restricted strictly to Administrators.', 'demo_owner_agreement_OWN_KDM412T.txt', sampleOwnerPdf, 'text/plain', Buffer.byteLength(sampleOwnerText, 'utf8'), sampleOwnerBase64, haroldId);

    const decCount = await tx.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM business_decisions');
    if (!decCount || decCount.cnt === 0) {
      await seedBusinessDecisions(tx);
    }

    await tx.run(
      `
      INSERT INTO audit_logs (user_id, username_snapshot, user_role_snapshot, action, entity_type, entity_id, context_note)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      haroldId,
      'harold',
      'ADMIN',
      'SYSTEM_SEED_DEMO',
      'SYSTEM',
      'DEMO_DATASET',
      'Initialised illustrative demonstration dataset (including KSh 20,000 / 12,000 / 5,000 / 3,000 proposal example).'
    );
  });
}

export async function clearDemonstrationDataOnly(db: AppDatabase): Promise<Record<string, number>> {
  const demoFilesToRemove: string[] = [];

  const counts = await db.transaction(async (tx) => {
    const fileRows = await tx.queryAll<{ stored_filename: string | null }>(
      'SELECT stored_filename FROM contracts WHERE is_demo = 1 AND stored_filename IS NOT NULL'
    );
    for (const r of fileRows) {
      if (r.stored_filename) demoFilesToRemove.push(path.basename(r.stored_filename));
    }

    const removed: Record<string, number> = {};
    removed.contracts = (await tx.run('DELETE FROM contracts WHERE is_demo = 1')).changes;
    removed.incidents = (await tx.run('DELETE FROM incidents WHERE is_demo = 1')).changes;
    removed.inspections = (
      await tx.run(`
        DELETE FROM inspections
        WHERE lease_id IN (SELECT id FROM leases WHERE is_demo = 1)
           OR vehicle_id IN (SELECT id FROM vehicles WHERE is_demo = 1)
      `)
    ).changes;
    removed.maintenance = (await tx.run('DELETE FROM maintenance_records WHERE is_demo = 1')).changes;
    removed.ownerPayments = (await tx.run('DELETE FROM owner_payments WHERE is_demo = 1')).changes;
    removed.expenses = (await tx.run('DELETE FROM expenses WHERE is_demo = 1')).changes;
    removed.paymentAdjustments = (
      await tx.run('DELETE FROM payment_adjustments WHERE payment_id IN (SELECT id FROM payments WHERE is_demo = 1)')
    ).changes;
    removed.payments = (await tx.run('DELETE FROM payments WHERE is_demo = 1')).changes;
    removed.leases = (await tx.run('DELETE FROM leases WHERE is_demo = 1')).changes;
    removed.bookings = (await tx.run('DELETE FROM bookings WHERE is_demo = 1')).changes;
    removed.ownershipArrangements = (
      await tx.run('DELETE FROM vehicle_ownership_arrangements WHERE is_demo = 1')
    ).changes;
    removed.vehicles = (
      await tx.run(`
        DELETE FROM vehicles WHERE is_demo = 1
          AND id NOT IN (SELECT vehicle_id FROM bookings)
          AND id NOT IN (SELECT vehicle_id FROM leases)
          AND id NOT IN (SELECT vehicle_id FROM maintenance_records)
          AND id NOT IN (SELECT vehicle_id FROM incidents)
          AND id NOT IN (SELECT vehicle_id FROM inspections)
      `)
    ).changes;
    removed.owners = (
      await tx.run(`
        DELETE FROM vehicle_owners WHERE is_demo = 1
          AND id NOT IN (SELECT owner_id FROM owner_payments)
          AND id NOT IN (SELECT owner_id FROM vehicle_ownership_arrangements WHERE owner_id IS NOT NULL)
      `)
    ).changes;
    removed.clients = (
      await tx.run(`
        DELETE FROM clients WHERE is_demo = 1
          AND id NOT IN (SELECT client_id FROM bookings)
          AND id NOT IN (SELECT client_id FROM leases)
      `)
    ).changes;
    removed.notifications = (await tx.run('DELETE FROM notifications')).changes;
    return removed;
  });

  const storageDir = path.resolve(process.cwd(), 'storage', 'documents');
  if (fs.existsSync(storageDir)) {
    for (const file of demoFilesToRemove) {
      const target = path.resolve(storageDir, file);
      if (target.startsWith(storageDir + path.sep) && fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
  }

  return counts;
}

export const DEMO_USERNAMES = ['harold', 'victor', 'grace', 'david', 'devops'] as const;

export async function cleanupProductionDemonstrationData(db: AppDatabase): Promise<{
  removedCounts: Record<string, number>;
  removedFiles: string[];
}> {
  const filesToDelete = new Set<string>();

  const removedCounts = await db.transaction(async (tx) => {
    const fileRows = await tx.queryAll<{ stored_filename: string | null }>(
      'SELECT stored_filename FROM contracts WHERE is_demo = 1 AND stored_filename IS NOT NULL'
    );
    for (const row of fileRows) {
      if (row.stored_filename) filesToDelete.add(path.basename(row.stored_filename));
    }

    const removed: Record<string, number> = {};
    removed.contracts = (await tx.run('DELETE FROM contracts WHERE is_demo = 1')).changes;
    removed.incidents = (await tx.run('DELETE FROM incidents WHERE is_demo = 1')).changes;
    removed.inspections = (
      await tx.run(`
        DELETE FROM inspections
        WHERE lease_id IN (SELECT id FROM leases WHERE is_demo = 1)
           OR vehicle_id IN (SELECT id FROM vehicles WHERE is_demo = 1)
      `)
    ).changes;
    removed.maintenance_records = (await tx.run('DELETE FROM maintenance_records WHERE is_demo = 1')).changes;
    removed.owner_payments = (await tx.run('DELETE FROM owner_payments WHERE is_demo = 1')).changes;
    removed.expenses = (await tx.run('DELETE FROM expenses WHERE is_demo = 1')).changes;
    removed.payment_adjustments = (
      await tx.run('DELETE FROM payment_adjustments WHERE payment_id IN (SELECT id FROM payments WHERE is_demo = 1)')
    ).changes;
    removed.payments = (await tx.run('DELETE FROM payments WHERE is_demo = 1')).changes;
    removed.leases = (await tx.run('DELETE FROM leases WHERE is_demo = 1')).changes;
    removed.bookings = (await tx.run('DELETE FROM bookings WHERE is_demo = 1')).changes;
    removed.vehicle_ownership_arrangements = (
      await tx.run('DELETE FROM vehicle_ownership_arrangements WHERE is_demo = 1')
    ).changes;
    removed.vehicles = (
      await tx.run(`
        DELETE FROM vehicles WHERE is_demo = 1
          AND id NOT IN (SELECT vehicle_id FROM bookings)
          AND id NOT IN (SELECT vehicle_id FROM leases)
          AND id NOT IN (SELECT vehicle_id FROM maintenance_records)
          AND id NOT IN (SELECT vehicle_id FROM incidents)
          AND id NOT IN (SELECT vehicle_id FROM inspections)
      `)
    ).changes;
    removed.vehicle_owners = (
      await tx.run(`
        DELETE FROM vehicle_owners WHERE is_demo = 1
          AND id NOT IN (SELECT owner_id FROM owner_payments)
          AND id NOT IN (SELECT owner_id FROM vehicle_ownership_arrangements WHERE owner_id IS NOT NULL)
      `)
    ).changes;
    removed.clients = (
      await tx.run(`
        DELETE FROM clients WHERE is_demo = 1
          AND id NOT IN (SELECT client_id FROM bookings)
          AND id NOT IN (SELECT client_id FROM leases)
      `)
    ).changes;
    removed.business_decisions = (await tx.run('DELETE FROM business_decisions WHERE is_demo = 1')).changes;
    removed.notifications = (await tx.run('DELETE FROM notifications')).changes;
    removed.users = (
      await tx.run("DELETE FROM users WHERE LOWER(username) IN ('harold', 'victor', 'grace', 'david', 'devops') AND LOWER(username) != 'stevedev' AND role != 'PLATFORM_DEVELOPER'")
    ).changes;
    removed.audit_logs = (
      await tx.run(
        "DELETE FROM audit_logs WHERE action = 'SYSTEM_SEED_DEMO' OR action LIKE 'DEMO_%' OR entity_id = 'DEMO_DATASET'"
      )
    ).changes;

    return removed;
  });

  const removedFiles: string[] = [];
  const storageDir = path.resolve(process.cwd(), 'storage', 'documents');
  if (fs.existsSync(storageDir)) {
    for (const entry of fs.readdirSync(storageDir)) {
      if (entry.startsWith('demo_') || filesToDelete.has(entry)) {
        const target = path.resolve(storageDir, entry);
        if (target.startsWith(storageDir + path.sep) && fs.existsSync(target)) {
          fs.unlinkSync(target);
          removedFiles.push(entry);
        }
      }
    }
  }

  return { removedCounts, removedFiles };
}

