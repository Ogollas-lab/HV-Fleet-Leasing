import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { translateSqlPlaceholders } from '../server/db-adapter.ts';
import { createResilientDatabase } from '../server/db.ts';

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

  it('2. Supabase schema enables Row Level Security on all 18 tables', () => {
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
    ];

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

  it('3. Frontend code never references server-only database secrets', () => {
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
      assert.equal(content.includes('http://localhost'), false, `Hardcoded localhost URL must never appear in ${file}`);
    }
  });

  it('4. Falls back cleanly to SQLite when PostgreSQL DATABASE_URL is unreachable', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-fleet-fallback-'));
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
        assert.ok((userCount?.cnt ?? 0) >= 3);
      } finally {
        await db.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
