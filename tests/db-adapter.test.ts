import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translateSqlPlaceholders } from '../server/db-adapter.ts';
import { createSqliteDatabase } from '../server/db-adapter.ts';
import {
  cleanupProductionDemonstrationData,
  createResilientDatabase,
  provisionPlatformDeveloperAccount,
  seedDemonstrationData,
} from '../server/db.ts';

describe('PostgreSQL Adapter & Supabase Security Checks', () => {
  it('1. Translates positional ? placeholders to $1, $2 while ignoring string literals', () => {
    const sql =
      "SELECT * FROM vehicles WHERE status = ? AND condition_summary != 'What''s wrong?' AND id != ?";
    const translated = translateSqlPlaceholders(sql);
    assert.equal(
      translated,
      "SELECT * FROM vehicles WHERE status = $1 AND condition_summary != 'What''s wrong?' AND id != $2"
    );
  });

  it('2. Supabase schema enables Row Level Security on all 24 tables', () => {
    const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');

    const expectedTables = [
      'users',
      'vehicle_owners',
      'vehicles',
      'vehicle_ownership_arrangements',
      'clients',
      'bookings',
      'leases',
      'payments',
      'payment_adjustments',
      'expenses',
      'owner_payments',
      'maintenance_records',
      'inspections',
      'incidents',
      'contracts',
      'notifications',
      'audit_logs',
      'business_decisions',
      'organisation_access_control',
      'organisation_access_history',
      'platform_support_sessions',
      'password_reset_tokens',
      'user_sessions',
      'user_security_notifications',
    ];

    assert.equal(expectedTables.length, 24);

    for (const table of expectedTables) {
      assert.ok(
        schemaSql.includes(`CREATE TABLE IF NOT EXISTS ${table} `),
        `Missing CREATE TABLE for ${table}`
      );
      assert.ok(
        schemaSql.includes(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`),
        `Missing RLS enablement for ${table}`
      );
    }
  });

  it('3. Frontend code never references server-only secrets or hardcoded demo/developer credentials', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(srcRoot);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(content.includes('DATABASE_URL'), false, `DATABASE_URL must never appear in ${file}`);
      assert.equal(content.includes('SERVICE_ROLE'), false, `Service role key must never appear in ${file}`);
      assert.equal(content.includes('SESSION_SECRET'), false, `SESSION_SECRET must never appear in ${file}`);
      assert.equal(content.includes('PLATFORM_DEVELOPER_PASSWORD'), false, `Developer password env must never appear in ${file}`);
      assert.equal(content.includes('PLATFORM_DEVELOPER_MFA_SECRET'), false, `Developer MFA env must never appear in ${file}`);
      assert.equal(content.includes('PLATFORM_DEVELOPER_PROVISION_TOKEN'), false, `Provision token env must never appear in ${file}`);
      assert.equal(content.includes('INITIAL_ADMIN_SETUP_TOKEN'), false, `Setup token env must never appear in ${file}`);
      assert.equal(content.includes('http://localhost'), false, `Hardcoded localhost URL must never appear in ${file}`);
      assert.equal(content.includes('HaroldDemo!2026'), false, `Demo credential must never appear in ${file}`);
      assert.equal(content.includes('VictorDemo!2026'), false, `Demo credential must never appear in ${file}`);
      assert.equal(content.includes('EmployeeDemo!2026'), false, `Demo credential must never appear in ${file}`);
      assert.equal(content.includes('DevOpsDemo!2026'), false, `Demo credential must never appear in ${file}`);
    }
  });

  it('4. Initializes a clean empty SQLite fallback with Dragonkite Kenya Ltd active org state', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-fallback-'));
    const sqlitePath = path.join(tmpDir, 'fallback.db');

    try {
      const { db, fallbackReason } = await createResilientDatabase({
        databaseUrl: 'postgresql://postgres:secret@nonexistent.invalid:5432/postgres',
        sqlitePath,
      });

      try {
        assert.equal(db.dialect, 'sqlite');
        assert.ok(fallbackReason && fallbackReason.length > 0);
        const userCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM users');
        assert.equal(Number(userCount?.cnt ?? -1), 0);
        const decisionCount = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM business_decisions');
        assert.equal(Number(decisionCount?.cnt ?? -1), 0);
        const orgRow = await db.queryOne<{ organisation_name: string; access_status: string }>(
          'SELECT organisation_name, access_status FROM organisation_access_control WHERE id = 1'
        );
        assert.equal(orgRow?.organisation_name, 'Dragonkite Kenya Ltd');
        assert.equal(orgRow?.access_status, 'ACTIVE');
      } finally {
        await db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('5. Production cleanup removes demo rows/users while preserving live records and SteveDev', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-cleanup-'));
    const sqlitePath = path.join(tmpDir, 'cleanup.db');

    try {
      const { db } = await createResilientDatabase({ databaseUrl: '', sqlitePath });
      try {
        await seedDemonstrationData(db, false);

        // Insert a genuine live admin user and live vehicle (is_demo = 0)
        await db.run(
          'INSERT INTO users (username, full_name, email, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          'org_director',
          'Organisation Director',
          'director@dragonkite.co.ke',
          'ADMIN',
          'placeholder-hash'
        );
        await db.run(
          `INSERT INTO vehicles (
            registration_number, make, model, year, vin_or_chassis, category, color,
            current_mileage, condition_summary, status, daily_rate_cents,
            insurance_provider, insurance_policy_number, insurance_expiry_date,
            service_interval_km, next_service_mileage, next_service_date, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          'KDX 100A',
          'Toyota',
          'Prado',
          2024,
          'LIVEVIN000100',
          'SUV',
          'Black',
          5000,
          'Brand new unit.',
          'AVAILABLE',
          1200000,
          'Jubilee',
          'POL-LIVE-1',
          '2027-12-31',
          10000,
          15000,
          '2027-06-30'
        );

        const result = await cleanupProductionDemonstrationData(db);
        assert.equal(result.removedCounts.users, 5);
        assert.equal(result.removedCounts.vehicles, 8);

        await provisionPlatformDeveloperAccount(db, {
          password: 'SteveDev!Strong#2026',
          email: 'stevedev@dragonkite.platform',
        });

        const secondCleanup = await cleanupProductionDemonstrationData(db);
        assert.equal(secondCleanup.removedCounts.users, 0);

        const remainingUsers = await db.queryAll<{ username: string; role: string }>(
          'SELECT username, role FROM users ORDER BY id ASC'
        );
        assert.deepEqual(
          remainingUsers.map((row) => ({ username: row.username, role: row.role })),
          [
            { username: 'org_director', role: 'ADMIN' },
            { username: 'SteveDev', role: 'PLATFORM_DEVELOPER' },
          ]
        );

        const remainingVehicles = await db.queryAll<{ registration_number: string }>(
          'SELECT registration_number FROM vehicles'
        );
        assert.deepEqual(
          remainingVehicles.map((row) => row.registration_number),
          ['KDX 100A']
        );
      } finally {
        await db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('6. Migrates legacy SQLite DEVELOPER role schema cleanly to PLATFORM_DEVELOPER', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-migrate-'));
    const sqlitePath = path.join(tmpDir, 'legacy.db');

    try {
      const legacyDb = createSqliteDatabase(sqlitePath);
      try {
        await legacyDb.exec(`
          CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            role TEXT NOT NULL CHECK(role IN ('ADMIN', 'EMPLOYEE', 'DEVELOPER')),
            password_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT,
            last_login_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE contracts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            contract_ref TEXT NOT NULL UNIQUE,
            contract_scope TEXT NOT NULL,
            title TEXT NOT NULL,
            terms_text TEXT NOT NULL
          );
          INSERT INTO users (username, full_name, email, role, password_hash)
          VALUES ('legacy_dev', 'Legacy Dev', 'dev@example.com', 'DEVELOPER', 'legacy-hash');
        `);
      } finally {
        await legacyDb.close();
      }

      const { db } = await createResilientDatabase({ databaseUrl: '', sqlitePath });
      try {
        const migrated = await db.queryOne<{ role: string; session_version: number }>(
          "SELECT role, session_version FROM users WHERE username = 'legacy_dev'"
        );
        assert.equal(migrated?.role, 'PLATFORM_DEVELOPER');
        assert.equal(Number(migrated?.session_version), 1);
      } finally {
        await db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('7. Provisions SteveDev once with first-login password change, prevents duplicates, and repairs inactive state without overwriting password', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-devprov-'));
    const sqlitePath = path.join(tmpDir, 'devprov.db');
    const prevEnvPass = process.env.PLATFORM_DEVELOPER_PASSWORD;
    const prevForceRotate = process.env.PLATFORM_DEVELOPER_FORCE_ROTATE;

    try {
      process.env.PLATFORM_DEVELOPER_PASSWORD = 'InitialDev#Pass!2026';
      delete process.env.PLATFORM_DEVELOPER_FORCE_ROTATE;

      const { db } = await createResilientDatabase({ databaseUrl: '', sqlitePath });
      try {
        const dev = await db.queryOne<{
          id: number;
          username: string;
          role: string;
          password_hash: string;
          is_active: number;
          must_change_password: number;
        }>("SELECT id, username, role, password_hash, is_active, must_change_password FROM users WHERE LOWER(username) = 'stevedev'");

        assert.ok(dev);
        assert.equal(dev.username, 'SteveDev');
        assert.equal(dev.role, 'PLATFORM_DEVELOPER');
        assert.equal(Number(dev.is_active), 1);
        assert.equal(Number(dev.must_change_password), 1);
        const originalHash = dev.password_hash;

        // DB-level trigger blocks disabling, suspending, or downgrading SteveDev directly in SQL
        await assert.rejects(async () => {
          await db.run('UPDATE users SET is_active = 0 WHERE id = ?', dev.id);
        }, /SUPER_ADMIN_PROTECTED/);

        // Simulate brute-force lock + different env password on subsequent boot: password MUST NOT be overwritten, lock MUST be repaired
        await db.run(
          "UPDATE users SET locked_until = '2099-01-01T00:00:00Z', failed_login_attempts = 5 WHERE id = ?",
          dev.id
        );
        process.env.PLATFORM_DEVELOPER_PASSWORD = 'DifferentEnv#Pass!9999';

        const { ensurePlatformDeveloperProvisioned } = await import('../server/db.ts');
        await ensurePlatformDeveloperProvisioned(db);

        const repaired = await db.queryAll<{
          id: number;
          password_hash: string;
          is_active: number;
          locked_until: string | null;
          failed_login_attempts: number;
        }>("SELECT id, password_hash, is_active, locked_until, failed_login_attempts FROM users WHERE role = 'PLATFORM_DEVELOPER'");

        assert.equal(repaired.length, 1);
        assert.equal(repaired[0].password_hash, originalHash);
        assert.equal(Number(repaired[0].is_active), 1);
        assert.equal(repaired[0].locked_until, null);
        assert.equal(Number(repaired[0].failed_login_attempts), 0);
      } finally {
        await db.close();
      }
    } finally {
      if (prevEnvPass === undefined) delete process.env.PLATFORM_DEVELOPER_PASSWORD;
      else process.env.PLATFORM_DEVELOPER_PASSWORD = prevEnvPass;
      if (prevForceRotate === undefined) delete process.env.PLATFORM_DEVELOPER_FORCE_ROTATE;
      else process.env.PLATFORM_DEVELOPER_FORCE_ROTATE = prevForceRotate;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('8. Migrates legacy bookings and leases tables to add nullable journey columns without altering existing records', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-journey-mig-'));
    const sqlitePath = path.join(tmpDir, 'legacy-journey.db');

    try {
      const legacyDb = createSqliteDatabase(sqlitePath);
      try {
        await legacyDb.exec(`
          CREATE TABLE clients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            full_name TEXT NOT NULL,
            phone TEXT NOT NULL,
            national_id_or_passport TEXT NOT NULL UNIQUE,
            driver_license_no TEXT NOT NULL,
            address TEXT NOT NULL
          );
          CREATE TABLE vehicles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            registration_number TEXT NOT NULL UNIQUE,
            make TEXT NOT NULL,
            model TEXT NOT NULL,
            year INTEGER NOT NULL,
            vin_or_chassis TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL,
            color TEXT NOT NULL,
            current_mileage INTEGER NOT NULL,
            condition_summary TEXT NOT NULL,
            status TEXT NOT NULL,
            daily_rate_cents INTEGER NOT NULL,
            insurance_provider TEXT NOT NULL,
            insurance_policy_number TEXT NOT NULL,
            insurance_expiry_date TEXT NOT NULL,
            service_interval_km INTEGER NOT NULL,
            next_service_mileage INTEGER NOT NULL,
            next_service_date TEXT NOT NULL
          );
          CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            role TEXT NOT NULL CHECK(role IN ('ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER')),
            password_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT,
            last_login_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            booking_ref TEXT NOT NULL UNIQUE,
            client_id INTEGER NOT NULL,
            vehicle_id INTEGER NOT NULL,
            collection_at TEXT NOT NULL,
            expected_return_at TEXT NOT NULL,
            duration_days INTEGER NOT NULL,
            agreed_charge_cents INTEGER NOT NULL,
            status TEXT NOT NULL,
            assigned_user_id INTEGER,
            notes TEXT,
            is_demo INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE leases (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lease_ref TEXT NOT NULL UNIQUE,
            booking_id INTEGER,
            client_id INTEGER NOT NULL,
            vehicle_id INTEGER NOT NULL,
            collection_at TEXT NOT NULL,
            expected_return_at TEXT NOT NULL,
            actual_return_at TEXT,
            duration_days INTEGER NOT NULL,
            agreed_charge_cents INTEGER NOT NULL,
            terms_summary TEXT NOT NULL,
            status TEXT NOT NULL,
            collection_mileage INTEGER NOT NULL,
            return_mileage INTEGER,
            inspection_completed INTEGER NOT NULL DEFAULT 0,
            assigned_user_id INTEGER,
            is_demo INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO bookings (booking_ref, client_id, vehicle_id, collection_at, expected_return_at, duration_days, agreed_charge_cents, status)
          VALUES ('BKG-LEGACY-001', 1, 1, '2026-01-01T09:00:00Z', '2026-01-03T17:00:00Z', 2, 1500000, 'CONVERTED');
          INSERT INTO leases (lease_ref, booking_id, client_id, vehicle_id, collection_at, expected_return_at, duration_days, agreed_charge_cents, terms_summary, status, collection_mileage)
          VALUES ('LSE-LEGACY-001', 1, 1, 1, '2026-01-01T09:00:00Z', '2026-01-03T17:00:00Z', 2, 1500000, 'Legacy terms', 'COMPLETED', 20000);
        `);
      } finally {
        await legacyDb.close();
      }

      const { db } = await createResilientDatabase({ databaseUrl: '', sqlitePath });
      try {
        const legacyBooking = await db.queryOne<{
          booking_ref: string;
          destination: string | null;
          purpose_of_hire: string | null;
          purpose_other_detail: string | null;
          journey_description: string | null;
        }>("SELECT booking_ref, destination, purpose_of_hire, purpose_other_detail, journey_description FROM bookings WHERE booking_ref = 'BKG-LEGACY-001'");
        assert.ok(legacyBooking);
        assert.equal(legacyBooking.destination, null);
        assert.equal(legacyBooking.purpose_of_hire, null);
        assert.equal(legacyBooking.purpose_other_detail, null);
        assert.equal(legacyBooking.journey_description, null);

        const legacyLease = await db.queryOne<{
          lease_ref: string;
          destination: string | null;
          purpose_of_hire: string | null;
          purpose_other_detail: string | null;
          journey_description: string | null;
        }>("SELECT lease_ref, destination, purpose_of_hire, purpose_other_detail, journey_description FROM leases WHERE lease_ref = 'LSE-LEGACY-001'");
        assert.ok(legacyLease);
        assert.equal(legacyLease.destination, null);
        assert.equal(legacyLease.purpose_of_hire, null);
        assert.equal(legacyLease.purpose_other_detail, null);
        assert.equal(legacyLease.journey_description, null);
      } finally {
        await db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
