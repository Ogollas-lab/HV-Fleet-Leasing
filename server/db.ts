import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './security.ts';
import { UNRESOLVED_DECISIONS } from './services.ts';

const DB_PATH = path.resolve(process.cwd(), 'car_leasing.db');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  dbInstance = new DatabaseSync(DB_PATH);
  dbInstance.exec('PRAGMA foreign_keys = ON;');
  dbInstance.exec('PRAGMA journal_mode = WAL;');
  initializeSchema(dbInstance);

  const userCount = dbInstance.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (userCount.cnt === 0) {
    seedDemonstrationData(dbInstance, false);
  }
  const decisionCount = dbInstance.prepare('SELECT COUNT(*) as cnt FROM business_decisions').get() as { cnt: number };
  if (decisionCount.cnt === 0) {
    seedBusinessDecisions(dbInstance);
  }
  return dbInstance;
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'EMPLOYEE', 'DEVELOPER')),
      password_hash TEXT NOT NULL,
      permissions_override_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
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

    CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
    CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_dates ON bookings(vehicle_id, collection_at, expected_return_at);
    CREATE INDEX IF NOT EXISTS idx_leases_vehicle_status ON leases(vehicle_id, status);
    CREATE INDEX IF NOT EXISTS idx_payments_lease ON payments(lease_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_vehicle ON expenses(vehicle_id);
    CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_records(vehicle_id, status);
    CREATE INDEX IF NOT EXISTS idx_incidents_client ON incidents(client_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'permissions_override_json')) {
    db.exec('ALTER TABLE users ADD COLUMN permissions_override_json TEXT;');
  }
}

