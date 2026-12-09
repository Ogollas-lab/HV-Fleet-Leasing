import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cleanupProductionDemonstrationData, initDb } from './db.ts';

const ALL_TABLES = [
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
] as const;

async function main() {
  const sqliteFile = path.resolve(process.cwd(), 'car_leasing.db');
  if (!process.env.DATABASE_URL?.trim() && fs.existsSync(sqliteFile)) {
    const backupsDir = path.resolve(process.cwd(), 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupsDir, `car_leasing_pre_cleanup_${ts}.db`);
    const tmp = new DatabaseSync(sqliteFile);
    tmp.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    tmp.close();
    fs.copyFileSync(sqliteFile, backupPath);
    console.log(`Created pre-cleanup backup: ${backupPath}`);
  }

  const db = await initDb();
  try {
    const beforeCounts: Record<string, number> = {};
    for (const table of ALL_TABLES) {
      const row = await db.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM ${table}`);
      beforeCounts[table] = Number(row?.cnt ?? 0);
    }

    const { removedCounts, removedFiles } = await cleanupProductionDemonstrationData(db);

    const afterCounts: Record<string, number> = {};
    for (const table of ALL_TABLES) {
      const row = await db.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM ${table}`);
      afterCounts[table] = Number(row?.cnt ?? 0);
    }

    console.log(
      JSON.stringify(
        {
          status: 'ok',
          databaseEngine: db.dialect,
          beforeCounts,
          removedCounts,
          afterCounts,
          removedFiles,
        },
        null,
        2
      )
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Demo cleanup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
