import express from 'express';
import { clearDemonstrationDataOnly, getDb, seedDemonstrationData } from './db.ts';
import {
  PERMISSION_CATALOG,
  ROLE_PERMISSIONS,
  checkLoginRateLimit,
  clearAuthCookies,
  clearLoginFailures,
  getDocumentStoragePath,
  getSessionCookieFromRequest,
  hasPermission,
  hashPassword,
  recordLoginFailure,
  requireAuth,
  requirePermission,
  requireRole,
  resolveUserPermissions,
  saveValidatedBase64Document,
  setAuthCookies,
  signSessionToken,
  validateCsrf,
  validatePermissionList,
  verifyPassword,
  verifySessionToken,
  type RequestWithUser,
} from './security.ts';
import {
  UNRESOLVED_DECISIONS,
  checkVehicleSchedulingConflict,
  computeLeaseFinancials,
  computeVehicleProfitability,
  refreshOperationalStatusesAndNotifications,
  writeAuditLog,
} from './services.ts';
import type { AuthenticatedUser, UserRole } from './types.ts';

export function createApiRouter(): express.Router {
  const router = express.Router();

  // Populate req.authUser from signed HttpOnly cookie
  router.use((req: RequestWithUser, _res, next) => {
    const token = getSessionCookieFromRequest(req);
    const payload = verifySessionToken(token);
    if (payload) {
      const db = getDb();
      const row = db
        .prepare('SELECT id, username, full_name, email, role, permissions_override_json, is_active FROM users WHERE id = ?')
        .get(payload.uid) as
        | {
            id: number;
            username: string;
            full_name: string;
            email: string;
            role: UserRole;
            permissions_override_json: string | null;
            is_active: number;
          }
        | undefined;
      if (row && row.is_active === 1) {
        const resolved = resolveUserPermissions(row.role, row.permissions_override_json);
        req.authUser = {
          id: row.id,
          username: row.username,
          fullName: row.full_name,
          email: row.email,
          role: row.role,
          permissions: resolved.permissions,
          hasCustomPermissions: resolved.hasCustomPermissions,
          isActive: row.is_active === 1,
        };
      }
    }
    next();
  });

  // Validate CSRF token on all state-changing routes (after login/logout exemptions)
  router.use(validateCsrf);

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'hv-fleet-leasing' });
  });

  // ---------------- AUTHENTICATION ----------------
  router.post('/auth/login', (req: RequestWithUser, res) => {
    const { username, password } = req.body ?? {};
    const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!cleanUser || !cleanPass) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const rateKey = `${req.ip || 'local'}:${cleanUser}`;
    const rateCheck = checkLoginRateLimit(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    const db = getDb();
    const userRow = db
      .prepare('SELECT id, username, full_name, email, role, permissions_override_json, password_hash, is_active FROM users WHERE LOWER(username) = ?')
      .get(cleanUser) as
      | {
          id: number;
          username: string;
          full_name: string;
          email: string;
          role: UserRole;
          permissions_override_json: string | null;
          password_hash: string;
          is_active: number;
        }
      | undefined;

    if (!userRow || !verifyPassword(cleanPass, userRow.password_hash)) {
      recordLoginFailure(rateKey);
      writeAuditLog(db, {
        usernameSnapshot: cleanUser,
        roleSnapshot: 'UNKNOWN',
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'USER',
        entityId: userRow?.id ?? null,
        contextNote: 'Invalid credentials submitted.',
        ipAddress: req.ip,
      });
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (userRow.is_active !== 1) {
      res.status(403).json({ error: 'This user account has been deactivated by an Administrator.' });
      return;
    }

    clearLoginFailures(rateKey);
    db.prepare("UPDATE users SET last_login_at = datetime('now'), failed_login_attempts = 0 WHERE id = ?").run(userRow.id);

    const resolvedLoginPerms = resolveUserPermissions(userRow.role, userRow.permissions_override_json);
    const authUser: AuthenticatedUser = {
      id: userRow.id,
      username: userRow.username,
      fullName: userRow.full_name,
      email: userRow.email,
      role: userRow.role,
      permissions: resolvedLoginPerms.permissions,
      hasCustomPermissions: resolvedLoginPerms.hasCustomPermissions,
      isActive: true,
    };

    const token = signSessionToken(userRow.id, userRow.role);
    setAuthCookies(req, res, token);

    writeAuditLog(db, {
      user: authUser,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: userRow.id,
      contextNote: `Signed in as ${userRow.role}.`,
      ipAddress: req.ip,
    });

    res.json({ user: authUser, sessionToken: token });
  });

  router.post('/auth/logout', (req: RequestWithUser, res) => {
    const db = getDb();
    if (req.authUser) {
      writeAuditLog(db, {
        user: req.authUser,
        action: 'AUTH_LOGOUT',
        entityType: 'USER',
        entityId: req.authUser.id,
        contextNote: 'User signed out.',
        ipAddress: req.ip,
      });
    }
    clearAuthCookies(req, res);
    res.json({ ok: true });
  });

  router.get('/auth/me', (req: RequestWithUser, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Not authenticated.' });
      return;
    }
    res.json({ user: req.authUser });
  });

  router.post('/auth/change-password', requireAuth, (req: RequestWithUser, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const db = getDb();
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.authUser!.id) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.authUser!.id);
    writeAuditLog(db, {
      user: req.authUser,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: req.authUser!.id,
      contextNote: 'Password updated by authenticated user.',
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // ---------------- DASHBOARD ----------------
  router.get('/dashboard', requireAuth, (req: RequestWithUser, res) => {
    const db = getDb();
    refreshOperationalStatusesAndNotifications(db);
    const user = req.authUser!;

    const statusRows = db
      .prepare('SELECT status, COUNT(*) as count FROM vehicles GROUP BY status')
      .all() as Array<{ status: string; count: number }>;

    const fleetSummary: Record<string, number> = {
      TOTAL: 0,
      AVAILABLE: 0,
      RESERVED: 0,
      LEASED: 0,
      OVERDUE: 0,
      MAINTENANCE: 0,
      REPAIR: 0,
      UNAVAILABLE: 0,
    };
    for (const r of statusRows) {
      fleetSummary[r.status] = r.count;
      fleetSummary.TOTAL += r.count;
    }

    const upcomingReturns = db.prepare(`
      SELECT l.id, l.lease_ref, l.expected_return_at, l.status, l.agreed_charge_cents,
             v.id as vehicle_id, v.registration_number, v.make, v.model,
             c.id as client_id, c.full_name as client_name, c.phone as client_phone
      FROM leases l
      JOIN vehicles v ON v.id = l.vehicle_id
      JOIN clients c ON c.id = l.client_id
      WHERE l.status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION')
      ORDER BY l.expected_return_at ASC
    `).all();

    const upcomingBookings = db.prepare(`
      SELECT b.id, b.booking_ref, b.collection_at, b.expected_return_at, b.status, b.agreed_charge_cents,
             v.registration_number, v.make, v.model,
             c.full_name as client_name, c.is_returning
      FROM bookings b
      JOIN vehicles v ON v.id = b.vehicle_id
      JOIN clients c ON c.id = b.client_id
      WHERE b.status IN ('CONFIRMED', 'ENQUIRY')
      ORDER BY b.collection_at ASC
      LIMIT 10
    `).all();

    const clientCounts = db.prepare(`
      SELECT
        SUM(CASE WHEN is_returning = 1 THEN 1 ELSE 0 END) as returning_clients,
        SUM(CASE WHEN is_returning = 0 THEN 1 ELSE 0 END) as new_clients,
        COUNT(*) as total_clients
      FROM clients
    `).get() as { returning_clients: number; new_clients: number; total_clients: number };

    const upcomingMaintenance = db.prepare(`
      SELECT m.id, m.title, m.record_type, m.scheduled_date, m.status,
             v.id as vehicle_id, v.registration_number, v.make, v.model
      FROM maintenance_records m
      JOIN vehicles v ON v.id = m.vehicle_id
      WHERE m.status IN ('UPCOMING', 'IN_PROGRESS')
      ORDER BY m.scheduled_date ASC
      LIMIT 8
    `).all();

    const insuranceReminders = db.prepare(`
      SELECT id, registration_number, make, model, insurance_provider, insurance_expiry_date
      FROM vehicles
      ORDER BY insurance_expiry_date ASC
      LIMIT 6
    `).all();

    const recentPaymentsOperational = db.prepare(`
      SELECT p.id, p.payment_ref, p.amount_paid_cents, p.payment_method, p.external_reference,
             p.verification_status, p.payment_date, c.full_name as client_name, v.registration_number
      FROM payments p
      JOIN clients c ON c.id = p.client_id
      JOIN vehicles v ON v.id = p.vehicle_id
      ORDER BY p.created_at DESC
      LIMIT 6
    `).all();

    // Base operational response (safe for Employees and Developers)
    const responsePayload: Record<string, unknown> = {
      role: user.role,
      fleetSummary,
      clientCounts,
      upcomingReturns,
      upcomingBookings,
      upcomingMaintenance,
      insuranceReminders,
      recentPaymentsOperational,
    };

    // Strict backend separation: Financial, Owner, Profitability only for ADMIN
    if (user.role === 'ADMIN') {
      const revenueRow = db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN verification_status = 'VERIFIED' THEN amount_paid_cents ELSE 0 END), 0) as verified_revenue_cents,
          COALESCE(SUM(CASE WHEN verification_status = 'RECORDED_UNVERIFIED' THEN amount_paid_cents ELSE 0 END), 0) as unverified_payments_cents
        FROM payments
      `).get() as { verified_revenue_cents: number; unverified_payments_cents: number };

      const allLeases = db.prepare('SELECT id FROM leases').all() as Array<{ id: number }>;
      let outstandingClientBalancesCents = 0;
      for (const l of allLeases) {
        outstandingClientBalancesCents += computeLeaseFinancials(db, l.id).outstandingBalanceCents;
      }

      const ownerPayRow = db.prepare(`
        SELECT
          COALESCE(SUM(amount_due_cents - amount_paid_cents), 0) as owner_balance_due_cents,
          COALESCE(SUM(amount_due_cents), 0) as owner_total_due_cents
        FROM owner_payments
      `).get() as { owner_balance_due_cents: number; owner_total_due_cents: number };

      const financingRow = db.prepare(`
        SELECT
          COALESCE(SUM(outstanding_loan_cents), 0) as outstanding_financing_cents,
          COALESCE(SUM(monthly_financing_cents), 0) as monthly_financing_cents
        FROM vehicle_ownership_arrangements
      `).get() as { outstanding_financing_cents: number; monthly_financing_cents: number };

      const expensesRow = db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN is_reversed = 0 AND category IN ('MAINTENANCE', 'REPAIR') THEN amount_cents ELSE 0 END), 0) as maintenance_repair_expenses_cents,
          COALESCE(SUM(CASE WHEN is_reversed = 0 THEN amount_cents ELSE 0 END), 0) as total_expenses_cents
        FROM expenses
      `).get() as { maintenance_repair_expenses_cents: number; total_expenses_cents: number };

      const vehicles = db.prepare('SELECT id, registration_number, make, model FROM vehicles ORDER BY id ASC').all() as Array<{
        id: number;
        registration_number: string;
        make: string;
        model: string;
      }>;

      const vehicleProfitability = vehicles.map((v) => ({
        vehicleId: v.id,
        registrationNumber: v.registration_number,
        vehicleName: `${v.make} ${v.model}`,
        ...computeVehicleProfitability(db, v.id),
      }));

      const totalNetContributionCents = vehicleProfitability.reduce((sum, vp) => sum + vp.netContributionCents, 0);

      responsePayload.financialSummary = {
        verifiedRevenueCents: revenueRow.verified_revenue_cents,
        unverifiedPaymentsCents: revenueRow.unverified_payments_cents,
        outstandingClientBalancesCents,
        ownerBalanceDueCents: ownerPayRow.owner_balance_due_cents,
        ownerTotalDueCents: ownerPayRow.owner_total_due_cents,
        outstandingFinancingCents: financingRow.outstanding_financing_cents,
        monthlyFinancingCents: financingRow.monthly_financing_cents,
        maintenanceRepairExpensesCents: expensesRow.maintenance_repair_expenses_cents,
        totalExpensesCents: expensesRow.total_expenses_cents,
        totalNetContributionCents,
      };
      responsePayload.vehicleProfitability = vehicleProfitability;
    }

    if (user.role === 'DEVELOPER') {
      const auditCount = (db.prepare('SELECT COUNT(*) as cnt FROM audit_logs').get() as { cnt: number }).cnt;
      const openIncidents = (db.prepare("SELECT COUNT(*) as cnt FROM incidents WHERE resolution_status != 'RESOLVED'").get() as { cnt: number }).cnt;
      const pendingDecisions = (db.prepare("SELECT COUNT(*) as cnt FROM business_decisions WHERE status != 'APPROVED'").get() as { cnt: number }).cnt;
      responsePayload.technicalSummary = {
        databaseEngine: 'SQLite (WAL, Foreign Keys Enforced)',
        auditLogCount: auditCount,
        openIncidentsCount: openIncidents,
        unresolvedDecisionsCount: pendingDecisions,
        rbacEnforced: true,
      };
    }

    res.json(responsePayload);
  });

  // ---------------- VEHICLES ----------------
  router.get('/vehicles', requirePermission('view_vehicles'), (req: RequestWithUser, res) => {
    const db = getDb();
    refreshOperationalStatusesAndNotifications(db);

    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    let query = `
      SELECT v.*,
        (SELECT l.expected_return_at FROM leases l WHERE l.vehicle_id = v.id AND l.status IN ('ACTIVE', 'OVERDUE') ORDER BY l.id DESC LIMIT 1) as active_expected_return_at,
        (SELECT l.lease_ref FROM leases l WHERE l.vehicle_id = v.id AND l.status IN ('ACTIVE', 'OVERDUE') ORDER BY l.id DESC LIMIT 1) as active_lease_ref,
        (SELECT b.collection_at FROM bookings b WHERE b.vehicle_id = v.id AND b.status = 'CONFIRMED' ORDER BY b.collection_at ASC LIMIT 1) as next_booking_at
      FROM vehicles v
      WHERE 1=1
    `;
    const params: string[] = [];
    if (statusFilter && statusFilter !== 'ALL') {
      query += ' AND v.status = ?';
      params.push(statusFilter);
    }
    if (search) {
      query += ' AND (LOWER(v.registration_number) LIKE ? OR LOWER(v.make) LIKE ? OR LOWER(v.model) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    query += ' ORDER BY v.id ASC';

    const rows = db.prepare(query).all(...params) as Array<Record<string, unknown>>;
    const isAdmin = req.authUser!.role === 'ADMIN';

    const enriched = rows.map((v) => {
      if (!isAdmin) return v;
      const ownership = db
        .prepare(`
          SELECT voa.ownership_type, vo.owner_name
          FROM vehicle_ownership_arrangements voa
          LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
          WHERE voa.vehicle_id = ?
        `)
        .get(v.id as number);
      return {
        ...v,
        ownership: ownership || null,
        profitability: computeVehicleProfitability(db, v.id as number),
      };
    });

    res.json({ vehicles: enriched });
  });

  router.get('/vehicles/:id', requirePermission('view_vehicles'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid vehicle ID.' });
      return;
    }
    const db = getDb();
    const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
    if (!vehicle) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }

    const bookings = db.prepare(`
      SELECT b.*, c.full_name as client_name
      FROM bookings b JOIN clients c ON c.id = b.client_id
      WHERE b.vehicle_id = ? ORDER BY b.collection_at DESC
    `).all(id);

    const leases = db.prepare(`
      SELECT l.*, c.full_name as client_name
      FROM leases l JOIN clients c ON c.id = l.client_id
      WHERE l.vehicle_id = ? ORDER BY l.collection_at DESC
    `).all(id);

    const isAdmin = req.authUser!.role === 'ADMIN';

    const maintenance = db.prepare(`
      SELECT id, vehicle_id, record_type, title, description, mileage_at_service,
             scheduled_date, completed_date, status, created_at
             ${isAdmin ? ', cost_cents' : ''}
      FROM maintenance_records WHERE vehicle_id = ? ORDER BY scheduled_date DESC
    `).all(id);

    const inspections = db.prepare(`
      SELECT i.id, i.vehicle_id, i.lease_id, i.inspection_type, i.mileage_reading,
             i.condition_notes, i.damage_found, i.damage_description, i.inspected_at,
             u.full_name as inspector_name
             ${isAdmin ? ', i.estimated_repair_cost_cents' : ''}
      FROM inspections i
      LEFT JOIN users u ON u.id = i.inspected_by_user_id
      WHERE i.vehicle_id = ? ORDER BY i.inspected_at DESC
    `).all(id);

    const incidents = db.prepare(`
      SELECT inc.*, c.full_name as client_name
      FROM incidents inc
      LEFT JOIN clients c ON c.id = inc.client_id
      WHERE inc.vehicle_id = ? ORDER BY inc.occurred_at DESC
    `).all(id);

    const payload: Record<string, unknown> = {
      vehicle,
      bookings,
      leases,
      maintenance,
      inspections,
      incidents,
    };

    if (isAdmin) {
      payload.ownership = db.prepare(`
        SELECT voa.*, vo.owner_name, vo.contact_phone, vo.contact_email
        FROM vehicle_ownership_arrangements voa
        LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
        WHERE voa.vehicle_id = ?
      `).get(id) || null;
      payload.expenses = db.prepare('SELECT * FROM expenses WHERE vehicle_id = ? ORDER BY expense_date DESC').all(id);
      payload.ownerPayments = db.prepare(`
        SELECT op.*, vo.owner_name
        FROM owner_payments op JOIN vehicle_owners vo ON vo.id = op.owner_id
        WHERE op.vehicle_id = ? ORDER BY op.due_date DESC
      `).all(id);
      payload.payments = db.prepare(`
        SELECT p.*, c.full_name as client_name
        FROM payments p JOIN clients c ON c.id = p.client_id
        WHERE p.vehicle_id = ? ORDER BY p.payment_date DESC
      `).all(id);
      payload.profitability = computeVehicleProfitability(db, id);
    }

    res.json(payload);
  });

  router.post('/vehicles', requirePermission('manage_vehicles'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const reg = typeof b.registrationNumber === 'string' ? b.registrationNumber.trim().toUpperCase() : '';
    const make = typeof b.make === 'string' ? b.make.trim() : '';
    const model = typeof b.model === 'string' ? b.model.trim() : '';
    const year = Number(b.year);
    const vin = typeof b.vinOrChassis === 'string' ? b.vinOrChassis.trim().toUpperCase() : '';
    const category = b.category || 'Sedan';
    const color = typeof b.color === 'string' ? b.color.trim() : '';
    const mileage = Number(b.currentMileage || 0);
    const dailyRateCents = Math.round(Number(b.dailyRateKsh || 0) * 100);
    const insuranceProvider = typeof b.insuranceProvider === 'string' ? b.insuranceProvider.trim() : '';
    const insurancePolicy = typeof b.insurancePolicyNumber === 'string' ? b.insurancePolicyNumber.trim() : '';
    const insuranceExpiry = typeof b.insuranceExpiryDate === 'string' ? b.insuranceExpiryDate : '';
    const nextServiceDate = typeof b.nextServiceDate === 'string' ? b.nextServiceDate : '';
    const serviceIntervalKm = Number(b.serviceIntervalKm || 10000);

    if (!reg || !make || !model || !vin || !insuranceProvider || !insuranceExpiry || !nextServiceDate) {
      res.status(400).json({ error: 'All mandatory vehicle, VIN, insurance, and service schedule fields are required.' });
      return;
    }

    const db = getDb();
    try {
      const result = db.prepare(`
        INSERT INTO vehicles (
          registration_number, make, model, year, vin_or_chassis, category, color,
          current_mileage, condition_summary, status, daily_rate_cents,
          insurance_provider, insurance_policy_number, insurance_expiry_date,
          service_interval_km, next_service_mileage, next_service_date, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        reg,
        make,
        model,
        Number.isFinite(year) ? year : new Date().getFullYear(),
        vin,
        category,
        color || 'Unspecified',
        mileage,
        b.conditionSummary || 'Registered in good operational condition',
        dailyRateCents,
        insuranceProvider,
        insurancePolicy || 'PENDING',
        insuranceExpiry,
        serviceIntervalKm,
        mileage + serviceIntervalKm,
        nextServiceDate
      );

      const newId = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'VEHICLE_REGISTERED',
        entityType: 'VEHICLE',
        entityId: newId,
        afterObj: { registrationNumber: reg, make, model, status: 'AVAILABLE' },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: newId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to register vehicle.';
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'A vehicle with that registration number or VIN already exists.' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  router.patch('/vehicles/:id', requirePermission('manage_vehicles'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }

    const { status, currentMileage, conditionSummary, insuranceExpiryDate } = req.body ?? {};
    const nextStatus = typeof status === 'string' ? status : String(existing.status);

    // Enforce business rule: cannot set OVERDUE or LEASED vehicle directly to AVAILABLE while an active/uninspected lease exists
    if (nextStatus === 'AVAILABLE' && existing.status !== 'AVAILABLE') {
      const blockingLease = db.prepare(`
        SELECT lease_ref, status FROM leases
        WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION')
        LIMIT 1
      `).get(id) as { lease_ref: string; status: string } | undefined;

      if (blockingLease) {
        res.status(409).json({
          error: `Cannot mark vehicle AVAILABLE while lease ${blockingLease.lease_ref} is ${blockingLease.status}. Record actual return and complete inspection first.`,
        });
        return;
      }
    }

    db.prepare(`
      UPDATE vehicles
      SET status = ?, current_mileage = ?, condition_summary = ?, insurance_expiry_date = ?
      WHERE id = ?
    `).run(
      nextStatus,
      currentMileage != null ? Number(currentMileage) : Number(existing.current_mileage),
      typeof conditionSummary === 'string' ? conditionSummary : String(existing.condition_summary ?? ''),
      typeof insuranceExpiryDate === 'string' ? insuranceExpiryDate : String(existing.insurance_expiry_date ?? ''),
      id
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'VEHICLE_UPDATED',
      entityType: 'VEHICLE',
      entityId: id,
      beforeObj: { status: existing.status, mileage: existing.current_mileage },
      afterObj: { status: nextStatus, mileage: currentMileage ?? existing.current_mileage },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  });

  // ---------------- CLIENTS ----------------
  router.get('/clients', requirePermission('view_clients'), (req: RequestWithUser, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const isAdmin = req.authUser!.role === 'ADMIN';

    let query = `
      SELECT c.id, c.full_name, c.phone, c.email, c.national_id_or_passport, c.driver_license_no,
             c.address, c.is_returning, c.internal_notes, c.is_demo, c.created_at
             ${isAdmin ? ', c.assessment_summary' : ''},
             (SELECT COUNT(*) FROM leases l WHERE l.client_id = c.id) as total_leases,
             (SELECT COUNT(*) FROM incidents inc WHERE inc.client_id = c.id) as incident_count
      FROM clients c
      WHERE 1=1
    `;
    const params: string[] = [];
    if (search) {
      query += ' AND (LOWER(c.full_name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(c.national_id_or_passport) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    query += ' ORDER BY c.id ASC';

    const clients = db.prepare(query).all(...params) as Array<Record<string, unknown>>;
    const enriched = clients.map((c) => {
      const leases = db.prepare('SELECT id FROM leases WHERE client_id = ?').all(c.id as number) as Array<{ id: number }>;
      let outstandingBalanceCents = 0;
      for (const l of leases) {
        outstandingBalanceCents += computeLeaseFinancials(db, l.id).outstandingBalanceCents;
      }
      return { ...c, outstandingBalanceCents };
    });

    res.json({ clients: enriched });
  });

  router.get('/clients/:id', requirePermission('view_clients'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const isAdmin = req.authUser!.role === 'ADMIN';

    const client = db.prepare(`
      SELECT id, full_name, phone, email, national_id_or_passport, driver_license_no,
             address, is_returning, internal_notes, is_demo, created_at
             ${isAdmin ? ', assessment_summary' : ''}
      FROM clients WHERE id = ?
    `).get(id);

    if (!client) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const bookings = db.prepare(`
      SELECT b.*, v.registration_number, v.make, v.model
      FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
      WHERE b.client_id = ? ORDER BY b.collection_at DESC
    `).all(id);

    const leases = db.prepare(`
      SELECT l.*, v.registration_number, v.make, v.model
      FROM leases l JOIN vehicles v ON v.id = l.vehicle_id
      WHERE l.client_id = ? ORDER BY l.collection_at DESC
    `).all(id) as Array<Record<string, unknown>>;

    const enrichedLeases = leases.map((l) => ({
      ...l,
      financials: computeLeaseFinancials(db, l.id as number),
    }));

    const payments = db.prepare(`
      SELECT p.*, v.registration_number, l.lease_ref
      FROM payments p
      JOIN vehicles v ON v.id = p.vehicle_id
      JOIN leases l ON l.id = p.lease_id
      WHERE p.client_id = ? ORDER BY p.payment_date DESC
    `).all(id);

    const incidents = db.prepare(`
      SELECT inc.*, v.registration_number
      FROM incidents inc JOIN vehicles v ON v.id = inc.vehicle_id
      WHERE inc.client_id = ? ORDER BY inc.occurred_at DESC
    `).all(id);

    res.json({ client, bookings, leases: enrichedLeases, payments, incidents });
  });

  router.post('/clients', requirePermission('manage_clients'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : '';
    const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
    const nationalId = typeof b.nationalId === 'string' ? b.nationalId.trim().toUpperCase() : '';
    const licenseNo = typeof b.driverLicenseNo === 'string' ? b.driverLicenseNo.trim().toUpperCase() : '';
    const address = typeof b.address === 'string' ? b.address.trim() : '';

    if (!fullName || !phone || !nationalId || !licenseNo) {
      res.status(400).json({ error: 'Full name, phone, national ID/passport, and driver license number are required.' });
      return;
    }

    const db = getDb();
    try {
      const result = db.prepare(`
        INSERT INTO clients (
          full_name, phone, email, national_id_or_passport, driver_license_no,
          address, is_returning, internal_notes, assessment_summary, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0)
      `).run(
        fullName,
        phone,
        typeof b.email === 'string' ? b.email.trim() : null,
        nationalId,
        licenseNo,
        address || 'Nairobi, Kenya',
        typeof b.internalNotes === 'string' ? b.internalNotes.trim() : null,
        req.authUser!.role === 'ADMIN' && typeof b.assessmentSummary === 'string' ? b.assessmentSummary.trim() : null
      );

      const newId = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'CLIENT_CREATED',
        entityType: 'CLIENT',
        entityId: newId,
        afterObj: { fullName, phone, nationalId },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: newId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create client.';
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'A client with that National ID / Passport already exists.' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  router.patch('/clients/:id', requirePermission('manage_clients'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const { phone, email, address, internalNotes, assessmentSummary } = req.body ?? {};
    const nextAssessment =
      req.authUser!.role === 'ADMIN' && typeof assessmentSummary === 'string'
        ? assessmentSummary.trim()
        : (existing.assessment_summary as string | null) ?? null;

    db.prepare(`
      UPDATE clients SET phone = ?, email = ?, address = ?, internal_notes = ?, assessment_summary = ?
      WHERE id = ?
    `).run(
      typeof phone === 'string' && phone.trim() ? phone.trim() : String(existing.phone),
      typeof email === 'string' ? email.trim() : (existing.email as string | null) ?? null,
      typeof address === 'string' && address.trim() ? address.trim() : String(existing.address ?? ''),
      typeof internalNotes === 'string' ? internalNotes.trim() : (existing.internal_notes as string | null) ?? null,
      nextAssessment,
      id
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'CLIENT_UPDATED',
      entityType: 'CLIENT',
      entityId: id,
      contextNote: 'Updated client record.',
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // ---------------- BOOKINGS ----------------
  router.get('/bookings', requirePermission('view_bookings'), (_req, res) => {
    const db = getDb();
    const bookings = db.prepare(`
      SELECT b.*, c.full_name as client_name, c.phone as client_phone,
             v.registration_number, v.make, v.model, v.status as vehicle_status,
             u.full_name as assigned_employee
      FROM bookings b
      JOIN clients c ON c.id = b.client_id
      JOIN vehicles v ON v.id = b.vehicle_id
      LEFT JOIN users u ON u.id = b.assigned_user_id
      ORDER BY b.collection_at DESC
    `).all();
    res.json({ bookings });
  });

  router.post('/bookings', requirePermission('manage_bookings'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const clientId = Number(b.clientId);
    const vehicleId = Number(b.vehicleId);
    const collectionAt = typeof b.collectionAt === 'string' ? b.collectionAt : '';
    const expectedReturnAt = typeof b.expectedReturnAt === 'string' ? b.expectedReturnAt : '';
    const agreedChargeCents = Math.round(Number(b.agreedChargeKsh || 0) * 100);
    const status = b.status === 'ENQUIRY' ? 'ENQUIRY' : 'CONFIRMED';

    if (!clientId || !vehicleId || !collectionAt || !expectedReturnAt || agreedChargeCents <= 0) {
      res.status(400).json({ error: 'Client, vehicle, valid schedule window, and agreed charge (KSh) are required.' });
      return;
    }
    if (new Date(expectedReturnAt) <= new Date(collectionAt)) {
      res.status(400).json({ error: 'Expected return date/time must be after collection date/time.' });
      return;
    }

    const durationDays = Math.max(
      1,
      Math.ceil((new Date(expectedReturnAt).getTime() - new Date(collectionAt).getTime()) / 86400000)
    );

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      if (status === 'CONFIRMED') {
        const conflict = checkVehicleSchedulingConflict(db, vehicleId, collectionAt, expectedReturnAt);
        if (conflict.hasConflict) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: conflict.reason });
          return;
        }
      }

      const bookingRef = `BKG-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
      const result = db.prepare(`
        INSERT INTO bookings (
          booking_ref, client_id, vehicle_id, collection_at, expected_return_at,
          duration_days, agreed_charge_cents, status, assigned_user_id, notes, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        bookingRef,
        clientId,
        vehicleId,
        new Date(collectionAt).toISOString(),
        new Date(expectedReturnAt).toISOString(),
        durationDays,
        agreedChargeCents,
        status,
        req.authUser!.id,
        typeof b.notes === 'string' ? b.notes.trim() : null
      );

      if (status === 'CONFIRMED') {
        db.prepare("UPDATE vehicles SET status = 'RESERVED' WHERE id = ? AND status = 'AVAILABLE'").run(vehicleId);
      }

      const newId = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'BOOKING_CREATED',
        entityType: 'BOOKING',
        entityId: newId,
        afterObj: { bookingRef, vehicleId, clientId, status, agreedChargeCents },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ id: newId, bookingRef });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create booking.' });
    }
  });

  router.patch('/bookings/:id', requirePermission('manage_bookings'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { status, notes } = req.body ?? {};
    const db = getDb();

    db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }

      if (status === 'CONFIRMED' && existing.status !== 'CONFIRMED') {
        const conflict = checkVehicleSchedulingConflict(
          db,
          Number(existing.vehicle_id),
          String(existing.collection_at),
          String(existing.expected_return_at),
          id
        );
        if (conflict.hasConflict) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: conflict.reason });
          return;
        }
        db.prepare("UPDATE vehicles SET status = 'RESERVED' WHERE id = ? AND status = 'AVAILABLE'").run(Number(existing.vehicle_id));
      }

      if (status === 'CANCELLED' && existing.status === 'CONFIRMED') {
        // Release RESERVED vehicle only if no other confirmed bookings/active leases exist
        const otherConfirmed = db.prepare(`
          SELECT id FROM bookings WHERE vehicle_id = ? AND status = 'CONFIRMED' AND id != ? LIMIT 1
        `).get(Number(existing.vehicle_id), id);
        const activeLease = db.prepare(`
          SELECT id FROM leases WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION') LIMIT 1
        `).get(Number(existing.vehicle_id));
        if (!otherConfirmed && !activeLease) {
          db.prepare("UPDATE vehicles SET status = 'AVAILABLE' WHERE id = ? AND status = 'RESERVED'").run(Number(existing.vehicle_id));
        }
      }

      db.prepare('UPDATE bookings SET status = ?, notes = ? WHERE id = ?').run(
        typeof status === 'string' ? status : String(existing.status),
        typeof notes === 'string' ? notes : (existing.notes as string | null) ?? null,
        id
      );

      writeAuditLog(db, {
        user: req.authUser,
        action: 'BOOKING_UPDATED',
        entityType: 'BOOKING',
        entityId: id,
        beforeObj: { status: existing.status },
        afterObj: { status: status ?? existing.status },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update booking.' });
    }
  });

  // ---------------- LEASES & COLLECTION / RETURN WORKFLOW ----------------
  router.get('/leases', requirePermission('view_bookings'), (req: RequestWithUser, res) => {
    const db = getDb();
    refreshOperationalStatusesAndNotifications(db);

    const rows = db.prepare(`
      SELECT l.*, c.full_name as client_name, c.phone as client_phone,
             v.registration_number, v.make, v.model, v.status as vehicle_status,
             u.full_name as assigned_employee
      FROM leases l
      JOIN clients c ON c.id = l.client_id
      JOIN vehicles v ON v.id = l.vehicle_id
      LEFT JOIN users u ON u.id = l.assigned_user_id
      ORDER BY l.collection_at DESC
    `).all() as Array<Record<string, unknown>>;

    const leases = rows.map((l) => ({
      ...l,
      financials: computeLeaseFinancials(db, Number(l.id)),
    }));
    res.json({ leases });
  });

  // Activate lease (from confirmed booking OR direct collection) + mandatory Collection Inspection
  router.post('/leases/activate', requirePermission('manage_leases'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const bookingId = b.bookingId ? Number(b.bookingId) : null;
    const collectionMileage = Number(b.collectionMileage);
    const conditionNotes = typeof b.conditionNotes === 'string' ? b.conditionNotes.trim() : '';
    const termsSummary = typeof b.termsSummary === 'string' ? b.termsSummary.trim() : 'Standard client lease terms applied.';

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      let clientId = Number(b.clientId);
      let vehicleId = Number(b.vehicleId);
      let collectionAt = typeof b.collectionAt === 'string' ? b.collectionAt : new Date().toISOString();
      let expectedReturnAt = typeof b.expectedReturnAt === 'string' ? b.expectedReturnAt : '';
      let agreedChargeCents = Math.round(Number(b.agreedChargeKsh || 0) * 100);

      if (bookingId) {
        const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as Record<string, unknown> | undefined;
        if (!booking) {
          db.exec('ROLLBACK;');
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        if (booking.status !== 'CONFIRMED') {
          db.exec('ROLLBACK;');
          res.status(400).json({ error: 'Only CONFIRMED bookings can be activated into a lease.' });
          return;
        }
        clientId = Number(booking.client_id);
        vehicleId = Number(booking.vehicle_id);
        collectionAt = new Date().toISOString();
        expectedReturnAt = String(booking.expected_return_at);
        agreedChargeCents = Number(booking.agreed_charge_cents);
      }

      if (!clientId || !vehicleId || !expectedReturnAt || agreedChargeCents <= 0 || !Number.isFinite(collectionMileage)) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Client, vehicle, expected return, agreed charge, and collection mileage are required.' });
        return;
      }

      const conflict = checkVehicleSchedulingConflict(db, vehicleId, collectionAt, expectedReturnAt, bookingId ?? undefined);
      if (conflict.hasConflict) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: conflict.reason });
        return;
      }

      const durationDays = Math.max(
        1,
        Math.ceil((new Date(expectedReturnAt).getTime() - new Date(collectionAt).getTime()) / 86400000)
      );

      const leaseRef = `LSE-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
      const leaseRes = db.prepare(`
        INSERT INTO leases (
          lease_ref, booking_id, client_id, vehicle_id, collection_at, expected_return_at,
          duration_days, agreed_charge_cents, terms_summary, status, collection_mileage,
          inspection_completed, assigned_user_id, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, 0)
      `).run(
        leaseRef,
        bookingId,
        clientId,
        vehicleId,
        new Date(collectionAt).toISOString(),
        new Date(expectedReturnAt).toISOString(),
        durationDays,
        agreedChargeCents,
        termsSummary,
        collectionMileage,
        req.authUser!.id
      );

      const leaseId = Number(leaseRes.lastInsertRowid);

      // Record mandatory collection inspection
      db.prepare(`
        INSERT INTO inspections (
          vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
          damage_found, inspected_by_user_id
        ) VALUES (?, ?, 'COLLECTION', ?, ?, 0, ?)
      `).run(
        vehicleId,
        leaseId,
        collectionMileage,
        conditionNotes || 'Verified vehicle condition at collection.',
        req.authUser!.id
      );

      // Update vehicle status to LEASED and mileage
      db.prepare("UPDATE vehicles SET status = 'LEASED', current_mileage = MAX(current_mileage, ?) WHERE id = ?").run(
        collectionMileage,
        vehicleId
      );

      // Mark client as returning if they now have >= 1 lease
      db.prepare('UPDATE clients SET is_returning = 1 WHERE id = ?').run(clientId);

      if (bookingId) {
        db.prepare("UPDATE bookings SET status = 'CONVERTED' WHERE id = ?").run(bookingId);
      }

      writeAuditLog(db, {
        user: req.authUser,
        action: 'LEASE_ACTIVATED',
        entityType: 'LEASE',
        entityId: leaseId,
        afterObj: { leaseRef, vehicleId, clientId, collectionMileage },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ id: leaseId, leaseRef });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to activate lease.' });
    }
  });

  // Record Actual Return (transitions to RETURNED_PENDING_INSPECTION — does NOT mark vehicle AVAILABLE yet!)
  router.post('/leases/:id/return', requirePermission('manage_leases'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { returnMileage, actualReturnAt } = req.body ?? {};
    const mileage = Number(returnMileage);
    if (!Number.isFinite(mileage) || mileage <= 0) {
      res.status(400).json({ error: 'Valid return odometer mileage is required.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const lease = db.prepare('SELECT * FROM leases WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!lease) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Lease not found.' });
        return;
      }
      if (!['ACTIVE', 'OVERDUE'].includes(String(lease.status))) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: 'Only ACTIVE or OVERDUE leases can record an actual return.' });
        return;
      }
      if (mileage < Number(lease.collection_mileage)) {
        db.exec('ROLLBACK;');
        res.status(400).json({ error: `Return mileage (${mileage}) cannot be less than collection mileage (${lease.collection_mileage}).` });
        return;
      }

      const returnIso = typeof actualReturnAt === 'string' && actualReturnAt ? new Date(actualReturnAt).toISOString() : new Date().toISOString();

      db.prepare(`
        UPDATE leases
        SET actual_return_at = ?, return_mileage = ?, status = 'RETURNED_PENDING_INSPECTION'
        WHERE id = ?
      `).run(returnIso, mileage, id);

      // Vehicle remains UNAVAILABLE until Return Inspection is completed!
      db.prepare("UPDATE vehicles SET status = 'UNAVAILABLE', current_mileage = ? WHERE id = ?").run(mileage, Number(lease.vehicle_id));

      writeAuditLog(db, {
        user: req.authUser,
        action: 'LEASE_ACTUAL_RETURN_RECORDED',
        entityType: 'LEASE',
        entityId: id,
        beforeObj: { status: lease.status },
        afterObj: { status: 'RETURNED_PENDING_INSPECTION', returnMileage: mileage, actualReturnAt: returnIso },
        contextNote: 'Vehicle held in UNAVAILABLE until return inspection completes.',
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.json({ ok: true, status: 'RETURNED_PENDING_INSPECTION' });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record return.' });
    }
  });

  // ---------------- INSPECTIONS ----------------
  router.get('/inspections', requirePermission('view_vehicles'), (req: RequestWithUser, res) => {
    const db = getDb();
    const isAdmin = req.authUser!.role === 'ADMIN';
    const rows = db.prepare(`
      SELECT i.id, i.vehicle_id, i.lease_id, i.inspection_type, i.mileage_reading,
             i.condition_notes, i.damage_found, i.damage_description, i.inspected_at,
             ${isAdmin ? 'i.estimated_repair_cost_cents,' : ''}
             v.registration_number, v.make, v.model,
             l.lease_ref, u.full_name as inspector_name
      FROM inspections i
      JOIN vehicles v ON v.id = i.vehicle_id
      LEFT JOIN leases l ON l.id = i.lease_id
      LEFT JOIN users u ON u.id = i.inspected_by_user_id
      ORDER BY i.inspected_at DESC
    `).all();
    res.json({ inspections: rows });
  });

  router.post('/inspections', requirePermission('manage_leases'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const leaseId = b.leaseId ? Number(b.leaseId) : null;
    const vehicleId = Number(b.vehicleId);
    const inspectionType = b.inspectionType === 'COLLECTION' ? 'COLLECTION' : 'RETURN';
    const mileageReading = Number(b.mileageReading);
    const conditionNotes = typeof b.conditionNotes === 'string' ? b.conditionNotes.trim() : '';
    const damageFound = Boolean(b.damageFound);
    const damageDescription = typeof b.damageDescription === 'string' ? b.damageDescription.trim() : '';
    const estimatedRepairCostCents = Math.round(Number(b.estimatedRepairCostKsh || 0) * 100);
    const clientLiable = Boolean(b.clientLiable);

    if (!vehicleId || !Number.isFinite(mileageReading) || !conditionNotes) {
      res.status(400).json({ error: 'Vehicle, mileage reading, and condition notes are required.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const inspRes = db.prepare(`
        INSERT INTO inspections (
          vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
          damage_found, damage_description, estimated_repair_cost_cents, inspected_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        vehicleId,
        leaseId,
        inspectionType,
        mileageReading,
        conditionNotes,
        damageFound ? 1 : 0,
        damageFound ? damageDescription : null,
        damageFound ? estimatedRepairCostCents : 0,
        req.authUser!.id
      );

      let clientId: number | null = null;
      if (leaseId) {
        const lease = db.prepare('SELECT client_id FROM leases WHERE id = ?').get(leaseId) as { client_id: number } | undefined;
        clientId = lease?.client_id ?? null;
        if (inspectionType === 'RETURN') {
          db.prepare("UPDATE leases SET status = 'COMPLETED', inspection_completed = 1 WHERE id = ?").run(leaseId);
        }
      }

      if (damageFound) {
        db.prepare(`
          INSERT INTO incidents (
            vehicle_id, client_id, lease_id, incident_type, occurred_at,
            description, evidence_note, client_liable, charge_amount_cents,
            resolution_status, recorded_by_user_id, is_demo
          ) VALUES (?, ?, ?, 'VEHICLE_DAMAGE', ?, ?, ?, ?, ?, 'OPEN', ?, 0)
        `).run(
          vehicleId,
          clientId,
          leaseId,
          new Date().toISOString(),
          damageDescription || conditionNotes,
          `Identified during ${inspectionType.toLowerCase()} inspection.`,
          clientLiable ? 1 : 0,
          clientLiable ? estimatedRepairCostCents : 0,
          req.authUser!.id
        );
        db.prepare("UPDATE vehicles SET status = 'REPAIR', condition_summary = ?, current_mileage = MAX(current_mileage, ?) WHERE id = ?").run(
          `Damage flagged on inspection: ${damageDescription || conditionNotes}`,
          mileageReading,
          vehicleId
        );
      } else if (inspectionType === 'RETURN') {
        db.prepare("UPDATE vehicles SET status = 'AVAILABLE', condition_summary = ?, current_mileage = MAX(current_mileage, ?) WHERE id = ?").run(
          conditionNotes,
          mileageReading,
          vehicleId
        );
      }

      writeAuditLog(db, {
        user: req.authUser,
        action: 'INSPECTION_COMPLETED',
        entityType: 'INSPECTION',
        entityId: Number(inspRes.lastInsertRowid),
        afterObj: { vehicleId, leaseId, inspectionType, damageFound, resultingVehicleStatus: damageFound ? 'REPAIR' : 'AVAILABLE' },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ id: Number(inspRes.lastInsertRowid) });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record inspection.' });
    }
  });

  // ---------------- INCIDENTS ----------------
  router.get('/incidents', requirePermission('view_vehicles'), (req: RequestWithUser, res) => {
    const db = getDb();
    const isAdmin = req.authUser!.role === 'ADMIN';
    const incidents = db.prepare(`
      SELECT inc.id, inc.vehicle_id, inc.client_id, inc.lease_id, inc.incident_type,
             inc.occurred_at, inc.description, inc.evidence_note, inc.client_liable,
             inc.resolution_status, inc.created_at,
             ${isAdmin ? 'inc.charge_amount_cents,' : ''}
             v.registration_number, c.full_name as client_name, l.lease_ref
      FROM incidents inc
      JOIN vehicles v ON v.id = inc.vehicle_id
      LEFT JOIN clients c ON c.id = inc.client_id
      LEFT JOIN leases l ON l.id = inc.lease_id
      ORDER BY inc.occurred_at DESC
    `).all();
    res.json({ incidents });
  });

  router.post('/incidents', requirePermission('manage_incidents'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const vehicleId = Number(b.vehicleId);
    const clientId = b.clientId ? Number(b.clientId) : null;
    const leaseId = b.leaseId ? Number(b.leaseId) : null;
    const incidentType = b.incidentType || 'OTHER';
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    const evidenceNote = typeof b.evidenceNote === 'string' ? b.evidenceNote.trim() : '';
    const clientLiable = Boolean(b.clientLiable);
    const chargeCents = Math.round(Number(b.chargeAmountKsh || 0) * 100);

    if (!vehicleId || !description || !evidenceNote) {
      res.status(400).json({ error: 'Vehicle, incident description, and supporting evidence note are required.' });
      return;
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO incidents (
        vehicle_id, client_id, lease_id, incident_type, occurred_at,
        description, evidence_note, client_liable, charge_amount_cents,
        resolution_status, recorded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, 0)
    `).run(
      vehicleId,
      clientId,
      leaseId,
      incidentType,
      typeof b.occurredAt === 'string' && b.occurredAt ? b.occurredAt : new Date().toISOString(),
      description,
      evidenceNote,
      clientLiable ? 1 : 0,
      chargeCents,
      req.authUser!.id
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'INCIDENT_RECORDED',
      entityType: 'INCIDENT',
      entityId: Number(result.lastInsertRowid),
      afterObj: { vehicleId, clientId, incidentType },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  router.patch('/incidents/:id', requirePermission('manage_incidents'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { resolutionStatus } = req.body ?? {};
    if (!['OPEN', 'UNDER_REVIEW', 'RESOLVED'].includes(resolutionStatus)) {
      res.status(400).json({ error: 'Invalid resolution status.' });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE incidents SET resolution_status = ? WHERE id = ?').run(resolutionStatus, id);
    writeAuditLog(db, {
      user: req.authUser,
      action: 'INCIDENT_STATUS_UPDATED',
      entityType: 'INCIDENT',
      entityId: id,
      afterObj: { resolutionStatus },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // ---------------- PAYMENTS ----------------
  router.get('/payments', requirePermission('record_payments'), (_req, res) => {
    const db = getDb();
    const payments = db.prepare(`
      SELECT p.*, c.full_name as client_name, v.registration_number,
             l.lease_ref, l.agreed_charge_cents,
             u_rec.full_name as recorded_by_name,
             u_ver.full_name as verified_by_name
      FROM payments p
      JOIN clients c ON c.id = p.client_id
      JOIN vehicles v ON v.id = p.vehicle_id
      JOIN leases l ON l.id = p.lease_id
      LEFT JOIN users u_rec ON u_rec.id = p.recorded_by_user_id
      LEFT JOIN users u_ver ON u_ver.id = p.verified_by_user_id
      ORDER BY p.created_at DESC
    `).all() as Array<Record<string, unknown>>;

    const enriched = payments.map((p) => ({
      ...p,
      leaseFinancials: computeLeaseFinancials(db, Number(p.lease_id)),
      adjustments: db.prepare(`
        SELECT pa.*, u.full_name as created_by_name
        FROM payment_adjustments pa LEFT JOIN users u ON u.id = pa.created_by_user_id
        WHERE pa.payment_id = ? ORDER BY pa.created_at DESC
      `).all(p.id as number),
    }));

    res.json({ payments: enriched });
  });

  router.post('/payments', requirePermission('record_payments'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const leaseId = Number(b.leaseId);
    const amountPaidCents = Math.round(Number(b.amountPaidKsh || 0) * 100);
    const paymentMethod = b.paymentMethod === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'MPESA_PAYBILL';
    const externalReference = typeof b.externalReference === 'string' ? b.externalReference.trim().toUpperCase() : '';
    const paymentDate = typeof b.paymentDate === 'string' && b.paymentDate ? b.paymentDate : new Date().toISOString().slice(0, 10);

    if (!leaseId || amountPaidCents <= 0 || !externalReference) {
      res.status(400).json({ error: 'Lease, positive payment amount (KSh), and unique M-Pesa/Bank reference are required.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const lease = db.prepare('SELECT id, client_id, vehicle_id, agreed_charge_cents FROM leases WHERE id = ?').get(leaseId) as
        | { id: number; client_id: number; vehicle_id: number; agreed_charge_cents: number }
        | undefined;
      if (!lease) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Associated lease not found.' });
        return;
      }

      const duplicate = db.prepare('SELECT payment_ref FROM payments WHERE UPPER(external_reference) = ?').get(externalReference) as
        | { payment_ref: string }
        | undefined;
      if (duplicate) {
        db.exec('ROLLBACK;');
        res.status(409).json({
          error: `Duplicate payment reference! Reference ${externalReference} is already recorded under ${duplicate.payment_ref}.`,
        });
        return;
      }

      const paymentRef = `PAY-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
      // Security & business rule: Always starts as RECORDED_UNVERIFIED!
      const result = db.prepare(`
        INSERT INTO payments (
          payment_ref, lease_id, client_id, vehicle_id, amount_charged_cents,
          amount_paid_cents, payment_date, payment_method, external_reference,
          verification_status, recorded_by_user_id, notes, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDED_UNVERIFIED', ?, ?, 0)
      `).run(
        paymentRef,
        lease.id,
        lease.client_id,
        lease.vehicle_id,
        lease.agreed_charge_cents,
        amountPaidCents,
        paymentDate,
        paymentMethod,
        externalReference,
        req.authUser!.id,
        typeof b.notes === 'string' ? b.notes.trim() : null
      );

      const newId = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'PAYMENT_RECORDED_UNVERIFIED',
        entityType: 'PAYMENT',
        entityId: newId,
        afterObj: { paymentRef, amountPaidCents, paymentMethod, externalReference, verificationStatus: 'RECORDED_UNVERIFIED' },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ id: newId, paymentRef, verificationStatus: 'RECORDED_UNVERIFIED' });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record payment.' });
    }
  });

  router.post('/payments/:id/verify', requirePermission('verify_payments'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { decision } = req.body ?? {};
    if (!['VERIFIED', 'FLAGGED'].includes(decision)) {
      res.status(400).json({ error: 'Verification decision must be VERIFIED or FLAGGED.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Payment record not found.' });
        return;
      }

      db.prepare(`
        UPDATE payments
        SET verification_status = ?, verified_by_user_id = ?, verified_at = datetime('now')
        WHERE id = ?
      `).run(decision, req.authUser!.id, id);

      writeAuditLog(db, {
        user: req.authUser,
        action: `PAYMENT_${decision}`,
        entityType: 'PAYMENT',
        entityId: id,
        beforeObj: { verificationStatus: existing.verification_status },
        afterObj: { verificationStatus: decision, externalReference: existing.external_reference },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.json({ ok: true, verificationStatus: decision });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
    }
  });

  router.post('/payments/:id/adjust', requirePermission('verify_payments'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { adjustmentType, amountDeltaKsh, reason } = req.body ?? {};
    const deltaCents = Math.round(Number(amountDeltaKsh || 0) * 100);

    if (!['CORRECTION', 'REVERSAL', 'DAMAGE_CHARGE'].includes(adjustmentType) || !reason || !Number.isFinite(deltaCents)) {
      res.status(400).json({ error: 'Adjustment type, valid amount, and reason are required.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!payment) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Payment not found.' });
        return;
      }

      db.prepare(`
        INSERT INTO payment_adjustments (payment_id, adjustment_type, amount_delta_cents, reason, created_by_user_id)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, adjustmentType, deltaCents, String(reason).trim(), req.authUser!.id);

      if (adjustmentType === 'REVERSAL') {
        db.prepare("UPDATE payments SET verification_status = 'REVERSED' WHERE id = ?").run(id);
      }

      writeAuditLog(db, {
        user: req.authUser,
        action: 'PAYMENT_ADJUSTED',
        entityType: 'PAYMENT',
        entityId: id,
        afterObj: { adjustmentType, deltaCents, reason },
        contextNote: 'Historical payment record preserved; adjustment ledger entry appended.',
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  });

  // ---------------- MAINTENANCE ----------------
  router.get('/maintenance', requirePermission('view_vehicles'), (req: RequestWithUser, res) => {
    const db = getDb();
    const isAdmin = req.authUser!.role === 'ADMIN';
    const records = db.prepare(`
      SELECT m.id, m.vehicle_id, m.record_type, m.title, m.description,
             m.mileage_at_service, m.scheduled_date, m.completed_date, m.status, m.is_demo, m.created_at,
             ${isAdmin ? 'm.cost_cents,' : ''}
             v.registration_number, v.make, v.model, v.current_mileage, v.next_service_mileage, v.insurance_expiry_date
      FROM maintenance_records m
      JOIN vehicles v ON v.id = m.vehicle_id
      ORDER BY m.scheduled_date ASC
    `).all();
    res.json({ maintenance: records });
  });

  router.post('/maintenance', requirePermission('manage_maintenance'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const vehicleId = Number(b.vehicleId);
    const recordType = ['SCHEDULED_SERVICE', 'REPAIR', 'INSURANCE_RENEWAL'].includes(b.recordType)
      ? b.recordType
      : 'SCHEDULED_SERVICE';
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    const scheduledDate = typeof b.scheduledDate === 'string' ? b.scheduledDate : '';
    const status = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(b.status) ? b.status : 'UPCOMING';
    const costCents = req.authUser!.role === 'ADMIN' ? Math.round(Number(b.costKsh || 0) * 100) : 0;

    if (!vehicleId || !title || !scheduledDate) {
      res.status(400).json({ error: 'Vehicle, maintenance title, and scheduled date are required.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const vehicle = db.prepare('SELECT current_mileage, status FROM vehicles WHERE id = ?').get(vehicleId) as
        | { current_mileage: number; status: string }
        | undefined;
      if (!vehicle) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }

      const result = db.prepare(`
        INSERT INTO maintenance_records (
          vehicle_id, record_type, title, description, mileage_at_service,
          scheduled_date, completed_date, status, cost_cents, recorded_by_user_id, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        vehicleId,
        recordType,
        title,
        description || title,
        Number(b.mileageAtService || vehicle.current_mileage),
        scheduledDate,
        status === 'COMPLETED' ? scheduledDate : null,
        status,
        costCents,
        req.authUser!.id
      );

      if (status === 'IN_PROGRESS' && vehicle.status === 'AVAILABLE') {
        const nextVStatus = recordType === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE';
        db.prepare('UPDATE vehicles SET status = ? WHERE id = ?').run(nextVStatus, vehicleId);
      }

      if (req.authUser!.role === 'ADMIN' && costCents > 0 && status === 'COMPLETED') {
        db.prepare(`
          INSERT INTO expenses (vehicle_id, category, description, amount_cents, expense_date, reference, recorded_by_user_id, is_demo)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          vehicleId,
          recordType === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE',
          title,
          costCents,
          scheduledDate,
          `MNT-${result.lastInsertRowid}`,
          req.authUser!.id
        );
      }

      writeAuditLog(db, {
        user: req.authUser,
        action: 'MAINTENANCE_RECORDED',
        entityType: 'MAINTENANCE',
        entityId: Number(result.lastInsertRowid),
        afterObj: { vehicleId, recordType, title, status },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create maintenance record.' });
    }
  });

  router.patch('/maintenance/:id', requirePermission('manage_maintenance'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(status)) {
      res.status(400).json({ error: 'Invalid maintenance status.' });
      return;
    }

    const db = getDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const record = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!record) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Maintenance record not found.' });
        return;
      }

      db.prepare(`
        UPDATE maintenance_records
        SET status = ?, completed_date = CASE WHEN ? = 'COMPLETED' THEN date('now') ELSE completed_date END
        WHERE id = ?
      `).run(status, status, id);

      if (status === 'IN_PROGRESS') {
        const nextVStatus = record.record_type === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE';
        db.prepare("UPDATE vehicles SET status = ? WHERE id = ? AND status IN ('AVAILABLE', 'UNAVAILABLE')").run(
          nextVStatus,
          Number(record.vehicle_id)
        );
      } else if (status === 'COMPLETED') {
        db.prepare("UPDATE vehicles SET status = 'AVAILABLE' WHERE id = ? AND status IN ('MAINTENANCE', 'REPAIR')").run(
          Number(record.vehicle_id)
        );
      }

      writeAuditLog(db, {
        user: req.authUser,
        action: 'MAINTENANCE_STATUS_UPDATED',
        entityType: 'MAINTENANCE',
        entityId: id,
        beforeObj: { status: record.status },
        afterObj: { status },
        ipAddress: req.ip,
      });

      db.exec('COMMIT;');
      res.json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK;');
      res.status(500).json({ error: err instanceof Error ? err.message : 'Update failed.' });
    }
  });

  // ---------------- CONTRACTS & PRIVATE DOCUMENT DOWNLOAD ----------------
  router.get('/contracts', requireAuth, (req: RequestWithUser, res) => {
    const db = getDb();
    const user = req.authUser!;
    const requestedScope = typeof req.query.scope === 'string' ? req.query.scope : '';

    // Employees MUST NOT access owner agreements
    if (requestedScope === 'OWNER_AGREEMENT' && user.role !== 'ADMIN') {
      res.status(403).json({
        error: 'Confidential Business-to-Vehicle-Owner agreements are restricted strictly to Administrators (Harold & Victor).',
        code: 'FORBIDDEN',
      });
      return;
    }

    if (user.role === 'DEVELOPER') {
      res.status(403).json({ error: 'Confidential business & client contracts require Business Owner or Operations authorization.' });
      return;
    }

    let query = `
      SELECT ct.id, ct.contract_ref, ct.contract_scope, ct.vehicle_id, ct.client_id,
             ct.owner_id, ct.lease_id, ct.title, ct.terms_text, ct.document_filename,
             ct.document_mime, ct.document_size, ct.is_demo, ct.created_at,
             v.registration_number, c.full_name as client_name, vo.owner_name
      FROM contracts ct
      LEFT JOIN vehicles v ON v.id = ct.vehicle_id
      LEFT JOIN clients c ON c.id = ct.client_id
      LEFT JOIN vehicle_owners vo ON vo.id = ct.owner_id
      WHERE 1=1
    `;
    if (user.role !== 'ADMIN') {
      query += " AND ct.contract_scope = 'CLIENT_LEASE'";
    } else if (requestedScope) {
      query += requestedScope === 'OWNER_AGREEMENT'
        ? " AND ct.contract_scope = 'OWNER_AGREEMENT'"
        : " AND ct.contract_scope = 'CLIENT_LEASE'";
    }
    query += ' ORDER BY ct.created_at DESC';

    const contracts = db.prepare(query).all();
    res.json({ contracts });
  });

  router.post('/contracts', requirePermission('manage_leases'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const scope = b.contractScope === 'OWNER_AGREEMENT' ? 'OWNER_AGREEMENT' : 'CLIENT_LEASE';
    if (scope === 'OWNER_AGREEMENT' && req.authUser!.role !== 'ADMIN') {
      res.status(403).json({ error: 'Only Administrators can register confidential vehicle-owner contracts.' });
      return;
    }

    const title = typeof b.title === 'string' ? b.title.trim() : '';
    const termsText = typeof b.termsText === 'string' ? b.termsText.trim() : '';
    if (!title || !termsText) {
      res.status(400).json({ error: 'Contract title and terms summary are required.' });
      return;
    }

    let fileMeta: { storedFilename: string; cleanOriginalName: string; byteSize: number; mimeType: string } | null = null;
    if (b.fileBase64 && b.fileName && b.fileMime) {
      try {
        fileMeta = saveValidatedBase64Document(String(b.fileName), String(b.fileMime), String(b.fileBase64));
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid file upload.' });
        return;
      }
    }

    const db = getDb();
    const contractRef = `CTR-${scope === 'OWNER_AGREEMENT' ? 'OWN' : 'CLI'}-${String(Date.now()).slice(-5)}`;
    const result = db.prepare(`
      INSERT INTO contracts (
        contract_ref, contract_scope, vehicle_id, client_id, owner_id, lease_id,
        title, terms_text, document_filename, stored_filename, document_mime,
        document_size, uploaded_by_user_id, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      contractRef,
      scope,
      b.vehicleId ? Number(b.vehicleId) : null,
      b.clientId ? Number(b.clientId) : null,
      b.ownerId ? Number(b.ownerId) : null,
      b.leaseId ? Number(b.leaseId) : null,
      title,
      termsText,
      fileMeta?.cleanOriginalName ?? null,
      fileMeta?.storedFilename ?? null,
      fileMeta?.mimeType ?? null,
      fileMeta?.byteSize ?? null,
      req.authUser!.id
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'CONTRACT_CREATED',
      entityType: 'CONTRACT',
      entityId: Number(result.lastInsertRowid),
      afterObj: { contractRef, scope, title, hasFile: Boolean(fileMeta) },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(result.lastInsertRowid), contractRef });
  });

  router.get('/contracts/:id/download', requireAuth, (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!contract) {
      res.status(404).json({ error: 'Contract not found.' });
      return;
    }

    if (contract.contract_scope === 'OWNER_AGREEMENT' && req.authUser!.role !== 'ADMIN') {
      writeAuditLog(db, {
        user: req.authUser,
        action: 'UNAUTHORIZED_DOCUMENT_ACCESS_ATTEMPT',
        entityType: 'CONTRACT',
        entityId: id,
        contextNote: 'Blocked employee/developer download of confidential owner agreement.',
        ipAddress: req.ip,
      });
      res.status(403).json({ error: 'Access denied to confidential vehicle-owner contract.' });
      return;
    }

    if (req.authUser!.role === 'DEVELOPER') {
      res.status(403).json({ error: 'Contract downloads require operational or administrator authorization.' });
      return;
    }

    if (!contract.stored_filename) {
      res.status(404).json({ error: 'No uploaded file attached to this contract record.' });
      return;
    }

    const filePath = getDocumentStoragePath(String(contract.stored_filename));
    if (!filePath) {
      res.status(404).json({ error: 'Stored document file is missing.' });
      return;
    }

    writeAuditLog(db, {
      user: req.authUser,
      action: 'CONTRACT_DOCUMENT_DOWNLOADED',
      entityType: 'CONTRACT',
      entityId: id,
      contextNote: `Downloaded ${contract.document_filename}`,
      ipAddress: req.ip,
    });

    res.setHeader('Content-Disposition', `attachment; filename="${String(contract.document_filename || 'document')}"`);
    res.setHeader('Content-Type', String(contract.document_mime || 'application/octet-stream'));
    res.sendFile(filePath);
  });

  // ---------------- CONFIDENTIAL FINANCE & OWNERSHIP (ADMIN ONLY) ----------------
  router.get('/finance/overview', requirePermission('view_profitability'), (_req, res) => {
    const db = getDb();
    const owners = db.prepare('SELECT * FROM vehicle_owners ORDER BY id ASC').all();
    const arrangements = db.prepare(`
      SELECT voa.*, v.registration_number, v.make, v.model, v.status as vehicle_status,
             vo.owner_name
      FROM vehicle_ownership_arrangements voa
      JOIN vehicles v ON v.id = voa.vehicle_id
      LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
      ORDER BY v.id ASC
    `).all();

    const ownerPayments = db.prepare(`
      SELECT op.*, v.registration_number, vo.owner_name, l.lease_ref
      FROM owner_payments op
      JOIN vehicles v ON v.id = op.vehicle_id
      JOIN vehicle_owners vo ON vo.id = op.owner_id
      LEFT JOIN leases l ON l.id = op.lease_id
      ORDER BY op.due_date DESC
    `).all();

    const expenses = db.prepare(`
      SELECT e.*, v.registration_number, u.full_name as recorded_by_name
      FROM expenses e
      LEFT JOIN vehicles v ON v.id = e.vehicle_id
      LEFT JOIN users u ON u.id = e.recorded_by_user_id
      ORDER BY e.expense_date DESC, e.id DESC
    `).all();

    const vehicles = db.prepare('SELECT id, registration_number, make, model, status FROM vehicles ORDER BY id ASC').all() as Array<{
      id: number;
      registration_number: string;
      make: string;
      model: string;
      status: string;
    }>;

    const profitability = vehicles.map((v) => ({
      vehicleId: v.id,
      registrationNumber: v.registration_number,
      vehicleName: `${v.make} ${v.model}`,
      status: v.status,
      ...computeVehicleProfitability(db, v.id),
    }));

    res.json({ owners, arrangements, ownerPayments, expenses, profitability });
  });

  router.post('/finance/owners', requirePermission('manage_owner_contracts'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const ownerName = typeof b.ownerName === 'string' ? b.ownerName.trim() : '';
    const contactPhone = typeof b.contactPhone === 'string' ? b.contactPhone.trim() : '';
    const idRef = typeof b.idOrCompanyRef === 'string' ? b.idOrCompanyRef.trim() : '';

    if (!ownerName || !contactPhone || !idRef) {
      res.status(400).json({ error: 'Owner name, contact phone, and ID/company reference are required.' });
      return;
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
      VALUES (?, ?, ?, ?, ?, 0)
    `).run(
      ownerName,
      contactPhone,
      typeof b.contactEmail === 'string' ? b.contactEmail.trim() : null,
      idRef,
      typeof b.notes === 'string' ? b.notes.trim() : null
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'VEHICLE_OWNER_CREATED',
      entityType: 'VEHICLE_OWNER',
      entityId: Number(result.lastInsertRowid),
      afterObj: { ownerName, idRef },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  router.post('/finance/ownership', requirePermission('manage_owner_contracts'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const vehicleId = Number(b.vehicleId);
    const ownershipType = ['BUSINESS_OWNED', 'EXTERNAL_OWNER', 'FINANCED'].includes(b.ownershipType)
      ? String(b.ownershipType)
      : '';
    const ownerId = b.ownerId ? Number(b.ownerId) : null;
    const acquisitionDate = typeof b.acquisitionDate === 'string' && b.acquisitionDate ? b.acquisitionDate : new Date().toISOString().slice(0, 10);
    const acquisitionCostCents = Math.round(Number(b.acquisitionCostKsh || 0) * 100);
    const financingInstitution = typeof b.financingInstitution === 'string' ? b.financingInstitution.trim() : null;
    const totalLoanCents = Math.round(Number(b.totalLoanKsh || 0) * 100);
    const outstandingLoanCents = Math.round(Number(b.outstandingLoanKsh || 0) * 100);
    const monthlyFinancingCents = Math.round(Number(b.monthlyFinancingKsh || 0) * 100);
    const ruleNote = typeof b.ownerPayoutRuleNote === 'string' ? b.ownerPayoutRuleNote.trim() : '';

    if (!vehicleId || !ownershipType || !ruleNote) {
      res.status(400).json({ error: 'Vehicle, ownership type, and arrangement rule note are required.' });
      return;
    }

    const db = getDb();
    const existing = db.prepare('SELECT id FROM vehicle_ownership_arrangements WHERE vehicle_id = ?').get(vehicleId) as
      | { id: number }
      | undefined;

    if (existing) {
      db.prepare(`
        UPDATE vehicle_ownership_arrangements
        SET ownership_type = ?, owner_id = ?, acquisition_date = ?, acquisition_cost_cents = ?,
            financing_institution = ?, total_loan_cents = ?, outstanding_loan_cents = ?,
            monthly_financing_cents = ?, owner_payout_rule_note = ?, confidential_notes = ?
        WHERE vehicle_id = ?
      `).run(
        ownershipType,
        ownerId,
        acquisitionDate,
        acquisitionCostCents,
        financingInstitution,
        totalLoanCents,
        outstandingLoanCents,
        monthlyFinancingCents,
        ruleNote,
        typeof b.confidentialNotes === 'string' ? b.confidentialNotes.trim() : null,
        vehicleId
      );
    } else {
      db.prepare(`
        INSERT INTO vehicle_ownership_arrangements (
          vehicle_id, ownership_type, owner_id, acquisition_date, acquisition_cost_cents,
          financing_institution, total_loan_cents, outstanding_loan_cents, monthly_financing_cents,
          owner_payout_rule_note, confidential_notes, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        vehicleId,
        ownershipType,
        ownerId,
        acquisitionDate,
        acquisitionCostCents,
        financingInstitution,
        totalLoanCents,
        outstandingLoanCents,
        monthlyFinancingCents,
        ruleNote,
        typeof b.confidentialNotes === 'string' ? b.confidentialNotes.trim() : null
      );
    }

    writeAuditLog(db, {
      user: req.authUser,
      action: 'OWNERSHIP_ARRANGEMENT_SAVED',
      entityType: 'VEHICLE_OWNERSHIP',
      entityId: vehicleId,
      afterObj: { ownershipType, ownerId, outstandingLoanCents },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  });

  router.post('/finance/expenses', requirePermission('manage_expenses'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const vehicleId = b.vehicleId ? Number(b.vehicleId) : null;
    const category = ['MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING'].includes(b.category)
      ? b.category
      : 'OPERATING';
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    const amountCents = Math.round(Number(b.amountKsh || 0) * 100);
    const expenseDate = typeof b.expenseDate === 'string' && b.expenseDate ? b.expenseDate : new Date().toISOString().slice(0, 10);
    const reference = typeof b.reference === 'string' ? b.reference.trim() : `EXP-${String(Date.now()).slice(-5)}`;

    if (!description || amountCents <= 0) {
      res.status(400).json({ error: 'Expense description and positive amount (KSh) are required.' });
      return;
    }

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO expenses (vehicle_id, category, description, amount_cents, expense_date, reference, recorded_by_user_id, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `).run(vehicleId, category, description, amountCents, expenseDate, reference, req.authUser!.id);

    writeAuditLog(db, {
      user: req.authUser,
      action: 'EXPENSE_RECORDED',
      entityType: 'EXPENSE',
      entityId: Number(result.lastInsertRowid),
      afterObj: { vehicleId, category, amountCents, reference },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  router.post('/finance/expenses/:id/reverse', requirePermission('manage_expenses'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) {
      res.status(400).json({ error: 'A reversal reason is required to maintain financial audit integrity.' });
      return;
    }

    const db = getDb();
    const existing = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Expense record not found.' });
      return;
    }

    db.prepare('UPDATE expenses SET is_reversed = 1, reversal_reason = ? WHERE id = ?').run(reason, id);
    writeAuditLog(db, {
      user: req.authUser,
      action: 'EXPENSE_REVERSED',
      entityType: 'EXPENSE',
      entityId: id,
      beforeObj: { isReversed: 0, amountCents: existing.amount_cents },
      afterObj: { isReversed: 1, reason },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  router.post('/finance/owner-payments', requirePermission('manage_owner_contracts'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const vehicleId = Number(b.vehicleId);
    const ownerId = Number(b.ownerId);
    const leaseId = b.leaseId ? Number(b.leaseId) : null;
    const amountDueCents = Math.round(Number(b.amountDueKsh || 0) * 100);
    const amountPaidCents = Math.round(Number(b.amountPaidKsh || 0) * 100);
    const dueDate = typeof b.dueDate === 'string' && b.dueDate ? b.dueDate : new Date().toISOString().slice(0, 10);

    if (!vehicleId || !ownerId || amountDueCents <= 0) {
      res.status(400).json({ error: 'Vehicle, vehicle owner, and positive amount due (KSh) are required.' });
      return;
    }

    const status = amountPaidCents >= amountDueCents ? 'PAID' : amountPaidCents > 0 ? 'PARTIAL' : 'DUE';
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO owner_payments (
        vehicle_id, owner_id, lease_id, amount_due_cents, amount_paid_cents,
        status, due_date, paid_date, payment_reference, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      vehicleId,
      ownerId,
      leaseId,
      amountDueCents,
      amountPaidCents,
      status,
      dueDate,
      amountPaidCents > 0 ? dueDate : null,
      typeof b.paymentReference === 'string' ? b.paymentReference.trim() : null,
      typeof b.notes === 'string' ? b.notes.trim() : null
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'OWNER_PAYMENT_CREATED',
      entityType: 'OWNER_PAYMENT',
      entityId: Number(result.lastInsertRowid),
      afterObj: { vehicleId, ownerId, amountDueCents, amountPaidCents, status },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  router.patch('/finance/owner-payments/:id', requirePermission('manage_owner_contracts'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { amountPaidKsh, paymentReference } = req.body ?? {};
    const db = getDb();
    const existing = db.prepare('SELECT * FROM owner_payments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Owner payment record not found.' });
      return;
    }

    const newPaidCents = Math.round(Number(amountPaidKsh ?? Number(existing.amount_paid_cents) / 100) * 100);
    const dueCents = Number(existing.amount_due_cents);
    const status = newPaidCents >= dueCents ? 'PAID' : newPaidCents > 0 ? 'PARTIAL' : 'DUE';

    db.prepare(`
      UPDATE owner_payments
      SET amount_paid_cents = ?, status = ?, paid_date = CASE WHEN ? > 0 THEN date('now') ELSE paid_date END,
          payment_reference = COALESCE(?, payment_reference)
      WHERE id = ?
    `).run(newPaidCents, status, newPaidCents, paymentReference || null, id);

    writeAuditLog(db, {
      user: req.authUser,
      action: 'OWNER_PAYMENT_UPDATED',
      entityType: 'OWNER_PAYMENT',
      entityId: id,
      beforeObj: { amountPaidCents: existing.amount_paid_cents, status: existing.status },
      afterObj: { amountPaidCents: newPaidCents, status },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  });

  // ---------------- REPORTS ----------------
  router.get('/reports', requireAuth, (req: RequestWithUser, res) => {
    const db = getDb();
    const user = req.authUser!;
    const period = typeof req.query.period === 'string' ? req.query.period : 'ALL';

    let dateFloor = '1970-01-01';
    if (period === 'DAILY') {
      dateFloor = new Date().toISOString().slice(0, 10);
    } else if (period === 'WEEKLY') {
      dateFloor = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    } else if (period === 'MONTHLY') {
      dateFloor = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    }

    const utilizationByVehicle = db.prepare(`
      SELECT v.registration_number, v.make, v.model, v.status,
             COUNT(l.id) as lease_count,
             COALESCE(SUM(l.duration_days), 0) as total_leased_days
      FROM vehicles v
      LEFT JOIN leases l ON l.vehicle_id = v.id AND substr(l.collection_at, 1, 10) >= ?
      GROUP BY v.id
      ORDER BY total_leased_days DESC, v.id ASC
    `).all(dateFloor);

    const statusDistribution = db.prepare(`
      SELECT status, COUNT(*) as count FROM vehicles GROUP BY status
    `).all();

    const operationalReport = {
      period,
      utilizationByVehicle,
      statusDistribution,
      totalLeasesInPeriod: (db.prepare('SELECT COUNT(*) as cnt FROM leases WHERE substr(collection_at, 1, 10) >= ?').get(dateFloor) as { cnt: number }).cnt,
      totalIncidentsInPeriod: (db.prepare('SELECT COUNT(*) as cnt FROM incidents WHERE substr(occurred_at, 1, 10) >= ?').get(dateFloor) as { cnt: number }).cnt,
    };

    if (user.role !== 'ADMIN') {
      res.json({ operationalReport, financialReport: null });
      return;
    }

    const vehicles = db.prepare('SELECT id, registration_number, make, model FROM vehicles ORDER BY id ASC').all() as Array<{
      id: number;
      registration_number: string;
      make: string;
      model: string;
    }>;

    const vehiclePerformance = vehicles.map((v) => {
      const rev = (db.prepare(`
        SELECT COALESCE(SUM(amount_paid_cents), 0) as total
        FROM payments WHERE vehicle_id = ? AND verification_status = 'VERIFIED' AND payment_date >= ?
      `).get(v.id, dateFloor) as { total: number }).total;

      const ownerDue = (db.prepare(`
        SELECT COALESCE(SUM(amount_due_cents), 0) as total
        FROM owner_payments WHERE vehicle_id = ? AND due_date >= ?
      `).get(v.id, dateFloor) as { total: number }).total;

      const exp = (db.prepare(`
        SELECT COALESCE(SUM(amount_cents), 0) as total
        FROM expenses WHERE vehicle_id = ? AND is_reversed = 0 AND expense_date >= ?
      `).get(v.id, dateFloor) as { total: number }).total;

      return {
        vehicleId: v.id,
        registrationNumber: v.registration_number,
        vehicleName: `${v.make} ${v.model}`,
        verifiedRevenueCents: rev,
        ownerObligationsCents: ownerDue,
        expensesCents: exp,
        netContributionCents: rev - ownerDue - exp,
      };
    });

    const expensesByCategory = db.prepare(`
      SELECT category, COALESCE(SUM(amount_cents), 0) as total_cents
      FROM expenses
      WHERE is_reversed = 0 AND expense_date >= ?
      GROUP BY category
    `).all(dateFloor);

    res.json({
      operationalReport,
      financialReport: {
        period,
        vehiclePerformance,
        expensesByCategory,
      },
    });
  });

  // ---------------- NOTIFICATIONS ----------------
  router.get('/notifications', requireAuth, (req: RequestWithUser, res) => {
    const db = getDb();
    refreshOperationalStatusesAndNotifications(db);
    const role = req.authUser!.role;
    const notifications = db.prepare(`
      SELECT * FROM notifications
      WHERE target_role = 'ALL' OR target_role = ?
      ORDER BY is_read ASC, created_at DESC
      LIMIT 25
    `).all(role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE');
    res.json({ notifications });
  });

  router.post('/notifications/:id/read', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    getDb().prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (_req, res) => {
    getDb().prepare('UPDATE notifications SET is_read = 1').run();
    res.json({ ok: true });
  });

  // ---------------- GOVERNANCE: USERS, RBAC, AUDIT LOGS, DECISIONS, DEMO DATA ----------------
  router.get('/governance/rbac', requireAuth, (req: RequestWithUser, res) => {
    const allowed =
      req.authUser!.role === 'ADMIN' ||
      req.authUser!.role === 'DEVELOPER' ||
      hasPermission(req.authUser, 'manage_users') ||
      hasPermission(req.authUser, 'view_audit_logs');
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for RBAC governance overview.', code: 'FORBIDDEN' });
      return;
    }
    res.json({
      rolePermissions: ROLE_PERMISSIONS,
      permissionCatalog: PERMISSION_CATALOG,
    });
  });

  router.get('/users', requirePermission('manage_users'), (_req, res) => {
    const rows = getDb()
      .prepare('SELECT id, username, full_name, email, role, permissions_override_json, is_active, last_login_at, created_at FROM users ORDER BY id ASC')
      .all() as Array<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        permissions_override_json: string | null;
        is_active: number;
        last_login_at: string | null;
        created_at: string;
      }>;
    const users = rows.map((r) => {
      const resolved = resolveUserPermissions(r.role, r.permissions_override_json);
      return {
        id: r.id,
        username: r.username,
        full_name: r.full_name,
        email: r.email,
        role: r.role,
        is_active: r.is_active,
        last_login_at: r.last_login_at,
        created_at: r.created_at,
        effectivePermissions: resolved.permissions,
        hasCustomPermissions: resolved.hasCustomPermissions,
      };
    });
    res.json({ users });
  });

  router.post('/users', requirePermission('manage_users'), (req: RequestWithUser, res) => {
    const { username, fullName, email, role, password, permissions } = req.body ?? {};
    if (!username || !fullName || !email || !['ADMIN', 'EMPLOYEE', 'DEVELOPER'].includes(role) || !password || String(password).length < 8) {
      res.status(400).json({ error: 'Valid username, full name, email, role, and password (min 8 chars) are required.' });
      return;
    }

    let overrideJson: string | null = null;
    if (permissions !== undefined && permissions !== null) {
      const validPerms = validatePermissionList(permissions);
      if (!validPerms) {
        res.status(400).json({ error: 'Invalid permission list provided.' });
        return;
      }
      overrideJson = JSON.stringify(validPerms);
    }

    const db = getDb();
    try {
      const result = db.prepare(`
        INSERT INTO users (username, full_name, email, role, permissions_override_json, password_hash, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(
        String(username).trim().toLowerCase(),
        String(fullName).trim(),
        String(email).trim(),
        role,
        overrideJson,
        hashPassword(String(password))
      );

      writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_CREATED',
        entityType: 'USER',
        entityId: Number(result.lastInsertRowid),
        afterObj: { username: String(username).trim().toLowerCase(), role, hasCustomPermissions: overrideJson !== null },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Username or email already exists.' });
    }
  });

  router.patch('/users/:id', requirePermission('manage_users'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const { role, isActive, fullName, email, permissions, newPassword } = req.body ?? {};
    const db = getDb();
    const existing = db
      .prepare('SELECT id, username, full_name, email, role, permissions_override_json, is_active FROM users WHERE id = ?')
      .get(id) as
      | {
          id: number;
          username: string;
          full_name: string;
          email: string;
          role: UserRole;
          permissions_override_json: string | null;
          is_active: number;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (id === req.authUser!.id && isActive === false) {
      res.status(400).json({ error: 'You cannot deactivate your own active session account.' });
      return;
    }
    if (id === req.authUser!.id && typeof role === 'string' && role !== 'ADMIN') {
      res.status(400).json({ error: 'You cannot downgrade your own active Administrator role.' });
      return;
    }

    const nextRole: UserRole = ['ADMIN', 'EMPLOYEE', 'DEVELOPER'].includes(role) ? role : existing.role;
    const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active;
    const nextFullName = typeof fullName === 'string' && fullName.trim() ? fullName.trim() : existing.full_name;
    const nextEmail = typeof email === 'string' && email.trim() ? email.trim() : existing.email;

    let nextOverrideJson = existing.permissions_override_json;
    if (permissions === null) {
      nextOverrideJson = null;
    } else if (permissions !== undefined) {
      const validPerms = validatePermissionList(permissions);
      if (!validPerms) {
        res.status(400).json({ error: 'Invalid permissions array supplied.' });
        return;
      }
      if (id === req.authUser!.id && !validPerms.includes('manage_users')) {
        res.status(400).json({ error: 'You cannot remove manage_users from your own active session account.' });
        return;
      }
      nextOverrideJson = JSON.stringify(validPerms);
    }

    if (newPassword !== undefined && newPassword !== '') {
      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        res.status(400).json({ error: 'Reset password must be at least 8 characters.' });
        return;
      }
    }

    try {
      db.prepare(`
        UPDATE users
        SET role = ?, is_active = ?, full_name = ?, email = ?, permissions_override_json = ?
        WHERE id = ?
      `).run(nextRole, nextActive, nextFullName, nextEmail, nextOverrideJson, id);

      if (typeof newPassword === 'string' && newPassword.length >= 8) {
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), id);
      }

      const prevResolved = resolveUserPermissions(existing.role, existing.permissions_override_json);
      const nextResolved = resolveUserPermissions(nextRole, nextOverrideJson);

      writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_PERMISSIONS_UPDATED',
        entityType: 'USER',
        entityId: id,
        beforeObj: {
          role: existing.role,
          isActive: existing.is_active === 1,
          fullName: existing.full_name,
          email: existing.email,
          permissionsCount: prevResolved.permissions.length,
          hasCustomPermissions: prevResolved.hasCustomPermissions,
        },
        afterObj: {
          role: nextRole,
          isActive: nextActive === 1,
          fullName: nextFullName,
          email: nextEmail,
          permissionsCount: nextResolved.permissions.length,
          hasCustomPermissions: nextResolved.hasCustomPermissions,
          passwordReset: Boolean(typeof newPassword === 'string' && newPassword.length >= 8),
        },
        contextNote:
          typeof newPassword === 'string' && newPassword.length >= 8
            ? `Updated role/permissions and reset password for @${existing.username}.`
            : `Updated role/permissions for @${existing.username}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Failed to update user.' });
    }
  });

  router.get('/audit-logs', requirePermission('view_audit_logs'), (req: RequestWithUser, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim().toUpperCase() : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim().toUpperCase() : '';
    const rawLimit = Number(req.query.limit || 250);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 10), 500) : 250;

    let query = `
      SELECT id, user_id, username_snapshot, user_role_snapshot, action,
             entity_type, entity_id, before_json, after_json, context_note, ip_address, created_at
      FROM audit_logs
      WHERE 1=1
    `;
    const params: Array<string | number> = [];
    if (entityType && entityType !== 'ALL') {
      query += ' AND entity_type = ?';
      params.push(entityType);
    }
    if (role && role !== 'ALL') {
      query += ' AND user_role_snapshot = ?';
      params.push(role);
    }
    if (search) {
      query += ` AND (
        LOWER(username_snapshot) LIKE ? OR
        LOWER(action) LIKE ? OR
        LOWER(entity_type) LIKE ? OR
        LOWER(COALESCE(entity_id, '')) LIKE ? OR
        LOWER(COALESCE(context_note, '')) LIKE ?
      )`;
      const pat = `%${search}%`;
      params.push(pat, pat, pat, pat, pat);
    }
    query += ' ORDER BY id DESC LIMIT ?';
    params.push(limit);

    const rows = db.prepare(query).all(...params);
    const entityTypes = (
      db.prepare('SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC').all() as Array<{ entity_type: string }>
    ).map((r) => r.entity_type);

    res.json({ logs: rows, entityTypes });
  });

  // ---------------- BUSINESS DECISIONS GOVERNANCE ----------------
  router.get('/system/decisions', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(`
        SELECT id, topic, category, impact, current_placeholder, proposed_resolution,
               owner, status, decided_by_name, decided_at, updated_at
        FROM business_decisions
        ORDER BY id ASC
      `)
      .all() as Array<{
        id: number;
        topic: string;
        category: string;
        impact: string;
        current_placeholder: string;
        proposed_resolution: string | null;
        owner: string;
        status: string;
        decided_by_name: string | null;
        decided_at: string | null;
        updated_at: string;
      }>;

    const decisions = rows.map((r) => ({
      id: r.id,
      topic: r.topic,
      category: r.category,
      impact: r.impact,
      currentPlaceholder: r.current_placeholder,
      proposedResolution: r.proposed_resolution,
      owner: r.owner,
      status: r.status,
      decidedByName: r.decided_by_name,
      decidedAt: r.decided_at,
      updatedAt: r.updated_at,
    }));

    const summary = {
      total: decisions.length,
      pending: decisions.filter((d) => d.status === 'PENDING_CONFIRMATION').length,
      inReview: decisions.filter((d) => d.status === 'IN_REVIEW').length,
      approved: decisions.filter((d) => d.status === 'APPROVED').length,
      deferred: decisions.filter((d) => d.status === 'DEFERRED').length,
    };

    res.json({ decisions, summary });
  });

  router.post('/system/decisions', requirePermission('manage_decisions'), (req: RequestWithUser, res) => {
    const b = req.body ?? {};
    const topic = typeof b.topic === 'string' ? b.topic.trim() : '';
    const category = ['COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL'].includes(b.category)
      ? b.category
      : 'OPERATIONS';
    const impact = typeof b.impact === 'string' ? b.impact.trim() : '';
    const currentPlaceholder = typeof b.currentPlaceholder === 'string' ? b.currentPlaceholder.trim() : '';
    const proposedResolution = typeof b.proposedResolution === 'string' ? b.proposedResolution.trim() : null;
    const owner = typeof b.owner === 'string' && b.owner.trim() ? b.owner.trim() : 'Harold & Victor';
    const status = ['PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED'].includes(b.status)
      ? b.status
      : 'PENDING_CONFIRMATION';

    if (!topic || !impact || !currentPlaceholder) {
      res.status(400).json({ error: 'Topic, impact, and current operational rule/placeholder are required.' });
      return;
    }

    const db = getDb();
    const isFinal = status === 'APPROVED' || status === 'DEFERRED';
    const result = db.prepare(`
      INSERT INTO business_decisions (
        topic, category, impact, current_placeholder, proposed_resolution,
        owner, status, decided_by_user_id, decided_by_name, decided_at, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      topic,
      category,
      impact,
      currentPlaceholder,
      proposedResolution || null,
      owner,
      status,
      isFinal ? req.authUser!.id : null,
      isFinal ? req.authUser!.fullName : null,
      isFinal ? new Date().toISOString() : null
    );

    const newId = Number(result.lastInsertRowid);
    writeAuditLog(db, {
      user: req.authUser,
      action: 'BUSINESS_DECISION_CREATED',
      entityType: 'BUSINESS_DECISION',
      entityId: newId,
      afterObj: { topic, category, status, owner },
      contextNote: `Logged governance business decision #${newId}: ${topic}.`,
      ipAddress: req.ip,
    });

    res.status(201).json({ id: newId });
  });

  router.patch('/system/decisions/:id', requirePermission('manage_decisions'), (req: RequestWithUser, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM business_decisions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Business decision not found.' });
      return;
    }

    const b = req.body ?? {};
    const nextTopic = typeof b.topic === 'string' && b.topic.trim() ? b.topic.trim() : String(existing.topic);
    const nextCategory = ['COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL'].includes(b.category)
      ? b.category
      : String(existing.category);
    const nextImpact = typeof b.impact === 'string' && b.impact.trim() ? b.impact.trim() : String(existing.impact);
    const nextPlaceholder =
      typeof b.currentPlaceholder === 'string' && b.currentPlaceholder.trim()
        ? b.currentPlaceholder.trim()
        : String(existing.current_placeholder);
    const nextResolution =
      b.proposedResolution !== undefined
        ? typeof b.proposedResolution === 'string'
          ? b.proposedResolution.trim() || null
          : null
        : (existing.proposed_resolution as string | null);
    const nextOwner = typeof b.owner === 'string' && b.owner.trim() ? b.owner.trim() : String(existing.owner);
    const nextStatus = ['PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED'].includes(b.status)
      ? b.status
      : String(existing.status);

    const shouldStampSignoff = nextStatus === 'APPROVED' || nextStatus === 'DEFERRED';
    const decidedById = shouldStampSignoff ? req.authUser!.id : null;
    const decidedByName = shouldStampSignoff ? req.authUser!.fullName : null;
    const decidedAt = shouldStampSignoff ? new Date().toISOString() : null;

    db.prepare(`
      UPDATE business_decisions
      SET topic = ?, category = ?, impact = ?, current_placeholder = ?,
          proposed_resolution = ?, owner = ?, status = ?,
          decided_by_user_id = ?, decided_by_name = ?, decided_at = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      nextTopic,
      nextCategory,
      nextImpact,
      nextPlaceholder,
      nextResolution,
      nextOwner,
      nextStatus,
      decidedById,
      decidedByName,
      decidedAt,
      id
    );

    writeAuditLog(db, {
      user: req.authUser,
      action: 'BUSINESS_DECISION_UPDATED',
      entityType: 'BUSINESS_DECISION',
      entityId: id,
      beforeObj: {
        status: existing.status,
        currentPlaceholder: existing.current_placeholder,
        proposedResolution: existing.proposed_resolution,
        owner: existing.owner,
      },
      afterObj: {
        status: nextStatus,
        currentPlaceholder: nextPlaceholder,
        proposedResolution: nextResolution,
        owner: nextOwner,
      },
      contextNote: `Updated decision #${id} (${nextTopic}) to ${nextStatus}.`,
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  });

  // ---------------- DEMONSTRATION DATA MANAGEMENT ----------------
  router.get('/demo/overview', requirePermission('reset_demo_data'), (req: RequestWithUser, res) => {
    const db = getDb();
    const canViewFinancials = hasPermission(req.authUser, 'view_financials');

    const countPair = (table: string) => {
      const row = db
        .prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END), 0) as demo_count,
            COALESCE(SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END), 0) as live_count
          FROM ${table}
        `)
        .get() as { demo_count: number; live_count: number };
      return { demo: row.demo_count, live: row.live_count };
    };

    const counts: Record<string, { demo: number; live: number }> = {
      vehicles: countPair('vehicles'),
      clients: countPair('clients'),
      bookings: countPair('bookings'),
      leases: countPair('leases'),
      payments: countPair('payments'),
      maintenance: countPair('maintenance_records'),
      incidents: countPair('incidents'),
      contracts: countPair('contracts'),
    };
    if (canViewFinancials) {
      counts.owners = countPair('vehicle_owners');
      counts.expenses = countPair('expenses');
    }

    const vehicles = db
      .prepare('SELECT id, registration_number, make, model, year, category, color, status, daily_rate_cents, condition_summary, current_mileage, created_at FROM vehicles WHERE is_demo = 1 ORDER BY id DESC')
      .all();
    const clients = db
      .prepare('SELECT id, full_name, phone, email, national_id_or_passport, driver_license_no, address, internal_notes, created_at FROM clients WHERE is_demo = 1 ORDER BY id DESC')
      .all();
    const bookings = db
      .prepare(`
        SELECT b.id, b.booking_ref, b.collection_at, b.expected_return_at, b.status, b.agreed_charge_cents, b.notes,
               v.registration_number, c.full_name as client_name
        FROM bookings b
        JOIN vehicles v ON v.id = b.vehicle_id
        JOIN clients c ON c.id = b.client_id
        WHERE b.is_demo = 1
        ORDER BY b.id DESC
      `)
      .all();
    const maintenance = db
      .prepare(`
        SELECT m.id, m.vehicle_id, m.record_type, m.title, m.description, m.scheduled_date, m.status,
               v.registration_number
               ${canViewFinancials ? ', m.cost_cents' : ''}
        FROM maintenance_records m
        JOIN vehicles v ON v.id = m.vehicle_id
        WHERE m.is_demo = 1
        ORDER BY m.id DESC
      `)
      .all();
    const incidents = db
      .prepare(`
        SELECT i.id, i.vehicle_id, i.incident_type, i.occurred_at, i.description, i.evidence_note,
               i.resolution_status, v.registration_number, c.full_name as client_name
        FROM incidents i
        JOIN vehicles v ON v.id = i.vehicle_id
        LEFT JOIN clients c ON c.id = i.client_id
        WHERE i.is_demo = 1
        ORDER BY i.id DESC
      `)
      .all();

    const records: Record<string, unknown[]> = {
      vehicles,
      clients,
      bookings,
      maintenance,
      incidents,
    };

    if (canViewFinancials) {
      records.owners = db
        .prepare('SELECT id, owner_name, contact_phone, contact_email, id_or_company_ref, notes, created_at FROM vehicle_owners WHERE is_demo = 1 ORDER BY id DESC')
        .all();
      records.expenses = db
        .prepare(`
          SELECT e.id, e.vehicle_id, e.category, e.description, e.amount_cents, e.expense_date, e.reference, e.is_reversed,
                 v.registration_number
          FROM expenses e
          LEFT JOIN vehicles v ON v.id = e.vehicle_id
          WHERE e.is_demo = 1
          ORDER BY e.id DESC
        `)
        .all();
    }

    res.json({ counts, records, canViewFinancials });
  });

  router.post('/demo/records', requirePermission('manage_demo_data'), (req: RequestWithUser, res) => {
    const db = getDb();
    const b = req.body ?? {};
    const entityType = typeof b.entityType === 'string' ? b.entityType.trim().toUpperCase() : '';
    const canViewFinancials = hasPermission(req.authUser, 'view_financials');

    try {
      if (entityType === 'VEHICLE') {
        const reg = typeof b.registrationNumber === 'string' ? b.registrationNumber.trim().toUpperCase() : '';
        const make = typeof b.make === 'string' ? b.make.trim() : '';
        const model = typeof b.model === 'string' ? b.model.trim() : '';
        const year = Number(b.year || new Date().getFullYear());
        const vin = typeof b.vinOrChassis === 'string' && b.vinOrChassis.trim()
          ? b.vinOrChassis.trim().toUpperCase()
          : `DEMO-VIN-${Date.now()}`;
        const category = ['SUV', 'Sedan', 'Crossover', 'Executive'].includes(b.category) ? b.category : 'SUV';
        const color = typeof b.color === 'string' && b.color.trim() ? b.color.trim() : 'Silver';
        const dailyRateCents = Math.round(Number(b.dailyRateKsh || 6500) * 100);
        const conditionSummary =
          typeof b.conditionSummary === 'string' && b.conditionSummary.trim()
            ? b.conditionSummary.trim()
            : 'Illustrative demonstration vehicle record.';
        if (!reg || !make || !model) {
          res.status(400).json({ error: 'Registration number, make, and model are required for a demo vehicle.' });
          return;
        }
        const nextDate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
        const result = db.prepare(`
          INSERT INTO vehicles (
            registration_number, make, model, year, vin_or_chassis, category, color,
            current_mileage, condition_summary, status, daily_rate_cents,
            insurance_provider, insurance_policy_number, insurance_expiry_date,
            service_interval_km, next_service_mileage, next_service_date, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, 'Demo Comprehensive Insurer', ?, ?, 10000, 10000, ?, 1)
        `).run(
          reg,
          make,
          model,
          year,
          vin,
          category,
          color,
          Number(b.currentMileage || 25000),
          conditionSummary,
          dailyRateCents,
          `DEMO-POL-${Date.now().toString().slice(-6)}`,
          nextDate,
          nextDate
        );
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_VEHICLE',
          entityId: newId,
          afterObj: { registrationNumber: reg, make, model, isDemo: true },
          contextNote: `Created demonstration vehicle ${reg} (${make} ${model}).`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      if (entityType === 'CLIENT') {
        const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : '';
        const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
        const nationalId =
          typeof b.nationalId === 'string' && b.nationalId.trim()
            ? b.nationalId.trim().toUpperCase()
            : `DEMO-ID-${Date.now().toString().slice(-6)}`;
        const licenseNo =
          typeof b.driverLicenseNo === 'string' && b.driverLicenseNo.trim()
            ? b.driverLicenseNo.trim().toUpperCase()
            : `DL-DEMO-${Date.now().toString().slice(-5)}`;
        if (!fullName || !phone) {
          res.status(400).json({ error: 'Full name and phone are required for a demo client.' });
          return;
        }
        const result = db.prepare(`
          INSERT INTO clients (
            full_name, phone, email, national_id_or_passport, driver_license_no,
            address, is_returning, internal_notes, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1)
        `).run(
          fullName,
          phone,
          typeof b.email === 'string' && b.email.trim() ? b.email.trim() : null,
          nationalId,
          licenseNo,
          typeof b.address === 'string' && b.address.trim() ? b.address.trim() : 'Westlands, Nairobi (Demo)',
          typeof b.internalNotes === 'string' && b.internalNotes.trim()
            ? b.internalNotes.trim()
            : 'Created via Demonstration Data Console.'
        );
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_CLIENT',
          entityId: newId,
          afterObj: { fullName, phone, nationalId, isDemo: true },
          contextNote: `Created demonstration client ${fullName}.`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      if (entityType === 'MAINTENANCE') {
        const vehicleId = Number(b.vehicleId);
        const title = typeof b.title === 'string' ? b.title.trim() : '';
        const description = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : 'Demo maintenance task.';
        const scheduledDate = typeof b.scheduledDate === 'string' && b.scheduledDate ? b.scheduledDate : new Date().toISOString().slice(0, 10);
        if (!vehicleId || !title) {
          res.status(400).json({ error: 'Vehicle and maintenance title are required.' });
          return;
        }
        const veh = db.prepare('SELECT id, current_mileage, is_demo FROM vehicles WHERE id = ?').get(vehicleId) as
          | { id: number; current_mileage: number; is_demo: number }
          | undefined;
        if (!veh || veh.is_demo !== 1) {
          res.status(400).json({ error: 'Demo maintenance records must target an existing demonstration vehicle.' });
          return;
        }
        const result = db.prepare(`
          INSERT INTO maintenance_records (
            vehicle_id, record_type, title, description, mileage_at_service,
            scheduled_date, status, cost_cents, recorded_by_user_id, is_demo
          ) VALUES (?, 'SCHEDULED_SERVICE', ?, ?, ?, ?, 'UPCOMING', 0, ?, 1)
        `).run(vehicleId, title, description, veh.current_mileage, scheduledDate, req.authUser!.id);
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_MAINTENANCE',
          entityId: newId,
          afterObj: { vehicleId, title, scheduledDate, isDemo: true },
          contextNote: `Created demonstration maintenance record "${title}".`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      if (entityType === 'INCIDENT') {
        const vehicleId = Number(b.vehicleId);
        const description = typeof b.description === 'string' ? b.description.trim() : '';
        const incidentType = ['VEHICLE_DAMAGE', 'TRAFFIC_VIOLATION', 'SPEEDING', 'UNPAID_CHARGE', 'LATE_RETURN', 'OTHER'].includes(b.incidentType)
          ? b.incidentType
          : 'OTHER';
        if (!vehicleId || !description) {
          res.status(400).json({ error: 'Demo vehicle and incident description are required.' });
          return;
        }
        const veh = db.prepare('SELECT id, is_demo FROM vehicles WHERE id = ?').get(vehicleId) as
          | { id: number; is_demo: number }
          | undefined;
        if (!veh || veh.is_demo !== 1) {
          res.status(400).json({ error: 'Demo incidents must target an existing demonstration vehicle.' });
          return;
        }
        const result = db.prepare(`
          INSERT INTO incidents (
            vehicle_id, client_id, incident_type, occurred_at, description,
            evidence_note, client_liable, charge_amount_cents, resolution_status, recorded_by_user_id, is_demo
          ) VALUES (?, NULL, ?, ?, ?, ?, 0, 0, 'OPEN', ?, 1)
        `).run(
          vehicleId,
          incidentType,
          new Date().toISOString(),
          description,
          typeof b.evidenceNote === 'string' && b.evidenceNote.trim() ? b.evidenceNote.trim() : 'Demo incident test entry.',
          req.authUser!.id
        );
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_INCIDENT',
          entityId: newId,
          afterObj: { vehicleId, incidentType, description, isDemo: true },
          contextNote: `Created demonstration incident (${incidentType}).`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      if (entityType === 'OWNER') {
        if (!canViewFinancials) {
          res.status(403).json({ error: 'Financial/owner permission required to create demo owner records.', code: 'FORBIDDEN' });
          return;
        }
        const ownerName = typeof b.ownerName === 'string' ? b.ownerName.trim() : '';
        const contactPhone = typeof b.contactPhone === 'string' ? b.contactPhone.trim() : '';
        if (!ownerName || !contactPhone) {
          res.status(400).json({ error: 'Owner name and contact phone are required.' });
          return;
        }
        const result = db.prepare(`
          INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
          VALUES (?, ?, ?, ?, ?, 1)
        `).run(
          ownerName,
          contactPhone,
          typeof b.contactEmail === 'string' ? b.contactEmail.trim() : null,
          typeof b.idOrCompanyRef === 'string' && b.idOrCompanyRef.trim()
            ? b.idOrCompanyRef.trim()
            : `DEMO-OWN-${Date.now().toString().slice(-4)}`,
          typeof b.notes === 'string' ? b.notes.trim() : 'Demo external vehicle owner.'
        );
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_OWNER',
          entityId: newId,
          afterObj: { ownerName, isDemo: true },
          contextNote: `Created demonstration vehicle owner ${ownerName}.`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      if (entityType === 'EXPENSE') {
        if (!canViewFinancials) {
          res.status(403).json({ error: 'Financial permission required to create demo expenses.', code: 'FORBIDDEN' });
          return;
        }
        const description = typeof b.description === 'string' ? b.description.trim() : '';
        const amountCents = Math.round(Number(b.amountKsh || 0) * 100);
        const category = ['MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING'].includes(b.category)
          ? b.category
          : 'OPERATING';
        const vehicleId = b.vehicleId ? Number(b.vehicleId) : null;
        if (!description || amountCents <= 0) {
          res.status(400).json({ error: 'Expense description and positive amount (KSh) are required.' });
          return;
        }
        const result = db.prepare(`
          INSERT INTO expenses (
            vehicle_id, category, description, amount_cents, expense_date,
            reference, recorded_by_user_id, is_reversed, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
        `).run(
          vehicleId,
          category,
          description,
          amountCents,
          new Date().toISOString().slice(0, 10),
          `EXP-DEMO-${Date.now().toString().slice(-5)}`,
          req.authUser!.id
        );
        const newId = Number(result.lastInsertRowid);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_CREATED',
          entityType: 'DEMO_EXPENSE',
          entityId: newId,
          afterObj: { category, description, amountCents, isDemo: true },
          contextNote: `Created demonstration expense (${category}).`,
          ipAddress: req.ip,
        });
        res.status(201).json({ id: newId });
        return;
      }

      res.status(400).json({ error: 'Unsupported demonstration entity type.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create demo record.';
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'A record with that unique registration, VIN, or ID already exists.' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  router.patch('/demo/records/:entityType/:id', requirePermission('manage_demo_data'), (req: RequestWithUser, res) => {
    const entityType = String(req.params.entityType || '').toUpperCase();
    const id = Number(req.params.id);
    const db = getDb();
    const b = req.body ?? {};
    const canViewFinancials = hasPermission(req.authUser, 'view_financials');

    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid record ID.' });
      return;
    }

    if (entityType === 'VEHICLE') {
      const existing = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }
      if (existing.is_demo !== 1) {
        res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be modified here.' });
        return;
      }
      const nextStatus = typeof b.status === 'string' ? b.status : String(existing.status);
      if (nextStatus === 'AVAILABLE' && existing.status !== 'AVAILABLE') {
        const blocking = db
          .prepare("SELECT lease_ref, status FROM leases WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION') LIMIT 1")
          .get(id) as { lease_ref: string; status: string } | undefined;
        if (blocking) {
          res.status(409).json({
            error: `Cannot mark vehicle AVAILABLE while lease ${blocking.lease_ref} is ${blocking.status}.`,
          });
          return;
        }
      }
      const nextRate = b.dailyRateKsh !== undefined ? Math.round(Number(b.dailyRateKsh) * 100) : Number(existing.daily_rate_cents);
      const nextCondition = typeof b.conditionSummary === 'string' ? b.conditionSummary.trim() : String(existing.condition_summary);
      const nextColor = typeof b.color === 'string' && b.color.trim() ? b.color.trim() : String(existing.color);
      db.prepare('UPDATE vehicles SET status = ?, daily_rate_cents = ?, condition_summary = ?, color = ? WHERE id = ?').run(
        nextStatus,
        nextRate,
        nextCondition,
        nextColor,
        id
      );
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_VEHICLE',
        entityId: id,
        beforeObj: { status: existing.status, dailyRateCents: existing.daily_rate_cents, color: existing.color },
        afterObj: { status: nextStatus, dailyRateCents: nextRate, color: nextColor },
        contextNote: `Updated demo vehicle ${existing.registration_number}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    if (entityType === 'CLIENT') {
      const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Client not found.' });
        return;
      }
      if (existing.is_demo !== 1) {
        res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be modified here.' });
        return;
      }
      const nextName = typeof b.fullName === 'string' && b.fullName.trim() ? b.fullName.trim() : String(existing.full_name);
      const nextPhone = typeof b.phone === 'string' && b.phone.trim() ? b.phone.trim() : String(existing.phone);
      const nextAddress = typeof b.address === 'string' && b.address.trim() ? b.address.trim() : String(existing.address);
      const nextNotes = typeof b.internalNotes === 'string' ? b.internalNotes.trim() : (existing.internal_notes as string | null);
      db.prepare('UPDATE clients SET full_name = ?, phone = ?, address = ?, internal_notes = ? WHERE id = ?').run(
        nextName,
        nextPhone,
        nextAddress,
        nextNotes,
        id
      );
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_CLIENT',
        entityId: id,
        beforeObj: { fullName: existing.full_name, phone: existing.phone },
        afterObj: { fullName: nextName, phone: nextPhone },
        contextNote: `Updated demo client ${nextName}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    if (entityType === 'MAINTENANCE') {
      const existing = db.prepare('SELECT * FROM maintenance_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing || existing.is_demo !== 1) {
        res.status(404).json({ error: 'Demonstration maintenance record not found.' });
        return;
      }
      const nextTitle = typeof b.title === 'string' && b.title.trim() ? b.title.trim() : String(existing.title);
      const nextStatus = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(b.status) ? b.status : String(existing.status);
      const nextDate = typeof b.scheduledDate === 'string' && b.scheduledDate ? b.scheduledDate : String(existing.scheduled_date);
      db.prepare('UPDATE maintenance_records SET title = ?, status = ?, scheduled_date = ? WHERE id = ?').run(
        nextTitle,
        nextStatus,
        nextDate,
        id
      );
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_MAINTENANCE',
        entityId: id,
        beforeObj: { title: existing.title, status: existing.status },
        afterObj: { title: nextTitle, status: nextStatus },
        contextNote: `Updated demo maintenance record #${id}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    if (entityType === 'INCIDENT') {
      const existing = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing || existing.is_demo !== 1) {
        res.status(404).json({ error: 'Demonstration incident record not found.' });
        return;
      }
      const nextStatus = ['OPEN', 'UNDER_REVIEW', 'RESOLVED'].includes(b.resolutionStatus)
        ? b.resolutionStatus
        : String(existing.resolution_status);
      const nextDesc = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : String(existing.description);
      db.prepare('UPDATE incidents SET resolution_status = ?, description = ? WHERE id = ?').run(nextStatus, nextDesc, id);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_INCIDENT',
        entityId: id,
        beforeObj: { resolutionStatus: existing.resolution_status },
        afterObj: { resolutionStatus: nextStatus },
        contextNote: `Updated demo incident #${id}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    if (entityType === 'BOOKING') {
      const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing || existing.is_demo !== 1) {
        res.status(404).json({ error: 'Demonstration booking not found.' });
        return;
      }
      const nextStatus = ['ENQUIRY', 'CONFIRMED', 'CANCELLED'].includes(b.status) ? b.status : String(existing.status);
      const nextNotes = typeof b.notes === 'string' ? b.notes.trim() : (existing.notes as string | null);
      db.prepare('UPDATE bookings SET status = ?, notes = ? WHERE id = ?').run(nextStatus, nextNotes, id);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_BOOKING',
        entityId: id,
        beforeObj: { status: existing.status },
        afterObj: { status: nextStatus },
        contextNote: `Updated demo booking ${existing.booking_ref}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    if (entityType === 'EXPENSE' || entityType === 'OWNER') {
      if (!canViewFinancials) {
        res.status(403).json({ error: 'Financial permission required.', code: 'FORBIDDEN' });
        return;
      }
      if (entityType === 'EXPENSE') {
        const existing = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
        if (!existing || existing.is_demo !== 1) {
          res.status(404).json({ error: 'Demonstration expense not found.' });
          return;
        }
        const nextDesc = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : String(existing.description);
        const nextAmt = b.amountKsh !== undefined ? Math.round(Number(b.amountKsh) * 100) : Number(existing.amount_cents);
        db.prepare('UPDATE expenses SET description = ?, amount_cents = ? WHERE id = ?').run(nextDesc, nextAmt, id);
        writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_EXPENSE',
          entityId: id,
          beforeObj: { description: existing.description, amountCents: existing.amount_cents },
          afterObj: { description: nextDesc, amountCents: nextAmt },
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }
      const existing = db.prepare('SELECT * FROM vehicle_owners WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing || existing.is_demo !== 1) {
        res.status(404).json({ error: 'Demonstration owner not found.' });
        return;
      }
      const nextName = typeof b.ownerName === 'string' && b.ownerName.trim() ? b.ownerName.trim() : String(existing.owner_name);
      const nextPhone = typeof b.contactPhone === 'string' && b.contactPhone.trim() ? b.contactPhone.trim() : String(existing.contact_phone);
      db.prepare('UPDATE vehicle_owners SET owner_name = ?, contact_phone = ? WHERE id = ?').run(nextName, nextPhone, id);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_UPDATED',
        entityType: 'DEMO_OWNER',
        entityId: id,
        beforeObj: { ownerName: existing.owner_name },
        afterObj: { ownerName: nextName },
        ipAddress: req.ip,
      });
      res.json({ ok: true });
      return;
    }

    res.status(400).json({ error: 'Unsupported demonstration entity type.' });
  });

  router.delete('/demo/records/:entityType/:id', requirePermission('manage_demo_data'), (req: RequestWithUser, res) => {
    const entityType = String(req.params.entityType || '').toUpperCase();
    const id = Number(req.params.id);
    const db = getDb();
    const canViewFinancials = hasPermission(req.authUser, 'view_financials');

    const tableMap: Record<string, { table: string; financialOnly?: boolean }> = {
      VEHICLE: { table: 'vehicles' },
      CLIENT: { table: 'clients' },
      BOOKING: { table: 'bookings' },
      MAINTENANCE: { table: 'maintenance_records' },
      INCIDENT: { table: 'incidents' },
      EXPENSE: { table: 'expenses', financialOnly: true },
      OWNER: { table: 'vehicle_owners', financialOnly: true },
    };

    const meta = tableMap[entityType];
    if (!meta || !Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid demonstration entity type or ID.' });
      return;
    }
    if (meta.financialOnly && !canViewFinancials) {
      res.status(403).json({ error: 'Financial permission required to delete this demonstration record.', code: 'FORBIDDEN' });
      return;
    }

    const existing = db.prepare(`SELECT * FROM ${meta.table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
    if (existing.is_demo !== 1) {
      res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be cleared through this control.' });
      return;
    }

    try {
      db.prepare(`DELETE FROM ${meta.table} WHERE id = ? AND is_demo = 1`).run(id);
      writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_RECORD_DELETED',
        entityType: `DEMO_${entityType}`,
        entityId: id,
        beforeObj: existing,
        contextNote: `Cleared demonstration ${entityType.toLowerCase()} record #${id}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    } catch {
      res.status(409).json({
        error: `Cannot delete ${entityType.toLowerCase()} #${id} individually while dependent bookings, leases, or maintenance records reference it. Clear dependent records or use "Clear All Demo Data".`,
      });
    }
  });

  router.post('/demo/clear', requirePermission('manage_demo_data'), (req: RequestWithUser, res) => {
    const db = getDb();
    const deletedCounts = clearDemonstrationDataOnly(db);

    writeAuditLog(db, {
      user: req.authUser,
      action: 'DEMO_DATA_CLEARED',
      entityType: 'SYSTEM',
      entityId: 'DEMO_DATASET',
      afterObj: deletedCounts,
      contextNote: 'Cleared demonstration records while preserving live operational records and user accounts.',
      ipAddress: req.ip,
    });

    res.json({ ok: true, deletedCounts });
  });

  router.get('/system/technical', requireRole(['ADMIN', 'DEVELOPER']), (_req, res) => {
    const db = getDb();
    const counts = {
      vehicles: (db.prepare('SELECT COUNT(*) as c FROM vehicles').get() as { c: number }).c,
      clients: (db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number }).c,
      bookings: (db.prepare('SELECT COUNT(*) as c FROM bookings').get() as { c: number }).c,
      leases: (db.prepare('SELECT COUNT(*) as c FROM leases').get() as { c: number }).c,
      payments: (db.prepare('SELECT COUNT(*) as c FROM payments').get() as { c: number }).c,
      auditLogs: (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c,
    };
    res.json({ counts, rolePermissions: ROLE_PERMISSIONS });
  });

  router.post('/system/reset-demo', requirePermission('reset_demo_data'), (req: RequestWithUser, res) => {
    const db = getDb();
    const actingUser = req.authUser!;
    seedDemonstrationData(db, true);

    // Re-issue session cookie for corresponding user after reset
    const refreshed = db.prepare('SELECT id, role FROM users WHERE username = ?').get(actingUser.username) as
      | { id: number; role: UserRole }
      | undefined;
    let newToken: string | undefined;
    if (refreshed) {
      newToken = signSessionToken(refreshed.id, refreshed.role);
      setAuthCookies(req, res, newToken);
    }

    writeAuditLog(db, {
      user: refreshed ? { ...actingUser, id: refreshed.id } : null,
      usernameSnapshot: actingUser.username,
      roleSnapshot: actingUser.role,
      action: 'DEMO_DATA_RESET',
      entityType: 'SYSTEM',
      entityId: 'DEMO_DATASET',
      contextNote: 'Demonstration dataset safely restored to baseline.',
      ipAddress: req.ip,
    });

    res.json({ ok: true, ...(newToken ? { sessionToken: newToken } : {}) });
  });

  return router;
}