export function seedBusinessDecisions(db: DatabaseSync): void {
  const insert = db.prepare(`
    INSERT INTO business_decisions (
      id, topic, category, impact, current_placeholder, proposed_resolution, owner, status, is_demo
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 1)
  `);
  for (const d of UNRESOLVED_DECISIONS) {
    insert.run(d.id, d.topic, d.category, d.impact, d.currentPlaceholder, d.owner, d.status);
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

export function seedDemonstrationData(db: DatabaseSync, wipeExisting: boolean): void {
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (wipeExisting) {
      db.exec(`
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

    // Create sample PDF document files for contracts
    const storageDir = path.resolve(process.cwd(), 'storage', 'documents');
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true });
    }

    const sampleClientPdf = 'demo_client_agreement_LSE2026_001.txt';
    const sampleOwnerPdf = 'demo_owner_agreement_OWN_KDM412T.txt';
    fs.writeFileSync(
      path.join(storageDir, sampleClientPdf),
      'ILLUSTRATIVE DEMONSTRATION CLIENT LEASE AGREEMENT\nSubject to legal wording approval by Harold & Victor.\nLease Ref: LSE-2026-001\nVehicle: KDM 412T (Toyota Land Cruiser Prado)\nAgreed Rental Charge: KSh 20,000\nConditions: Return with full tank; damage assessed upon return inspection.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(storageDir, sampleOwnerPdf),
      'CONFIDENTIAL BUSINESS-TO-VEHICLE-OWNER AGREEMENT (DEMONSTRATION)\nRestricted to Administrators (Harold & Victor).\nVehicle: KDM 412T\nOwner Payout Demonstration Example: KSh 12,000 per lease cycle (subject to confirmed contract terms).\n',
      'utf8'
    );

    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, email, role, password_hash, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);

    const haroldId = Number(
      insertUser.run('harold', 'Harold Mwangi (Co-Owner)', 'harold@hvleasing.co.ke', 'ADMIN', hashPassword('HaroldDemo!2026')).lastInsertRowid
    );
    const victorId = Number(
      insertUser.run('victor', 'Victor Ochieng (Co-Owner)', 'victor@hvleasing.co.ke', 'ADMIN', hashPassword('VictorDemo!2026')).lastInsertRowid
    );
    const graceId = Number(
      insertUser.run('grace', 'Grace Wanjiku (Fleet Officer)', 'grace@hvleasing.co.ke', 'EMPLOYEE', hashPassword('EmployeeDemo!2026')).lastInsertRowid
    );
    const davidId = Number(
      insertUser.run('david', 'David Kamau (Leasing Desk)', 'david@hvleasing.co.ke', 'EMPLOYEE', hashPassword('EmployeeDemo!2026')).lastInsertRowid
    );
    const devopsId = Number(
      insertUser.run('devops', 'System Developer (Technical)', 'devops@hvleasing.co.ke', 'DEVELOPER', hashPassword('DevOpsDemo!2026')).lastInsertRowid
    );

    // Vehicle Owners (Confidential)
    const insertOwner = db.prepare(`
      INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    const owner1Id = Number(insertOwner.run('Demonstration Partner A (Private Fleet Owner)', '+254 712 000 101', 'partner.a@example.ke', 'DEMO-OWN-001', 'Illustrative external vehicle owner record — confirm final terms with Harold & Victor.',).lastInsertRowid);
    const owner2Id = Number(insertOwner.run('Demonstration Partner B (Executive Holdings)', '+254 722 000 202', 'partner.b@example.ke', 'DEMO-OWN-002', 'Illustrative external fleet partner.',).lastInsertRowid);

    // Vehicles (8 vehicles covering all 7 statuses)
    const insertVehicle = db.prepare(`
      INSERT INTO vehicles (
        registration_number, make, model, year, vin_or_chassis, category, color,
        current_mileage, condition_summary, status, daily_rate_cents,
        insurance_provider, insurance_policy_number, insurance_expiry_date,
        service_interval_km, next_service_mileage, next_service_date, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const v1 = Number(insertVehicle.run('KDM 412T', 'Toyota', 'Land Cruiser Prado', 2022, 'JTEBR3FJ00K204120', 'SUV', 'Silver Metallic', 48200, 'Clean interior & exterior; minor scuff on rear bumper noted.', 'AVAILABLE', 1000000, 'Jubilee General Insurance', 'JUB-MOT-88412', dateOffsetDays(18), 10000, 50000, dateOffsetDays(14)).lastInsertRowid);
    const v2 = Number(insertVehicle.run('KDL 889R', 'Toyota', 'Corolla Axio', 2021, 'NZE161-7098891', 'Sedan', 'Pearl White', 61450, 'Good mechanical condition.', 'LEASED', 450000, 'APA Insurance Kenya', 'APA-COM-44901', dateOffsetDays(95), 10000, 65000, dateOffsetDays(28)).lastInsertRowid);
    const v3 = Number(insertVehicle.run('KDJ 204K', 'Subaru', 'Forester XT', 2020, 'SJG-044204', 'Crossover', 'Dark Grey', 74300, 'Currently overdue for return; inspection pending upon return.', 'OVERDUE', 650000, 'Britam General Insurance', 'BRT-910204', dateOffsetDays(12), 10000, 75000, dateOffsetDays(5)).lastInsertRowid);
    const v4 = Number(insertVehicle.run('KDN 115M', 'Mercedes-Benz', 'C200 Executive', 2023, 'W1K2060422R11500', 'Executive', 'Obsidian Black', 21900, 'Showroom condition; reserved for confirmed executive booking.', 'RESERVED', 1400000, 'ICEA Lion Insurance', 'ICEA-77115', dateOffsetDays(140), 10000, 30000, dateOffsetDays(60)).lastInsertRowid);
    const v5 = Number(insertVehicle.run('KDK 732P', 'Toyota', 'RAV4 Hybrid', 2021, 'AXAH54-007321', 'Crossover', 'Deep Navy', 54800, 'Scheduled 55,000 km brake pad & hybrid fluid service.', 'MAINTENANCE', 800000, 'UAP Old Mutual', 'UAP-55732', dateOffsetDays(62), 10000, 55000, dateOffsetDays(1)).lastInsertRowid);
    const v6 = Number(insertVehicle.run('KDG 591H', 'Mazda', 'CX-5 Touring', 2019, 'KF2P-305910', 'Crossover', 'Titanium Flash', 88400, 'Rear quarter panel repair in workshop after return inspection.', 'REPAIR', 600000, 'Jubilee General Insurance', 'JUB-MOT-33591', dateOffsetDays(45), 10000, 90000, dateOffsetDays(20)).lastInsertRowid);
    const v7 = Number(insertVehicle.run('KDH 308B', 'Toyota', 'Fielder Wagon', 2020, 'NZE161-883082', 'Sedan', 'Silver', 67200, 'Ready for immediate client collection.', 'AVAILABLE', 420000, 'APA Insurance Kenya', 'APA-COM-22308', dateOffsetDays(120), 10000, 70000, dateOffsetDays(35)).lastInsertRowid);
    const v8 = Number(insertVehicle.run('KDM 927V', 'Volkswagen', 'Tiguan R-Line', 2022, 'WVGZZZ5NZNW92700', 'SUV', 'Slate Grey', 39500, 'Temporarily held awaiting NTSA inspection renewal.', 'UNAVAILABLE', 950000, 'Britam General Insurance', 'BRT-910927', dateOffsetDays(9), 10000, 45000, dateOffsetDays(30)).lastInsertRowid);

    // Ownership & Financing Arrangements (Confidential - Admin Only)
    const insertOwnership = db.prepare(`
      INSERT INTO vehicle_ownership_arrangements (
        vehicle_id, ownership_type, owner_id, acquisition_date, acquisition_cost_cents,
        financing_institution, total_loan_cents, outstanding_loan_cents, monthly_financing_cents,
        owner_payout_rule_note, confidential_notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    // v1 uses exact business proposal example: 20k revenue, 12k owner payment, 5k expenses -> 3k contribution
    insertOwnership.run(v1, 'EXTERNAL_OWNER', owner1Id, '2024-05-10', 0, null, 0, 0, 0, 'Illustrative demo: KSh 12,000 owner share on KSh 20,000 lease (confirm final split rule).', 'Demonstration external-owner arrangement matching business proposal example.');
    insertOwnership.run(v2, 'BUSINESS_OWNED', null, '2023-03-14', 185000000, null, 0, 0, 0, '100% Business Owned — no external owner payout.', 'Wholly owned company sedan.');
    insertOwnership.run(v3, 'FINANCED', null, '2023-11-01', 290000000, 'NCBA Asset Finance (Demo)', 210000000, 94500000, 7850000, 'Financed fleet asset — monthly loan obligation tracked.', 'Confirm exact financing interest allocation with Harold & Victor.');
    insertOwnership.run(v4, 'EXTERNAL_OWNER', owner2Id, '2024-08-20', 0, null, 0, 0, 0, 'Illustrative external executive partner arrangement (pending final rules).', 'Executive fleet consignment.');
    insertOwnership.run(v5, 'FINANCED', null, '2024-01-15', 340000000, 'KCB Asset Finance (Demo)', 240000000, 152000000, 8900000, 'Financed crossover — monthly bank obligation.', 'Active loan schedule.');
    insertOwnership.run(v6, 'BUSINESS_OWNED', null, '2022-06-05', 220000000, null, 0, 0, 0, '100% Business Owned.', 'Paid off.');
    insertOwnership.run(v7, 'BUSINESS_OWNED', null, '2023-09-12', 165000000, null, 0, 0, 0, '100% Business Owned.', 'High-utilisation economy wagon.');
    insertOwnership.run(v8, 'EXTERNAL_OWNER', owner1Id, '2024-10-03', 0, null, 0, 0, 0, 'Illustrative external owner arrangement.', 'Awaiting annual inspection certificate.');

    // Clients (Demonstration Records)
    const insertClient = db.prepare(`
      INSERT INTO clients (
        full_name, phone, email, national_id_or_passport, driver_license_no,
        address, is_returning, internal_notes, assessment_summary, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const c1 = Number(insertClient.run('Demo Client 01 — Safari Logistics Ltd', '+254 711 234 501', 'fleet@safarilogistics.example', 'DEMO-ID-30112201', 'DL-KEN-88101', 'Westlands, Nairobi', 1, 'Corporate repeat client. Always pays via M-Pesa PayBill.', '2 completed leases on record, 0 late returns, 0 damage incidents.',).lastInsertRowid);
    const c2 = Number(insertClient.run('Demo Client 02 — Amina Hassan', '+254 722 345 602', 'amina.h@example.ke', 'DEMO-ID-29844102', 'DL-KEN-77202', 'Kilimani, Nairobi', 1, 'Returning individual client.', '1 completed lease, 1 active lease. Verified payment history.',).lastInsertRowid);
    const c3 = Number(insertClient.run('Demo Client 03 — Brian Mutua', '+254 733 456 703', 'b.mutua@example.ke', 'DEMO-ID-31455203', 'DL-KEN-66303', 'Kileleshwa, Nairobi', 1, 'Follow-up required on overdue return for KDJ 204K.', 'Documented late return on active lease LSE-2026-003; 1 prior minor speeding notice recorded.',).lastInsertRowid);
    const c4 = Number(insertClient.run('Demo Client 04 — Claire Njoroge', '+254 701 567 804', 'claire.n@example.ke', 'DEMO-ID-34900104', 'DL-KEN-55404', 'Karen, Nairobi', 0, 'First-time corporate executive booking.', 'New client — ID and driver license verified prior to upcoming collection.',).lastInsertRowid);
    const c5 = Number(insertClient.run('Demo Client 05 — Samuel Kiprop', '+254 720 678 905', 's.kiprop@example.ke', 'DEMO-ID-28561005', 'DL-KEN-44505', 'Lavington, Nairobi', 1, 'Returned KDG 591H with rear bumper damage.', '1 documented vehicle damage incident under review; repair charge pending confirmation.',).lastInsertRowid);

    // Bookings
    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        booking_ref, client_id, vehicle_id, collection_at, expected_return_at,
        duration_days, agreed_charge_cents, status, assigned_user_id, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const b1 = Number(insertBooking.run('BKG-2026-001', c1, v1, isoOffsetDays(-12, 9), isoOffsetDays(-10, 17), 2, 2000000, 'CONVERTED', graceId, 'Converted to Lease LSE-2026-001 (Proposal Example).').lastInsertRowid);
    const b2 = Number(insertBooking.run('BKG-2026-002', c2, v2, isoOffsetDays(-2, 8), isoOffsetDays(1, 15), 3, 1350000, 'CONVERTED', davidId, 'Converted to Lease LSE-2026-002. Expected back tomorrow 3:00 PM.').lastInsertRowid);
    const b3 = Number(insertBooking.run('BKG-2026-003', c3, v3, isoOffsetDays(-5, 10), isoOffsetDays(-1, 16), 4, 2600000, 'CONVERTED', graceId, 'Converted to Lease LSE-2026-003.').lastInsertRowid);
    insertBooking.run('BKG-2026-004', c4, v4, isoOffsetDays(1, 9), isoOffsetDays(4, 17), 3, 4200000, 'CONFIRMED', graceId, 'Confirmed executive reservation; collection tomorrow morning.');
    insertBooking.run('BKG-2026-005', c1, v7, isoOffsetDays(3, 10), isoOffsetDays(6, 10), 3, 1260000, 'ENQUIRY', davidId, 'Tentative client enquiry awaiting confirmation.');

    // Leases
    const insertLease = db.prepare(`
      INSERT INTO leases (
        lease_ref, booking_id, client_id, vehicle_id, collection_at, expected_return_at,
        actual_return_at, duration_days, agreed_charge_cents, terms_summary, status,
        collection_mileage, return_mileage, inspection_completed, assigned_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    // Lease 1: Completed (Proposal Example: KSh 20,000 revenue)
    const l1 = Number(insertLease.run('LSE-2026-001', b1, c1, v1, isoOffsetDays(-12, 9), isoOffsetDays(-10, 17), isoOffsetDays(-10, 16), 2, 2000000, 'Standard 2-day SUV lease (demo terms).', 'COMPLETED', 47800, 48200, 1, graceId).lastInsertRowid);
    // Lease 2: Active, due tomorrow 15:00
    const l2 = Number(insertLease.run('LSE-2026-002', b2, c2, v2, isoOffsetDays(-2, 8), isoOffsetDays(1, 15), null, 3, 1350000, 'Standard 3-day sedan lease; expected return tomorrow 3:00 PM.', 'ACTIVE', 61020, null, 0, davidId).lastInsertRowid);
    // Lease 3: Overdue! Expected return was yesterday
    const l3 = Number(insertLease.run('LSE-2026-003', b3, c3, v3, isoOffsetDays(-5, 10), isoOffsetDays(-1, 16), null, 4, 2600000, '4-day SUV/Crossover lease; vehicle overdue.', 'OVERDUE', 73750, null, 0, graceId).lastInsertRowid);
    // Lease 4: Returned pending inspection (damage reported on return of KDG 591H)
    const l4 = Number(insertLease.run('LSE-2026-004', null, c5, v6, isoOffsetDays(-8, 9), isoOffsetDays(-3, 17), isoOffsetDays(-3, 18), 5, 3000000, '5-day crossover lease; returned with rear panel damage.', 'COMPLETED', 87900, 88400, 1, davidId).lastInsertRowid);
    // Lease 5: Completed economy lease for KDH 308B
    const l5 = Number(insertLease.run('LSE-2026-005', null, c2, v7, isoOffsetDays(-20, 9), isoOffsetDays(-16, 17), isoOffsetDays(-16, 15), 4, 1680000, '4-day economy wagon lease.', 'COMPLETED', 66650, 67200, 1, graceId).lastInsertRowid);

    // Payments
    const insertPayment = db.prepare(`
      INSERT INTO payments (
        payment_ref, lease_id, client_id, vehicle_id, amount_charged_cents, amount_paid_cents,
        payment_date, payment_method, external_reference, verification_status,
        recorded_by_user_id, verified_by_user_id, verified_at, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertPayment.run('PAY-2026-001', l1, c1, v1, 2000000, 2000000, dateOffsetDays(-12), 'MPESA_PAYBILL', 'UJK812DEMO1', 'VERIFIED', graceId, haroldId, isoOffsetDays(-12, 11), 'Full upfront M-Pesa payment verified by Harold (Proposal Demo Example).');
    insertPayment.run('PAY-2026-002', l2, c2, v2, 1350000, 800000, dateOffsetDays(-2), 'MPESA_PAYBILL', 'UJK904DEMO2', 'VERIFIED', davidId, victorId, isoOffsetDays(-2, 10), 'Partial payment (KSh 8,000) verified; KSh 5,500 balance remaining.');
    insertPayment.run('PAY-2026-003', l2, c2, v2, 1350000, 550000, dateOffsetDays(0), 'BANK_TRANSFER', 'EQBK-772019-DEMO', 'RECORDED_UNVERIFIED', davidId, null, null, 'Balance transfer recorded by employee — awaiting bank statement verification.');
    insertPayment.run('PAY-2026-004', l3, c3, v3, 2600000, 1500000, dateOffsetDays(-5), 'MPESA_PAYBILL', 'UJK551DEMO4', 'VERIFIED', graceId, haroldId, isoOffsetDays(-5, 14), 'Initial partial deposit verified; KSh 11,000 balance outstanding.');
    insertPayment.run('PAY-2026-005', l4, c5, v6, 3000000, 3000000, dateOffsetDays(-8), 'BANK_TRANSFER', 'KCB-440192-DEMO', 'VERIFIED', davidId, victorId, isoOffsetDays(-8, 12), 'Base lease charge verified; damage repair assessment separate.');
    insertPayment.run('PAY-2026-006', l5, c2, v7, 1680000, 1680000, dateOffsetDays(-20), 'MPESA_PAYBILL', 'UJK110DEMO6', 'VERIFIED', graceId, haroldId, isoOffsetDays(-20, 13), 'Full payment verified.');

    // Owner Payments (Confidential - Admin Only)
    const insertOwnerPayment = db.prepare(`
      INSERT INTO owner_payments (
        vehicle_id, owner_id, lease_id, amount_due_cents, amount_paid_cents,
        status, due_date, paid_date, payment_reference, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    // Proposal Example: KSh 12,000 owner payment on KDM 412T
    insertOwnerPayment.run(v1, owner1Id, l1, 1200000, 1200000, 'PAID', dateOffsetDays(-9), dateOffsetDays(-9), 'OWN-PAY-DEMO-001', 'Illustrative owner payout (KSh 12,000) matching business proposal example.');
    insertOwnerPayment.run(v4, owner2Id, null, 2500000, 0, 'DUE', dateOffsetDays(5), null, null, 'Pending owner payout scheduled for executive consignment.');

    // Expenses (Confidential - Admin Only)
    const insertExpense = db.prepare(`
      INSERT INTO expenses (
        vehicle_id, category, description, amount_cents, expense_date,
        reference, recorded_by_user_id, is_reversed, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
    `);
    // Proposal Example: KSh 5,000 other expenses on KDM 412T -> KSh 20k - 12k - 5k = 3k contribution!
    insertExpense.run(v1, 'MAINTENANCE', 'Post-lease wash, oil top-up & inspection consumables (Proposal Demo Example)', 500000, dateOffsetDays(-10), 'EXP-DEMO-001', haroldId);
    insertExpense.run(v2, 'INSURANCE', 'Monthly prorated comprehensive insurance allocation (Demo)', 420000, dateOffsetDays(-15), 'EXP-DEMO-002', victorId);
    insertExpense.run(v3, 'FINANCING', 'Monthly NCBA asset finance installment (Demo)', 7850000, dateOffsetDays(-4), 'EXP-DEMO-003', haroldId);
    insertExpense.run(v5, 'MAINTENANCE', '55,000 km scheduled brake pad & hybrid service (Demo)', 1450000, dateOffsetDays(0), 'EXP-DEMO-004', victorId);
    insertExpense.run(v6, 'REPAIR', 'Rear quarter panel bodywork & paint repair estimate (Demo)', 1850000, dateOffsetDays(-2), 'EXP-DEMO-005', haroldId);
    insertExpense.run(v7, 'OPERATING', 'Routine tyre rotation & alignment (Demo)', 320000, dateOffsetDays(-16), 'EXP-DEMO-006', haroldId);

    // Maintenance Records
    const insertMaint = db.prepare(`
      INSERT INTO maintenance_records (
        vehicle_id, record_type, title, description, mileage_at_service,
        scheduled_date, completed_date, status, cost_cents, recorded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertMaint.run(v1, 'SCHEDULED_SERVICE', '50,000 km Major Service (Upcoming)', 'Oil, filters, suspension check due at 50,000 km.', 48200, dateOffsetDays(14), null, 'UPCOMING', 0, graceId);
    insertMaint.run(v5, 'SCHEDULED_SERVICE', '55,000 km Hybrid & Brake Service', 'Brake pads replacement and hybrid cooling fluid flush.', 54800, dateOffsetDays(0), null, 'IN_PROGRESS', 1450000, victorId);
    insertMaint.run(v6, 'REPAIR', 'Rear Quarter Panel Bodywork', 'Bodywork repair following return inspection damage finding.', 88400, dateOffsetDays(-2), null, 'IN_PROGRESS', 1850000, haroldId);
    insertMaint.run(v7, 'SCHEDULED_SERVICE', 'Tyre Rotation & Wheel Alignment', 'Completed routine tyre service.', 67200, dateOffsetDays(-16), dateOffsetDays(-16), 'COMPLETED', 320000, graceId);

    // Inspections
    const insertInsp = db.prepare(`
      INSERT INTO inspections (
        vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
        damage_found, damage_description, estimated_repair_cost_cents, inspected_by_user_id, inspected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertInsp.run(v1, l1, 'COLLECTION', 47800, 'Clean exterior, full fuel tank, spare wheel verified.', 0, null, 0, graceId, isoOffsetDays(-12, 9));
    insertInsp.run(v1, l1, 'RETURN', 48200, 'Returned clean and on time; no new damage.', 0, null, 0, graceId, isoOffsetDays(-10, 16));
    insertInsp.run(v2, l2, 'COLLECTION', 61020, 'Clean condition, all documents in glovebox.', 0, null, 0, davidId, isoOffsetDays(-2, 8));
    insertInsp.run(v3, l3, 'COLLECTION', 73750, 'Verified body condition prior to dispatch.', 0, null, 0, graceId, isoOffsetDays(-5, 10));
    insertInsp.run(v6, l4, 'RETURN', 88400, 'Dent and paint scrape observed on rear left quarter panel.', 1, 'Rear left quarter panel dent (~18 cm) and tail-light scuff.', 1850000, davidId, isoOffsetDays(-3, 18));

    // Incidents
    const insertIncident = db.prepare(`
      INSERT INTO incidents (
        vehicle_id, client_id, lease_id, incident_type, occurred_at, description,
        evidence_note, client_liable, charge_amount_cents, resolution_status, recorded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertIncident.run(v3, c3, l3, 'LATE_RETURN', isoOffsetDays(-1, 16), 'Vehicle KDJ 204K not returned by expected time (yesterday 16:00). Client contacted via phone.', 'Lease LSE-2026-003 expected return timestamp elapsed; call log recorded.', 1, 0, 'OPEN', graceId);
    insertIncident.run(v6, c5, l4, 'VEHICLE_DAMAGE', isoOffsetDays(-3, 18), 'Rear left quarter panel damage identified during return inspection.', 'Return inspection report + workshop estimate (KSh 18,500).', 1, 1850000, 'UNDER_REVIEW', davidId);
    insertIncident.run(v3, c3, null, 'SPEEDING', isoOffsetDays(-35, 14), 'Previous NTSA speed camera notice along Mombasa Road during earlier enquiry period.', 'Verified traffic notice reference NTSA-DEMO-409.', 1, 0, 'RESOLVED', haroldId);

    // Contracts
    const insertContract = db.prepare(`
      INSERT INTO contracts (
        contract_ref, contract_scope, vehicle_id, client_id, owner_id, lease_id,
        title, terms_text, document_filename, stored_filename, document_mime, document_size,
        uploaded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertContract.run('CTR-CLI-2026-001', 'CLIENT_LEASE', v1, c1, null, l1, 'Client Lease Agreement — KDM 412T (Safari Logistics)', 'Standard client-facing lease template (pending formal legal wording sign-off by Harold & Victor). Covers collection condition, return schedule, and damage liability.', 'demo_client_agreement_LSE2026_001.txt', sampleClientPdf, 'text/plain', 310, graceId);
    insertContract.run('CTR-CLI-2026-002', 'CLIENT_LEASE', v2, c2, null, l2, 'Client Lease Agreement — KDL 889R (Amina Hassan)', 'Standard 3-day client lease agreement. Expected return tomorrow 3:00 PM.', null, null, null, null, davidId);
    insertContract.run('CTR-OWN-2026-001', 'OWNER_AGREEMENT', v1, null, owner1Id, null, 'Confidential Owner Consignment Agreement — KDM 412T', 'CONFIDENTIAL: Business-to-Vehicle-Owner agreement between HV Leasing and Demonstration Partner A. Restricted strictly to Harold & Victor.', 'demo_owner_agreement_OWN_KDM412T.txt', sampleOwnerPdf, 'text/plain', 268, haroldId);

    // Seed 25 governance & unresolved business decisions
    const decCount = (db.prepare('SELECT COUNT(*) as cnt FROM business_decisions').get() as { cnt: number }).cnt;
    if (decCount === 0) {
      seedBusinessDecisions(db);
    }

    // Initial Audit Log entry
    db.prepare(`
      INSERT INTO audit_logs (user_id, username_snapshot, user_role_snapshot, action, entity_type, entity_id, context_note)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(haroldId, 'harold', 'ADMIN', 'SYSTEM_SEED_DEMO', 'SYSTEM', 'DEMO_DATASET', 'Initialised illustrative demonstration dataset (including KSh 20,000 / 12,000 / 5,000 / 3,000 proposal example).');

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function clearDemonstrationDataOnly(db: DatabaseSync): Record<string, number> {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const counts: Record<string, number> = {};
    counts.contracts = Number(db.prepare('DELETE FROM contracts WHERE is_demo = 1').run().changes);
    counts.incidents = Number(db.prepare('DELETE FROM incidents WHERE is_demo = 1').run().changes);
    counts.inspections = Number(
      db.prepare(`
        DELETE FROM inspections
        WHERE lease_id IN (SELECT id FROM leases WHERE is_demo = 1)
           OR vehicle_id IN (SELECT id FROM vehicles WHERE is_demo = 1)
      `).run().changes
    );
    counts.maintenance = Number(db.prepare('DELETE FROM maintenance_records WHERE is_demo = 1').run().changes);
    counts.ownerPayments = Number(db.prepare('DELETE FROM owner_payments WHERE is_demo = 1').run().changes);
    counts.expenses = Number(db.prepare('DELETE FROM expenses WHERE is_demo = 1').run().changes);
    counts.paymentAdjustments = Number(
      db.prepare('DELETE FROM payment_adjustments WHERE payment_id IN (SELECT id FROM payments WHERE is_demo = 1)').run().changes
    );
    counts.payments = Number(db.prepare('DELETE FROM payments WHERE is_demo = 1').run().changes);
    counts.leases = Number(db.prepare('DELETE FROM leases WHERE is_demo = 1').run().changes);
    counts.bookings = Number(db.prepare('DELETE FROM bookings WHERE is_demo = 1').run().changes);
    counts.ownershipArrangements = Number(
      db.prepare('DELETE FROM vehicle_ownership_arrangements WHERE is_demo = 1').run().changes
    );
    counts.vehicles = Number(
      db.prepare(`
        DELETE FROM vehicles WHERE is_demo = 1
          AND id NOT IN (SELECT vehicle_id FROM bookings)
          AND id NOT IN (SELECT vehicle_id FROM leases)
          AND id NOT IN (SELECT vehicle_id FROM maintenance_records)
          AND id NOT IN (SELECT vehicle_id FROM incidents)
          AND id NOT IN (SELECT vehicle_id FROM inspections)
      `).run().changes
    );
    counts.owners = Number(
      db.prepare(`
        DELETE FROM vehicle_owners WHERE is_demo = 1
          AND id NOT IN (SELECT owner_id FROM owner_payments)
      `).run().changes
    );
    counts.clients = Number(
      db.prepare(`
        DELETE FROM clients WHERE is_demo = 1
          AND id NOT IN (SELECT client_id FROM bookings)
          AND id NOT IN (SELECT client_id FROM leases)
      `).run().changes
    );
    counts.notifications = Number(db.prepare('DELETE FROM notifications').run().changes);
    db.exec('COMMIT;');
    return counts;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
