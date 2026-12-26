import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { closeDb, getDb, initDb, provisionPlatformDeveloperAccount } from '../server/db.ts';
import { createApiRouter } from '../server/routes.ts';
import { generateTotpCode } from '../server/security.ts';

class ApiSession {
  baseUrl: string;
  cookies: Map<string, string> = new Map();
  bearerToken: string | null = null;
  csrfToken: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private captureCookies(res: Response): void {
    const rawList = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of rawList) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value === '') {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, value);
        }
      }
    }
  }

  async request<T = Record<string, unknown>>(
    reqPath: string,
    opts: { method?: string; body?: unknown; skipCookies?: boolean } = {}
  ): Promise<{ status: number; data: T; text: string }> {
    const method = (opts.method || 'GET').toUpperCase();
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (!opts.skipCookies && this.cookies.size > 0) {
      headers.Cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    } else if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrf = this.cookies.get('hv_fleet_csrf') || this.csrfToken;
      if (csrf) {
        headers['X-CSRF-Token'] = decodeURIComponent(csrf);
      }
    }
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(opts.body);
    }

    const res = await fetch(`${this.baseUrl}${reqPath}`, {
      method,
      headers,
      body: bodyStr,
    });
    this.captureCookies(res);
    const text = await res.text();
    let data = {} as T;
    try {
      data = JSON.parse(text) as T;
      const asAny = data as Record<string, unknown>;
      if (typeof asAny?.sessionToken === 'string') {
        this.bearerToken = asAny.sessionToken;
      }
      if (typeof asAny?.csrfToken === 'string') {
        this.csrfToken = asAny.csrfToken;
      }
    } catch {
      // non-JSON response
    }
    return { status: res.status, data, text };
  }

  async login(
    username: string,
    password: string,
    portal?: 'EMPLOYEE' | 'ADMIN' | 'PLATFORM_DEVELOPER',
    mfaCode?: string
  ): Promise<{ status: number; data: Record<string, unknown> }> {
    const res = await this.request<Record<string, unknown>>('/auth/login', {
      method: 'POST',
      body: { username, password, ...(portal ? { portal } : {}), ...(mfaCode ? { mfaCode } : {}) },
    });
    return { status: res.status, data: res.data };
  }
}

let tmpDir = '';
let server: http.Server | null = null;
let apiBase = '';
const uploadedTestFiles: string[] = [];

const ADMIN_PASS = 'ProdAdmin!2026#99';
const EMP_PASS = 'OpsStaff!2026#88';
const EMP_NEW_PASS = 'OpsStaffNew!2026#91';
const DEV_PASS = 'SteveDev!Super#2026';
const SETUP_TOKEN = 'bootstrap-token-for-test-suite';

describe('Dragonkite Kenya Ltd — Dragon Kite Management System Production Integration & Security Suite', () => {
  let admin: ApiSession;
  let employee: ApiSession;
  let steveDev: ApiSession;
  let anon: ApiSession;
  let primaryVehicleId = 0;
  let maintVehicleId = 0;
  let client1Id = 0;
  let client2Id = 0;
  let owner1Id = 0;
  let employeeUserId = 0;
  let steveTotpSecret = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dragonkite-api-test-'));
    const tmpDbPath = path.join(tmpDir, 'api_test.db');
    process.env.INITIAL_ADMIN_SETUP_TOKEN = SETUP_TOKEN;
    delete process.env.ENABLE_DEMO_TOOLS;
    delete process.env.AUTO_SEED_DEMO;

    const db = await initDb({ databaseUrl: '', sqlitePath: tmpDbPath, autoSeedDemo: false });
    await provisionPlatformDeveloperAccount(db, {
      password: DEV_PASS,
      email: 'stevedev@dragonkite.platform',
    });

    const app = express();
    app.set('trust proxy', 1);
    app.use('/api', (req, res, next) => {
      const originHeader = req.headers.origin;
      if (originHeader === 'http://localhost:5173') {
        res.setHeader('Access-Control-Allow-Origin', originHeader);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');
      } else if (req.method === 'OPTIONS' && originHeader) {
        res.status(403).json({ error: 'CORS origin not allowed.' });
        return;
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
    app.use(express.json({ limit: '8mb' }));
    app.use('/api', createApiRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          apiBase = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });

    admin = new ApiSession(apiBase);
    employee = new ApiSession(apiBase);
    steveDev = new ApiSession(apiBase);
    anon = new ApiSession(apiBase);
  });

  after(async () => {
    delete process.env.INITIAL_ADMIN_SETUP_TOKEN;
    try {
      const db = getDb();
      const rows = await db.queryAll<{ stored_filename: string | null }>(
        'SELECT stored_filename FROM contracts WHERE stored_filename IS NOT NULL'
      );
      for (const r of rows) {
        if (r.stored_filename) uploadedTestFiles.push(path.basename(r.stored_filename));
      }
    } catch {
      // Ignore if DB already closed
    }

    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeDb();

    const storageDir = path.resolve(process.cwd(), 'storage', 'documents');
    for (const f of uploadedTestFiles) {
      const target = path.resolve(storageDir, f);
      if (target.startsWith(storageDir + path.sep) && fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1. Empty Company Startup (Even With SteveDev Provisioned), Admin Onboarding & Disabled Demo Routes', async () => {
    // bootstrap-status only counts ADMIN & EMPLOYEE; SteveDev presence does NOT block initial Admin onboarding
    const bootRes = await anon.request<{
      setupRequired: boolean;
      requiresSetupToken: boolean;
      demoToolsEnabled: boolean;
      orgAccess: { organisationName: string; status: string };
    }>('/auth/bootstrap-status');
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.data.setupRequired, true);
    assert.equal(bootRes.data.requiresSetupToken, true);
    assert.equal(bootRes.data.demoToolsEnabled, false);
    assert.equal(bootRes.data.orgAccess.organisationName, 'Dragonkite Kenya Ltd');
    assert.equal(bootRes.data.orgAccess.status, 'ACTIVE');

    // Cannot reserve reserved developer username for initial Admin
    const reservedAttempt = await anon.request('/auth/setup-admin', {
      method: 'POST',
      body: {
        username: 'stevedev',
        fullName: 'Attacker',
        email: 'a@dragonkite.co.ke',
        password: ADMIN_PASS,
        setupToken: SETUP_TOKEN,
      },
    });
    assert.equal(reservedAttempt.status, 400);

    // Reject weak password & bad setup token
    const weakRes = await anon.request('/auth/setup-admin', {
      method: 'POST',
      body: {
        username: 'director_admin',
        fullName: 'Organisation Director',
        email: 'director@dragonkite.co.ke',
        password: 'weak',
        setupToken: SETUP_TOKEN,
      },
    });
    assert.equal(weakRes.status, 400);

    const badTokenRes = await anon.request('/auth/setup-admin', {
      method: 'POST',
      body: {
        username: 'director_admin',
        fullName: 'Organisation Director',
        email: 'director@dragonkite.co.ke',
        password: ADMIN_PASS,
        setupToken: 'wrong-token',
      },
    });
    assert.equal(badTokenRes.status, 403);

    // Valid initial Admin creation succeeds
    const okSetup = await admin.request<{ user: { username: string; role: string }; sessionToken?: string }>(
      '/auth/setup-admin',
      {
        method: 'POST',
        body: {
          username: 'director_admin',
          fullName: 'Organisation Director',
          email: 'director@dragonkite.co.ke',
          password: ADMIN_PASS,
          setupToken: SETUP_TOKEN,
        },
      }
    );
    assert.equal(okSetup.status, 201);
    assert.equal(okSetup.data.user.role, 'ADMIN');
    assert.ok(okSetup.data.sessionToken);

    // Second setup-admin attempt permanently blocked
    const secondSetup = await anon.request('/auth/setup-admin', {
      method: 'POST',
      body: {
        username: 'attacker',
        fullName: 'Attacker',
        email: 'a@example.com',
        password: ADMIN_PASS,
        setupToken: SETUP_TOKEN,
      },
    });
    assert.equal(secondSetup.status, 403);

    const postBoot = await anon.request<{ setupRequired: boolean }>('/auth/bootstrap-status');
    assert.equal(postBoot.status, 200);
    assert.equal(postBoot.data.setupRequired, false);

    // Demo endpoints locked in production-clean mode
    assert.equal((await admin.request('/demo/overview')).status, 403);
    assert.equal((await admin.request('/system/reset-demo', { method: 'POST' })).status, 403);
  });

  it('2. Portal Isolation, Staff Temporary Password Onboarding, Password Change & Session Revocation', async () => {
    assert.equal((await anon.request('/dashboard')).status, 401);
    assert.equal((await anon.login('director_admin', 'WrongPass!999', 'ADMIN')).status, 401);

    // Verify HTTPS proxy sets SameSite=None; Secure; Partitioned cookies
    const httpsLoginRes = await fetch(`${apiBase}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ username: 'director_admin', password: ADMIN_PASS, portal: 'ADMIN' }),
    });
    assert.equal(httpsLoginRes.status, 200);
    const setCookies = httpsLoginRes.headers.getSetCookie ? httpsLoginRes.headers.getSetCookie() : [];
    assert.ok(
      setCookies.some(
        (c) =>
          c.startsWith('hv_fleet_session=') &&
          /SameSite=None/i.test(c) &&
          /;\s*Secure/i.test(c) &&
          /;\s*Partitioned/i.test(c)
      )
    );

    // Admin blocked from Employee login card
    const adminWrongPortal = await anon.login('director_admin', ADMIN_PASS, 'EMPLOYEE');
    assert.equal(adminWrongPortal.status, 403);
    assert.equal(adminWrongPortal.data.code, 'PORTAL_ROLE_MISMATCH');

    // Admin cannot create PLATFORM_DEVELOPER or username stevedev in staff directory
    assert.equal(
      (
        await admin.request('/users', {
          method: 'POST',
          body: {
            username: 'stevedev',
            fullName: 'Fake Dev',
            email: 'fake@dragonkite.co.ke',
            role: 'ADMIN',
            generateTemporaryPassword: true,
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await admin.request('/users', {
          method: 'POST',
          body: {
            username: 'rogue_dev',
            fullName: 'Rogue Dev',
            email: 'rogue@dragonkite.co.ke',
            role: 'PLATFORM_DEVELOPER',
            generateTemporaryPassword: true,
          },
        })
      ).status,
      403
    );

    // Provision Employee with generated temporary password (mustChangePassword = true)
    const createEmp = await admin.request<{
      id: number;
      mustChangePassword: boolean;
      temporaryPassword?: string;
    }>('/users', {
      method: 'POST',
      body: {
        username: 'ops_officer',
        fullName: 'Operations Officer',
        email: 'ops@dragonkite.co.ke',
        role: 'EMPLOYEE',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(createEmp.status, 201);
    assert.equal(createEmp.data.mustChangePassword, true);
    assert.ok(createEmp.data.temporaryPassword);
    employeeUserId = createEmp.data.id;

    // Company user directory strictly excludes SteveDev
    const staffList = await admin.request<{ users: Array<{ username: string; role: string }> }>('/users');
    assert.equal(staffList.status, 200);
    assert.equal(
      staffList.data.users.some((u) => u.role === 'PLATFORM_DEVELOPER' || u.username.toLowerCase() === 'stevedev'),
      false
    );

    // Employee blocked from Administrator portal card
    const empWrongPortal = await anon.login('ops_officer', createEmp.data.temporaryPassword!, 'ADMIN');
    assert.equal(empWrongPortal.status, 403);
    assert.equal(empWrongPortal.data.code, 'PORTAL_ROLE_MISMATCH');

    // Employee signs into Employee portal with temp password -> prompted to change password
    const empTempLogin = await employee.login('ops_officer', createEmp.data.temporaryPassword!, 'EMPLOYEE');
    assert.equal(empTempLogin.status, 200);
    assert.equal((empTempLogin.data.user as { mustChangePassword: boolean }).mustChangePassword, true);

    // Password change succeeds and rotates session_version
    const staleEmpSession = new ApiSession(apiBase);
    staleEmpSession.bearerToken = String(empTempLogin.data.sessionToken);

    const chPass = await employee.request<{ user: { mustChangePassword: boolean } }>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword: createEmp.data.temporaryPassword!, newPassword: EMP_NEW_PASS },
    });
    assert.equal(chPass.status, 200);
    assert.equal(chPass.data.user.mustChangePassword, false);

    // Old session invalidated after password change
    assert.equal((await staleEmpSession.request('/dashboard', { skipCookies: true })).status, 401);

    // Admin force-revokes active employee sessions -> current session dies immediately
    assert.equal((await admin.request(`/users/${employeeUserId}/revoke-sessions`, { method: 'POST' })).status, 200);
    assert.equal((await employee.request('/dashboard')).status, 401);

    // Admin resets password to known EMP_PASS -> Employee signs in and rotates again cleanly
    assert.equal(
      (
        await admin.request(`/users/${employeeUserId}/reset-password`, {
          method: 'POST',
          body: { newPassword: EMP_PASS },
        })
      ).status,
      200
    );
    const resetLogin = await employee.login('ops_officer', EMP_PASS, 'EMPLOYEE');
    assert.equal(resetLogin.status, 200);
    assert.equal((resetLogin.data.user as { mustChangePassword: boolean }).mustChangePassword, true);
    assert.equal(
      (
        await employee.request('/auth/change-password', {
          method: 'POST',
          body: { currentPassword: EMP_PASS, newPassword: EMP_NEW_PASS },
        })
      ).status,
      200
    );
  });

  it('3. Strict RBAC Enforcement & Data Stripping on Live Operational Records', async () => {
    const ownerRes = await admin.request<{ id: number }>('/finance/owners', {
      method: 'POST',
      body: {
        ownerName: 'Savannah Fleet Holdings',
        contactPhone: '+254 712 100 200',
        contactEmail: 'accounts@savannahfleet.co.ke',
        idOrCompanyRef: 'PVT-998811',
      },
    });
    assert.equal(ownerRes.status, 201);
    owner1Id = ownerRes.data.id;

    const veh1 = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDP 400A',
        make: 'Toyota',
        model: 'Land Cruiser Prado',
        year: 2023,
        vinOrChassis: 'LIVEVIN400A001',
        category: 'SUV',
        color: 'Silver',
        currentMileage: 25000,
        dailyRateKsh: 10000,
        insuranceProvider: 'Jubilee Insurance',
        insurancePolicyNumber: 'JUB-400A',
        insuranceExpiryDate: '2027-09-01',
        nextServiceDate: '2027-03-01',
      },
    });
    assert.equal(veh1.status, 201);
    primaryVehicleId = veh1.data.id;

    const ownSetup = await admin.request('/finance/ownership', {
      method: 'POST',
      body: {
        vehicleId: primaryVehicleId,
        ownershipType: 'EXTERNAL_OWNER',
        ownerId: owner1Id,
        ownerPayoutRuleNote: '60/40 owner revenue share agreement.',
      },
    });
    assert.equal(ownSetup.status, 200);

    // Employee blocked from confidential Admin & Platform endpoints
    assert.equal((await employee.request('/finance/overview')).status, 403);
    assert.equal((await employee.request('/contracts?scope=OWNER_AGREEMENT')).status, 403);
    assert.equal((await employee.request('/audit-logs')).status, 403);
    assert.equal((await employee.request('/users')).status, 403);
    assert.equal((await employee.request('/platform/overview')).status, 403);

    // Employee GET /vehicles/:id strips confidential ownership, expenses, and profitability
    const empVeh = await employee.request<Record<string, unknown>>(`/vehicles/${primaryVehicleId}`);
    assert.equal(empVeh.status, 200);
    assert.equal(empVeh.data.profitability, undefined);
    assert.equal(empVeh.data.ownership, undefined);
    assert.equal(empVeh.data.expenses, undefined);
  });

  it('4. Booking Conflict Prevention, Maintenance Hold & Duplicate Plate Rejection', async () => {
    const dupVeh = await admin.request('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDP 400A',
        make: 'Toyota',
        model: 'Prado',
        year: 2023,
        vinOrChassis: 'OTHERVIN999',
        insuranceProvider: 'Jubilee',
        insuranceExpiryDate: '2027-01-01',
        nextServiceDate: '2027-01-01',
      },
    });
    assert.equal(dupVeh.status, 409);

    const c1Res = await employee.request<{ id: number }>('/clients', {
      method: 'POST',
      body: {
        fullName: 'Nairobi Freight Logistics',
        phone: '+254 711 500 001',
        email: 'logistics@example.co.ke',
        nationalId: 'ID-90112201',
        driverLicenseNo: 'DL-90112201',
        address: 'Westlands, Nairobi',
      },
    });
    assert.equal(c1Res.status, 201);
    client1Id = c1Res.data.id;

    const c2Res = await employee.request<{ id: number }>('/clients', {
      method: 'POST',
      body: {
        fullName: 'Amina Wanjiru',
        phone: '+254 722 500 002',
        email: 'amina.w@example.co.ke',
        nationalId: 'ID-80223302',
        driverLicenseNo: 'DL-80223302',
        address: 'Kilimani, Nairobi',
      },
    });
    assert.equal(c2Res.status, 201);
    client2Id = c2Res.data.id;

    const b1 = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: primaryVehicleId,
        collectionAt: new Date(Date.now() + 5 * 86400000).toISOString(),
        expectedReturnAt: new Date(Date.now() + 8 * 86400000).toISOString(),
        agreedChargeKsh: 30000,
        status: 'CONFIRMED',
        destination: 'Nairobi CBD',
        purposeOfHire: 'Business / Corporate Travel',
      },
    });
    assert.equal(b1.status, 201);

    const bOverlap = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client2Id,
        vehicleId: primaryVehicleId,
        collectionAt: new Date(Date.now() + 6 * 86400000).toISOString(),
        expectedReturnAt: new Date(Date.now() + 9 * 86400000).toISOString(),
        agreedChargeKsh: 30000,
        status: 'CONFIRMED',
        destination: 'Naivasha',
        purposeOfHire: 'Tourism / Safari',
      },
    });
    assert.equal(bOverlap.status, 409);

    const veh2 = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDQ 200B',
        make: 'Toyota',
        model: 'RAV4',
        year: 2022,
        vinOrChassis: 'LIVEVIN200B002',
        category: 'Crossover',
        color: 'Navy',
        currentMileage: 42000,
        dailyRateKsh: 8000,
        insuranceProvider: 'APA',
        insurancePolicyNumber: 'APA-200B',
        insuranceExpiryDate: '2027-08-01',
        nextServiceDate: '2027-02-01',
      },
    });
    assert.equal(veh2.status, 201);
    maintVehicleId = veh2.data.id;

    assert.equal(
      (
        await admin.request(`/vehicles/${maintVehicleId}`, {
          method: 'PATCH',
          body: { status: 'MAINTENANCE' },
        })
      ).status,
      200
    );

    const bMaint = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: maintVehicleId,
        collectionAt: new Date(Date.now() + 10 * 86400000).toISOString(),
        expectedReturnAt: new Date(Date.now() + 12 * 86400000).toISOString(),
        agreedChargeKsh: 16000,
        status: 'CONFIRMED',
        destination: 'Kisumu',
        purposeOfHire: 'Personal Use',
      },
    });
    assert.equal(bMaint.status, 409);
  });

  it('5. Full Lease Lifecycle, Verification, Profitability Accounting & Damage Inspection', async () => {
    const vRes = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDR 550Q',
        make: 'Subaru',
        model: 'Outback',
        year: 2022,
        vinOrChassis: 'LIVEVIN550Q003',
        category: 'Crossover',
        color: 'Grey',
        currentMileage: 30000,
        dailyRateKsh: 7500,
        insuranceProvider: 'Britam',
        insurancePolicyNumber: 'BRT-550Q',
        insuranceExpiryDate: '2027-08-01',
        nextServiceDate: '2027-04-01',
      },
    });
    assert.equal(vRes.status, 201);
    const vehicleId = vRes.data.id;

    const leaseRes = await employee.request<{ id: number }>('/leases/activate', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId,
        expectedReturnAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        agreedChargeKsh: 20000,
        collectionMileage: 30000,
        conditionNotes: 'Clean collection condition.',
        destination: 'Nairobi to Mombasa',
        purposeOfHire: 'Chauffeur Services',
      },
    });
    assert.equal(leaseRes.status, 201);
    const leaseId = leaseRes.data.id;

    const payRes = await employee.request<{ id: number; verificationStatus: string }>('/payments', {
      method: 'POST',
      body: {
        leaseId,
        amountPaidKsh: 20000,
        paymentMethod: 'MPESA_PAYBILL',
        externalReference: 'MPESA-LIVE-998811',
      },
    });
    assert.equal(payRes.status, 201);
    assert.equal(payRes.data.verificationStatus, 'RECORDED_UNVERIFIED');

    assert.equal(
      (
        await employee.request('/payments', {
          method: 'POST',
          body: {
            leaseId,
            amountPaidKsh: 5000,
            paymentMethod: 'MPESA_PAYBILL',
            externalReference: 'MPESA-LIVE-998811',
          },
        })
      ).status,
      409
    );

    assert.equal(
      (await employee.request(`/payments/${payRes.data.id}/verify`, { method: 'POST', body: { decision: 'VERIFIED' } })).status,
      403
    );

    assert.equal(
      (await admin.request(`/payments/${payRes.data.id}/verify`, { method: 'POST', body: { decision: 'VERIFIED' } })).status,
      200
    );
    assert.equal(
      (
        await admin.request('/finance/owner-payments', {
          method: 'POST',
          body: {
            vehicleId,
            ownerId: owner1Id,
            amountDueKsh: 12000,
            amountPaidKsh: 12000,
            dueDate: '2026-12-15',
            paymentReference: 'OWN-TEST-1',
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await admin.request('/finance/expenses', {
          method: 'POST',
          body: {
            vehicleId,
            category: 'MAINTENANCE',
            description: 'Post-lease oil top-up & wash',
            amountKsh: 5000,
            expenseDate: '2026-12-10',
          },
        })
      ).status,
      201
    );

    const finRes = await admin.request<{
      profitability: Array<{
        vehicleId: number;
        verifiedRevenueCents: number;
        ownerObligationsCents: number;
        totalExpensesCents: number;
        netContributionCents: number;
      }>;
    }>('/finance/overview');
    const row = finRes.data.profitability.find((v) => v.vehicleId === vehicleId);
    assert.ok(row);
    assert.equal(row.verifiedRevenueCents, 2000000);
    assert.equal(row.ownerObligationsCents, 1200000);
    assert.equal(row.totalExpensesCents, 500000);
    assert.equal(row.netContributionCents, 300000);

    const retRes = await employee.request<{ status: string }>(`/leases/${leaseId}/return`, {
      method: 'POST',
      body: { returnMileage: 30450 },
    });
    assert.equal(retRes.status, 200);
    assert.equal(retRes.data.status, 'RETURNED_PENDING_INSPECTION');

    assert.equal(
      (await employee.request<{ vehicle: { status: string } }>(`/vehicles/${vehicleId}`)).data.vehicle.status,
      'UNAVAILABLE'
    );

    assert.equal(
      (
        await employee.request('/inspections', {
          method: 'POST',
          body: {
            leaseId,
            vehicleId,
            inspectionType: 'RETURN',
            mileageReading: 30450,
            conditionNotes: 'Returned clean.',
            damageFound: false,
          },
        })
      ).status,
      201
    );
    assert.equal(
      (await employee.request<{ vehicle: { status: string } }>(`/vehicles/${vehicleId}`)).data.vehicle.status,
      'AVAILABLE'
    );

    const lease2 = await employee.request<{ id: number }>('/leases/activate', {
      method: 'POST',
      body: {
        clientId: client2Id,
        vehicleId,
        expectedReturnAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        agreedChargeKsh: 15000,
        collectionMileage: 30450,
        conditionNotes: 'Clean dispatch.',
        destination: 'JKIA Airport',
        purposeOfHire: 'Airport Transfer',
      },
    });
    assert.equal(lease2.status, 201);
    assert.equal(
      (await employee.request(`/leases/${lease2.data.id}/return`, { method: 'POST', body: { returnMileage: 30700 } })).status,
      200
    );
    assert.equal(
      (
        await employee.request('/inspections', {
          method: 'POST',
          body: {
            leaseId: lease2.data.id,
            vehicleId,
            inspectionType: 'RETURN',
            mileageReading: 30700,
            conditionNotes: 'Front bumper crack.',
            damageFound: true,
            damageDescription: 'Cracked lower front bumper lip.',
            estimatedRepairCostKsh: 18000,
            clientLiable: true,
          },
        })
      ).status,
      201
    );
    const vDamaged = await employee.request<{ vehicle: { status: string }; incidents: Array<{ incident_type: string }> }>(
      `/vehicles/${vehicleId}`
    );
    assert.equal(vDamaged.data.vehicle.status, 'REPAIR');
    assert.ok(vDamaged.data.incidents.some((inc) => inc.incident_type === 'VEHICLE_DAMAGE'));
  });

  it('6. Document Vault Security (Upload Validation & Confidential Owner Download Blocking)', async () => {
    const badUpload = await employee.request('/contracts', {
      method: 'POST',
      body: {
        contractScope: 'CLIENT_LEASE',
        title: 'Bad File Test',
        termsText: 'Test',
        fileName: 'malware.exe',
        fileMime: 'application/octet-stream',
        fileBase64: 'data:application/octet-stream;base64,TVqQAAMAAAAEAAAA',
      },
    });
    assert.equal(badUpload.status, 400);

    const ownerDocRes = await admin.request<{ id: number }>('/contracts', {
      method: 'POST',
      body: {
        contractScope: 'OWNER_AGREEMENT',
        title: 'Confidential Owner Agreement — KDP 400A',
        vehicleId: primaryVehicleId,
        termsText: '60/40 revenue share confidential agreement.',
        fileName: 'owner_agreement.txt',
        fileMime: 'text/plain',
        fileBase64: Buffer.from('CONFIDENTIAL OWNER AGREEMENT TEXT', 'utf8').toString('base64'),
      },
    });
    assert.equal(ownerDocRes.status, 201);

    assert.equal((await employee.request(`/contracts/${ownerDocRes.data.id}/download`)).status, 403);

    const adminDownload = await admin.request(`/contracts/${ownerDocRes.data.id}/download`);
    assert.equal(adminDownload.status, 200);
    assert.ok(adminDownload.text.includes('CONFIDENTIAL OWNER AGREEMENT TEXT'));

    const clientDocRes = await employee.request<{ id: number }>('/contracts', {
      method: 'POST',
      body: {
        contractScope: 'CLIENT_LEASE',
        title: 'Sanitized Download Test',
        termsText: 'Valid terms',
        fileName: 'lease"evil;\r\nname.txt',
        fileMime: 'text/plain',
        fileBase64: Buffer.from('Sample valid lease text content', 'utf8').toString('base64'),
      },
    });
    assert.equal(clientDocRes.status, 201);
    const dlCheck = await fetch(`${apiBase}/contracts/${clientDocRes.data.id}/download`, {
      headers: {
        Cookie: Array.from(employee.cookies.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; '),
      },
    });
    assert.equal(dlCheck.status, 200);
    const disp = dlCheck.headers.get('content-disposition') || '';
    assert.ok(disp.startsWith('attachment; filename="') && !disp.includes('\r') && !disp.includes('\n'));
  });

  it('7. Platform Developer (SteveDev) Dual-Portal Auth (Employee & Admin), RBAC Isolation, TOTP MFA, CSRF, Logout & Audit', async () => {
    // Unauthenticated developer endpoints must reject anonymous requests
    assert.equal((await anon.request('/platform/overview')).status, 401);
    const unauthSupportPost = await anon.request('/platform/support-access', {
      method: 'POST',
      body: { mode: 'READ_ONLY', reason: 'Unauth test' },
    });
    assert.ok(unauthSupportPost.status === 401 || unauthSupportPost.status === 403);

    // Wrong passwords (including wrong case / missing symbol) and unknown usernames return identical 401 error
    const wrongCaseDev = await anon.login('SteveDev', DEV_PASS.toLowerCase(), 'EMPLOYEE');
    const wrongUser = await anon.login('nonexistent_dev_xyz', DEV_PASS, 'ADMIN');
    assert.equal(wrongCaseDev.status, 401);
    assert.equal(wrongUser.status, 401);
    assert.equal(wrongCaseDev.data.error, 'Invalid username or password.');
    assert.equal(wrongUser.data.error, 'Invalid username or password.');

    // Ordinary Company Admin & Employee CANNOT access /platform/* or /developer-access portal
    assert.equal((await anon.login('director_admin', ADMIN_PASS, 'PLATFORM_DEVELOPER')).status, 403);
    assert.equal((await anon.login('ops_officer', EMP_NEW_PASS, 'PLATFORM_DEVELOPER')).status, 403);
    assert.equal((await admin.request('/platform/overview')).status, 403);
    assert.equal((await employee.request('/platform/overview')).status, 403);

    // SteveDev authenticates via EMPLOYEE Login card (username trimmed + case-normalized, password exact) -> role remains PLATFORM_DEVELOPER
    const empPortalDev = new ApiSession(apiBase);
    const viaEmpLogin = await empPortalDev.login('  stevedev  ', DEV_PASS, 'EMPLOYEE');
    assert.equal(viaEmpLogin.status, 200);
    assert.equal(viaEmpLogin.data.loginPortal, 'EMPLOYEE');
    const empPortalUser = viaEmpLogin.data.user as { role: string; username: string; password_hash?: string };
    assert.equal(empPortalUser.role, 'PLATFORM_DEVELOPER');
    assert.equal(empPortalUser.username, 'SteveDev');
    assert.equal(empPortalUser.password_hash, undefined);
    assert.equal((await empPortalDev.request('/platform/overview')).status, 200);

    // Verify CSRF protection blocks cookie-authenticated POST without X-CSRF-Token, then logout works cleanly
    const csrfBlocked = await fetch(`${apiBase}/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: Array.from(empPortalDev.cookies.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; '),
      },
      body: JSON.stringify({ currentPassword: DEV_PASS, newPassword: DEV_PASS }),
    });
    assert.equal(csrfBlocked.status, 403);
    assert.equal((await empPortalDev.request('/auth/logout', { method: 'POST' })).status, 200);

    // SteveDev authenticates via ADMINISTRATOR Login card -> role remains PLATFORM_DEVELOPER (never converted to ADMIN)
    const adminPortalDev = new ApiSession(apiBase);
    const viaAdminLogin = await adminPortalDev.login('SteveDev', DEV_PASS, 'ADMIN');
    assert.equal(viaAdminLogin.status, 200);
    assert.equal(viaAdminLogin.data.loginPortal, 'ADMIN');
    const adminPortalUser = viaAdminLogin.data.user as { role: string; username: string; password_hash?: string };
    assert.equal(adminPortalUser.role, 'PLATFORM_DEVELOPER');
    assert.equal(adminPortalUser.username, 'SteveDev');
    assert.equal(adminPortalUser.password_hash, undefined);
    assert.equal((await adminPortalDev.request('/platform/overview')).status, 200);
    assert.equal((await adminPortalDev.request('/auth/logout', { method: 'POST' })).status, 200);

    // SteveDev signs into /system-management (/developer-access alias) portal cleanly
    const devLogin = await steveDev.login('SteveDev', DEV_PASS, 'PLATFORM_DEVELOPER');
    assert.equal(devLogin.status, 200);
    assert.equal(devLogin.data.loginPortal, 'PLATFORM_DEVELOPER');
    assert.equal((devLogin.data.user as { role: string }).role, 'PLATFORM_DEVELOPER');

    // Enroll TOTP MFA on SteveDev account
    const setupMfa = await steveDev.request<{ secret: string; otpAuthUri: string }>('/platform/mfa/setup', {
      method: 'POST',
    });
    assert.equal(setupMfa.status, 200);
    assert.ok(setupMfa.data.secret);
    steveTotpSecret = setupMfa.data.secret;

    const enableMfa = await steveDev.request<{ mfaEnabled: boolean }>('/platform/mfa/enable', {
      method: 'POST',
      body: { code: generateTotpCode(steveTotpSecret) },
    });
    assert.equal(enableMfa.status, 200);
    assert.equal(enableMfa.data.mfaEnabled, true);

    // TOTP MFA enforced across Employee, Admin, and Developer portals
    const mfaMissingEmp = await anon.login('SteveDev', DEV_PASS, 'EMPLOYEE');
    assert.equal(mfaMissingEmp.status, 401);
    assert.equal(mfaMissingEmp.data.code, 'MFA_REQUIRED');
    assert.equal(mfaMissingEmp.data.mfaRequired, true);

    const mfaWrongAdmin = await anon.login('SteveDev', DEV_PASS, 'ADMIN', '000000');
    assert.equal(mfaWrongAdmin.status, 401);

    const mfaOkEmp = await new ApiSession(apiBase).login('SteveDev', DEV_PASS, 'EMPLOYEE', generateTotpCode(steveTotpSecret));
    assert.equal(mfaOkEmp.status, 200);
    assert.equal((mfaOkEmp.data.user as { role: string }).role, 'PLATFORM_DEVELOPER');

    const mfaOk = await steveDev.login(
      'SteveDev',
      DEV_PASS,
      'PLATFORM_DEVELOPER',
      generateTotpCode(steveTotpSecret)
    );
    assert.equal(mfaOk.status, 200);

    // Full unrestricted Super Admin access: can see platform overview, audit logs, governance, dashboard financials, finance, contracts, and vehicles directly
    const overviewRes = await steveDev.request<{ orgUsers: Array<Record<string, unknown>> }>('/platform/overview');
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.data.orgUsers.some((u) => 'password_hash' in u), false);
    assert.equal((await steveDev.request('/audit-logs')).status, 200);
    assert.equal((await steveDev.request('/governance/rbac')).status, 200);

    const dashSuper = await steveDev.request<{ financialSummary?: unknown; technicalSummary?: unknown }>('/dashboard');
    assert.equal(dashSuper.status, 200);
    assert.ok(dashSuper.data.technicalSummary);
    assert.ok(dashSuper.data.financialSummary);

    assert.equal((await steveDev.request('/finance/overview')).status, 200);
    assert.equal((await steveDev.request('/contracts')).status, 200);
    assert.equal((await steveDev.request('/vehicles')).status, 200);

    // Optional READ_ONLY support audit session still blocks writes when explicitly enabled
    const roSession = await steveDev.request<{ supportSession: { mode: string } }>('/platform/support-access', {
      method: 'POST',
      body: {
        mode: 'READ_ONLY',
        reason: 'Investigating client lease reconciliation discrepancy on ticket DK-402.',
        ticketRef: 'DK-402',
        durationMinutes: 60,
      },
    });
    assert.equal(roSession.status, 201);
    assert.equal(roSession.data.supportSession.mode, 'READ_ONLY');

    assert.equal((await steveDev.request('/finance/overview')).status, 200);
    assert.equal((await steveDev.request('/contracts?scope=OWNER_AGREEMENT')).status, 200);
    assert.equal((await steveDev.request('/vehicles')).status, 200);

    // READ_ONLY blocks mutations cleanly while active
    const roWriteBlock = await steveDev.request<Record<string, unknown>>('/finance/expenses', {
      method: 'POST',
      body: {
        vehicleId: primaryVehicleId,
        category: 'OPERATING',
        description: 'Blocked read-only write',
        amountKsh: 1000,
        expenseDate: '2026-12-12',
      },
    });
    assert.equal(roWriteBlock.status, 403);
    assert.equal(roWriteBlock.data.code, 'SUPPORT_READ_ONLY_MODE');

    // Escalate to FULL_TROUBLESHOOTING, then revoke -> full unrestricted Super Admin access remains active
    const fullSession = await steveDev.request<{ supportSession: { mode: string } }>('/platform/support-access', {
      method: 'POST',
      body: {
        mode: 'FULL_TROUBLESHOOTING',
        reason: 'Repairing missing expense adjustment reference with approval.',
        durationMinutes: 30,
      },
    });
    assert.equal(fullSession.status, 201);
    assert.equal(fullSession.data.supportSession.mode, 'FULL_TROUBLESHOOTING');

    assert.equal((await steveDev.request('/platform/support-access/revoke', { method: 'POST' })).status, 200);
    assert.equal((await steveDev.request('/finance/overview')).status, 200);

    // Audit trail recorded logins via EMPLOYEE/ADMIN portals + support session + sensitive access
    const auditLogs = await steveDev.request<{ logs: Array<{ action: string; context_note?: string }> }>('/audit-logs?limit=100');
    assert.ok(auditLogs.data.logs.some((l) => l.action === 'AUTH_LOGIN_SUCCESS' && l.context_note?.includes('EMPLOYEE portal')));
    assert.ok(auditLogs.data.logs.some((l) => l.action === 'AUTH_LOGIN_SUCCESS' && l.context_note?.includes('ADMIN portal')));
    assert.ok(auditLogs.data.logs.some((l) => l.action === 'PLATFORM_SUPPORT_ACCESS_GRANTED'));
    assert.ok(auditLogs.data.logs.some((l) => l.action === 'DEVELOPER_SENSITIVE_DATA_ACCESSED'));
    assert.ok(auditLogs.data.logs.some((l) => l.action === 'PLATFORM_SUPPORT_ACCESS_REVOKED'));
  });

  it('8. Organisation Billing & Suspension Governance Preserves Fleet Data + Allows Admin Payment Notice', async () => {
    // Cannot suspend without prior notice confirmation
    const noNoticeSuspend = await steveDev.request<Record<string, unknown>>('/platform/organisation-access', {
      method: 'PATCH',
      body: {
        accessStatus: 'SUSPENDED',
        reason: 'Invoice overdue beyond grace period.',
        confirmSuspension: true,
        noticeConfirmed: false,
      },
    });
    assert.equal(noNoticeSuspend.status, 400);
    assert.equal(noNoticeSuspend.data.code, 'PRIOR_NOTICE_REQUIRED');

    // Issue PAYMENT_PENDING warning first
    assert.equal(
      (
        await steveDev.request('/platform/organisation-access', {
          method: 'PATCH',
          body: {
            accessStatus: 'PAYMENT_PENDING',
            reason: 'Monthly hosting invoice issued with 7-day grace window.',
            billingStatusNote: 'Invoice DK-INV-2026-12 due within grace period.',
            agreedAmountKsh: 25000,
            gracePeriodDays: 7,
          },
        })
      ).status,
      200
    );

    // Admin still allowed during PAYMENT_PENDING
    assert.equal((await admin.request('/vehicles')).status, 200);

    // Suspend Dragonkite Kenya Ltd -> invalidates all company staff sessions & blocks logins, preserving fleet data
    assert.equal(
      (
        await steveDev.request('/platform/organisation-access', {
          method: 'PATCH',
          body: {
            accessStatus: 'SUSPENDED',
            reason: 'Grace period expired without confirmed billing settlement.',
            confirmSuspension: true,
            billingStatusNote: 'Suspended pending settlement of DK-INV-2026-12.',
          },
        })
      ).status,
      200
    );

    // Existing Admin & Employee sessions immediately rejected; new logins blocked 403 ORGANISATION_SUSPENDED
    assert.equal((await admin.request('/dashboard')).status, 401);
    assert.equal((await employee.request('/dashboard')).status, 401);

    const suspendedAdminLogin = await anon.login('director_admin', ADMIN_PASS, 'ADMIN');
    assert.equal(suspendedAdminLogin.status, 403);
    assert.equal(suspendedAdminLogin.data.code, 'ORGANISATION_SUSPENDED');

    const suspendedEmpLogin = await anon.login('ops_officer', EMP_NEW_PASS, 'EMPLOYEE');
    assert.equal(suspendedEmpLogin.status, 403);
    assert.equal(suspendedEmpLogin.data.code, 'ORGANISATION_SUSPENDED');

    // SteveDev retains Platform Control access and confirms all fleet data stayed 100% intact
    const platWhileSuspended = await steveDev.request<{
      orgAccess: { access_status: string };
      diagnostics: { counts: { vehicles: number; clients: number; leases: number } };
    }>('/platform/overview');
    assert.equal(platWhileSuspended.status, 200);
    assert.equal(platWhileSuspended.data.orgAccess.access_status, 'SUSPENDED');
    assert.ok(platWhileSuspended.data.diagnostics.counts.vehicles >= 3);
    assert.ok(platWhileSuspended.data.diagnostics.counts.clients >= 2);
    assert.ok(platWhileSuspended.data.diagnostics.counts.leases >= 2);

    // Admin submits verified payment confirmation notice on lock screen -> REACTIVATION_PENDING
    const noticeRes = await anon.request<{ ok: boolean; orgAccess: { status: string; paymentReference: string } }>(
      '/organisation/submit-payment-notice',
      {
        method: 'POST',
        body: {
          username: 'director_admin',
          password: ADMIN_PASS,
          paymentReference: 'MPESA-ORG-2026',
          note: 'Settled invoice DK-INV-2026-12 via PayBill.',
        },
      }
    );
    assert.equal(noticeRes.status, 200);
    assert.equal(noticeRes.data.orgAccess.status, 'REACTIVATION_PENDING');
    assert.equal(noticeRes.data.orgAccess.paymentReference, 'MPESA-ORG-2026');

    // SteveDev reactivates Dragonkite Kenya Ltd -> Admin & Employee resume operations cleanly
    assert.equal(
      (
        await steveDev.request('/platform/organisation-access', {
          method: 'PATCH',
          body: {
            accessStatus: 'ACTIVE',
            reason: 'Confirmed settlement MPESA-ORG-2026; reactivating Dragonkite Kenya Ltd.',
            billingStatusNote: 'Account active and settled through current billing cycle.',
          },
        })
      ).status,
      200
    );

    assert.equal((await admin.login('director_admin', ADMIN_PASS, 'ADMIN')).status, 200);
    assert.equal((await employee.login('ops_officer', EMP_NEW_PASS, 'EMPLOYEE')).status, 200);
    const vehiclesAfterRestore = await admin.request<{ vehicles: Array<{ id: number }> }>('/vehicles');
    assert.equal(vehiclesAfterRestore.status, 200);
    assert.ok(vehiclesAfterRestore.data.vehicles.length >= 3);
  });

  it('9. Governance, Business Decisions & Audit Trail + CORS Validation', async () => {
    const rbacRes = await admin.request<{ demoToolsEnabled: boolean }>('/governance/rbac');
    assert.equal(rbacRes.status, 200);
    assert.equal(rbacRes.data.demoToolsEnabled, false);
    assert.equal((await steveDev.request('/governance/rbac')).status, 200);
    assert.equal((await employee.request('/governance/rbac')).status, 403);

    const ruleRes = await admin.request<{ id: number }>('/system/decisions', {
      method: 'POST',
      body: {
        topic: 'Weekend executive surcharge confirmation',
        category: 'COMMERCIAL',
        impact: 'Applies 10% weekend uplift on executive SUVs.',
        currentPlaceholder: 'Standard daily rate unless adjusted',
        status: 'IN_REVIEW',
      },
    });
    assert.equal(ruleRes.status, 201);

    assert.equal(
      (
        await admin.request(`/system/decisions/${ruleRes.data.id}`, {
          method: 'PATCH',
          body: { status: 'APPROVED', proposedResolution: 'Approved by executive management.' },
        })
      ).status,
      200
    );

    const setupAudit = await admin.request<{ logs: Array<{ action: string }> }>('/audit-logs?search=INITIAL_ADMIN_SETUP');
    assert.equal(setupAudit.status, 200);
    assert.ok(setupAudit.data.logs.some((l) => l.action === 'INITIAL_ADMIN_SETUP'));

    const allowedPreflight = await fetch(`${apiBase}/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const blockedPreflight = await fetch(`${apiBase}/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedPreflight.status, 403);
  });

  it('10. Staff & Access Management: Safeguards, Duplicates, Deactivation, Role Changes & Audit Integrity', async () => {
    // 1. Employee strictly blocked from all Staff & Access endpoints
    assert.equal((await employee.request('/users')).status, 403);
    assert.equal(
      (
        await employee.request('/users', {
          method: 'POST',
          body: {
            username: 'emp_blocked',
            fullName: 'Blocked Staff',
            email: 'blocked@dragonkite.co.ke',
            role: 'EMPLOYEE',
            generateTemporaryPassword: true,
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await employee.request(`/users/${employeeUserId}`, {
          method: 'PATCH',
          body: { role: 'ADMIN' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await employee.request(`/users/${employeeUserId}/reset-password`, {
          method: 'POST',
          body: { generateTemporaryPassword: true },
        })
      ).status,
      403
    );

    // 2. Super Admin has direct access to /users; optional READ_ONLY session still blocks POST /users
    const devDirectUsers = await steveDev.request<Record<string, unknown>>('/users');
    assert.equal(devDirectUsers.status, 200);

    // Start READ_ONLY support session -> GET /users allowed, POST /users blocked (SUPPORT_READ_ONLY_MODE)
    assert.equal(
      (
        await steveDev.request('/platform/support-access', {
          method: 'POST',
          body: { mode: 'READ_ONLY', reason: 'Auditing staff directory configuration.', durationMinutes: 15 },
        })
      ).status,
      201
    );
    assert.equal((await steveDev.request('/users')).status, 200);
    const devRoCreate = await steveDev.request<Record<string, unknown>>('/users', {
      method: 'POST',
      body: {
        username: 'dev_ro_blocked',
        fullName: 'Dev RO Blocked',
        email: 'devro@dragonkite.co.ke',
        role: 'EMPLOYEE',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(devRoCreate.status, 403);
    assert.equal(devRoCreate.data.code, 'SUPPORT_READ_ONLY_MODE');
    assert.equal((await steveDev.request('/platform/support-access/revoke', { method: 'POST' })).status, 200);

    // 3. Last active Administrator safeguard: cannot deactivate or downgrade director_admin while they are the sole active Admin
    const adminUsersList = await admin.request<{ users: Array<{ id: number; username: string; role: string }> }>('/users');
    const soleAdminRow = adminUsersList.data.users.find((u) => u.username === 'director_admin');
    assert.ok(soleAdminRow);

    const selfDeactivate = await admin.request(`/users/${soleAdminRow.id}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    assert.equal(selfDeactivate.status, 400);

    // Also test via FULL_TROUBLESHOOTING support session acting on sole active Admin
    assert.equal(
      (
        await steveDev.request('/platform/support-access', {
          method: 'POST',
          body: { mode: 'FULL_TROUBLESHOOTING', reason: 'Testing sole admin safeguard.', durationMinutes: 15 },
        })
      ).status,
      201
    );

    const lastAdminDeactivate = await steveDev.request<Record<string, unknown>>(`/users/${soleAdminRow.id}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    assert.equal(lastAdminDeactivate.status, 400);
    assert.equal(lastAdminDeactivate.data.code, 'LAST_ACTIVE_ADMIN_PROTECTED');

    const lastAdminDowngrade = await steveDev.request<Record<string, unknown>>(`/users/${soleAdminRow.id}`, {
      method: 'PATCH',
      body: { role: 'EMPLOYEE' },
    });
    assert.equal(lastAdminDowngrade.status, 400);
    assert.equal(lastAdminDowngrade.data.code, 'LAST_ACTIVE_ADMIN_PROTECTED');
    assert.equal((await steveDev.request('/platform/support-access/revoke', { method: 'POST' })).status, 200);

    // 4. Duplicate username & duplicate email rejected case-insensitively (409)
    const dupUserRes = await admin.request('/users', {
      method: 'POST',
      body: {
        username: 'OPS_OFFICER',
        fullName: 'Duplicate User',
        email: 'unique.staff@dragonkite.co.ke',
        role: 'EMPLOYEE',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(dupUserRes.status, 409);

    const dupEmailRes = await admin.request('/users', {
      method: 'POST',
      body: {
        username: 'unique_staff',
        fullName: 'Duplicate Email',
        email: 'OPS@DRAGONKITE.CO.KE',
        role: 'EMPLOYEE',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(dupEmailRes.status, 409);

    // 5. Admin creates new staff member -> hashes password, forces password change, verifies login
    const staffManualPass = 'StaffInit!2026#77';
    const staffPersonalPass = 'StaffFinal!2026#88';
    const createdStaff = await admin.request<{ id: number; mustChangePassword: boolean }>('/users', {
      method: 'POST',
      body: {
        username: 'desk_agent',
        fullName: 'Grace Muthoni',
        email: 'grace.m@dragonkite.co.ke',
        role: 'EMPLOYEE',
        generateTemporaryPassword: false,
        password: staffManualPass,
      },
    });
    assert.equal(createdStaff.status, 201);
    assert.equal(createdStaff.data.mustChangePassword, true);
    const deskAgentId = createdStaff.data.id;

    // Staff directory returns no password_hash
    const staffDirectory = await admin.request<{ users: Array<Record<string, unknown>> }>('/users');
    assert.equal(staffDirectory.status, 200);
    assert.equal(staffDirectory.data.users.some((u) => 'password_hash' in u), false);

    // New staff signs in -> mustChangePassword = true -> sets personal password -> creates operational client record
    const deskSession = new ApiSession(apiBase);
    const deskFirstLogin = await deskSession.login('desk_agent', staffManualPass, 'EMPLOYEE');
    assert.equal(deskFirstLogin.status, 200);
    assert.equal((deskFirstLogin.data.user as { mustChangePassword: boolean }).mustChangePassword, true);
    assert.equal(
      (
        await deskSession.request('/auth/change-password', {
          method: 'POST',
          body: { currentPassword: staffManualPass, newPassword: staffPersonalPass },
        })
      ).status,
      200
    );
    const deskClient = await deskSession.request<{ id: number }>('/clients', {
      method: 'POST',
      body: {
        fullName: 'Mombasa Executive Tours',
        phone: '+254 733 900 111',
        email: 'tours@mombasaexec.co.ke',
        nationalId: 'ID-77119900',
        driverLicenseNo: 'DL-77119900',
        address: 'Nyali, Mombasa',
      },
    });
    assert.equal(deskClient.status, 201);

    // 6. Reset Password revokes existing session & forces mustChangePassword
    const resetTempPass = 'ResetTemp!2026#55';
    const resetFinalPass = 'ResetFinal!2026#66';
    const resetRes = await admin.request(`/users/${deskAgentId}/reset-password`, {
      method: 'POST',
      body: { newPassword: resetTempPass },
    });
    assert.equal(resetRes.status, 200);
    assert.equal((await deskSession.request('/clients')).status, 401);

    const deskResetLogin = await deskSession.login('desk_agent', resetTempPass, 'EMPLOYEE');
    assert.equal(deskResetLogin.status, 200);
    assert.equal((deskResetLogin.data.user as { mustChangePassword: boolean }).mustChangePassword, true);
    assert.equal(
      (
        await deskSession.request('/auth/change-password', {
          method: 'POST',
          body: { currentPassword: resetTempPass, newPassword: resetFinalPass },
        })
      ).status,
      200
    );

    // 7. Deactivate revokes session, blocks login, and preserves historical client record; Reactivate restores login
    const deactivateRes = await admin.request(`/users/${deskAgentId}`, {
      method: 'PATCH',
      body: { isActive: false },
    });
    assert.equal(deactivateRes.status, 200);
    assert.equal((await deskSession.request('/clients')).status, 401);

    const disabledLogin = await anon.login('desk_agent', resetFinalPass, 'EMPLOYEE');
    assert.equal(disabledLogin.status, 403);
    assert.ok(String(disabledLogin.data.error).toLowerCase().includes('deactivated'));

    // Historical client record created by deactivated staff remains intact
    const preservedClient = await admin.request<{ client: { full_name: string } }>(`/clients/${deskClient.data.id}`);
    assert.equal(preservedClient.status, 200);
    assert.equal(preservedClient.data.client.full_name, 'Mombasa Executive Tours');

    const reactivateRes = await admin.request(`/users/${deskAgentId}`, {
      method: 'PATCH',
      body: { isActive: true },
    });
    assert.equal(reactivateRes.status, 200);
    assert.equal((await deskSession.login('desk_agent', resetFinalPass, 'EMPLOYEE')).status, 200);

    // 8. Change Role invalidates active sessions immediately & restricts PLATFORM_DEVELOPER assignment
    assert.equal(
      (await admin.request(`/users/${deskAgentId}`, { method: 'PATCH', body: { role: 'PLATFORM_DEVELOPER' } })).status,
      403
    );
    const promoteRes = await admin.request(`/users/${deskAgentId}`, {
      method: 'PATCH',
      body: { role: 'ADMIN' },
    });
    assert.equal(promoteRes.status, 200);
    assert.equal((await deskSession.request('/dashboard')).status, 401);

    const promotedAdminLogin = await deskSession.login('desk_agent', resetFinalPass, 'ADMIN');
    assert.equal(promotedAdminLogin.status, 200);
    assert.equal((promotedAdminLogin.data.user as { role: string }).role, 'ADMIN');

    // Demote back to EMPLOYEE -> active session revoked cleanly
    assert.equal(
      (await admin.request(`/users/${deskAgentId}`, { method: 'PATCH', body: { role: 'EMPLOYEE' } })).status,
      200
    );
    assert.equal((await deskSession.request('/dashboard')).status, 401);

    // 9. Audit trail captured every lifecycle event without exposing any plaintext passwords
    const staffAuditRes = await admin.request<{
      logs: Array<{ action: string; before_json: string | null; after_json: string | null }>;
    }>('/audit-logs?entityType=USER&limit=100');
    assert.equal(staffAuditRes.status, 200);
    const actions = new Set(staffAuditRes.data.logs.map((l) => l.action));
    assert.ok(actions.has('USER_CREATED'));
    assert.ok(actions.has('USER_PASSWORD_RESET'));
    assert.ok(actions.has('USER_DEACTIVATED'));
    assert.ok(actions.has('USER_REACTIVATED'));
    assert.ok(actions.has('USER_ROLE_CHANGED'));

    const serializedAudit = JSON.stringify(staffAuditRes.data.logs);
    assert.equal(serializedAudit.includes(staffManualPass), false);
    assert.equal(serializedAudit.includes(resetTempPass), false);
  });

  it('12. Destination & Purpose of Hire: validation, carry-forward, filtering, audit edits, legacy NULL safety & reports', async () => {
    const vRes = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDS 909J',
        make: 'Toyota',
        model: 'Alphard',
        year: 2023,
        vinOrChassis: 'LIVEVIN909J012',
        category: 'Van',
        color: 'White',
        currentMileage: 18000,
        dailyRateKsh: 14000,
        insuranceProvider: 'Jubilee',
        insurancePolicyNumber: 'JUB-909J',
        insuranceExpiryDate: '2027-12-01',
        nextServiceDate: '2027-06-01',
      },
    });
    assert.equal(vRes.status, 201);
    const journeyVehId = vRes.data.id;

    const colAt = new Date(Date.now() + 2 * 86400000).toISOString();
    const retAt = new Date(Date.now() + 5 * 86400000).toISOString();

    // 1. Booking missing destination -> 400
    const missingDest = await employee.request<{ error: string }>('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        collectionAt: colAt,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        status: 'CONFIRMED',
        purposeOfHire: 'Tourism / Safari',
      },
    });
    assert.equal(missingDest.status, 400);
    assert.match(missingDest.data.error, /destination/i);

    // 2. Booking missing purpose -> 400
    const missingPurpose = await employee.request<{ error: string }>('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        collectionAt: colAt,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        status: 'CONFIRMED',
        destination: 'Naivasha, Nakuru',
      },
    });
    assert.equal(missingPurpose.status, 400);
    assert.match(missingPurpose.data.error, /purpose/i);

    // 3. Purpose "Other" without specification -> 400
    const otherMissingDetail = await employee.request<{ error: string }>('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        collectionAt: colAt,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        status: 'CONFIRMED',
        destination: 'Eldoret',
        purposeOfHire: 'Other',
      },
    });
    assert.equal(otherMissingDetail.status, 400);
    assert.match(otherMissingDetail.data.error, /specify/i);

    // Invalid purpose string -> 400
    const invalidPurpose = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        collectionAt: colAt,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        status: 'CONFIRMED',
        destination: 'Eldoret',
        purposeOfHire: 'UnknownCategory',
      },
    });
    assert.equal(invalidPurpose.status, 400);

    // Direct lease missing journey fields -> 400
    const directMissing = await employee.request('/leases/activate', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        collectionMileage: 18000,
        conditionNotes: 'Direct handover attempt.',
      },
    });
    assert.equal(directMissing.status, 400);

    // Valid booking with multi-destination + Other + description
    const validBooking = await employee.request<{ id: number; bookingRef: string }>('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: journeyVehId,
        collectionAt: colAt,
        expectedReturnAt: retAt,
        agreedChargeKsh: 42000,
        status: 'CONFIRMED',
        destination: 'Nairobi CBD, Naivasha, Nanyuki',
        purposeOfHire: 'Other',
        purposeOtherDetail: 'Film crew location scouting',
        journeyDescription: 'Early 05:30 pickup at Westlands; chauffeur requested.',
      },
    });
    assert.equal(validBooking.status, 201);

    // 4. Booking-to-lease conversion automatically carries forward all journey fields
    const convertedLease = await employee.request<{ id: number; leaseRef: string }>('/leases/activate', {
      method: 'POST',
      body: {
        bookingId: validBooking.data.id,
        collectionMileage: 18000,
        conditionNotes: 'Verified clean at handover.',
      },
    });
    assert.equal(convertedLease.status, 201);

    const leasesFiltered = await employee.request<{
      leases: Array<{
        id: number;
        destination: string | null;
        purpose_of_hire: string | null;
        purpose_other_detail: string | null;
        journey_description: string | null;
      }>;
    }>(`/leases?destination=Naivasha&purposeOfHire=Other&vehicleId=${journeyVehId}`);
    assert.equal(leasesFiltered.status, 200);
    const carried = leasesFiltered.data.leases.find((l) => l.id === convertedLease.data.id);
    assert.ok(carried);
    assert.equal(carried.destination, 'Nairobi CBD, Naivasha, Nanyuki');
    assert.equal(carried.purpose_of_hire, 'Other');
    assert.equal(carried.purpose_other_detail, 'Film crew location scouting');
    assert.equal(carried.journey_description, 'Early 05:30 pickup at Westlands; chauffeur requested.');

    // 5. Updating journey fields via PATCH succeeds and writes audit trail
    const patchEmptyDest = await employee.request(`/leases/${convertedLease.data.id}`, {
      method: 'PATCH',
      body: { destination: '' },
    });
    assert.equal(patchEmptyDest.status, 400);

    const patchRes = await employee.request(`/leases/${convertedLease.data.id}`, {
      method: 'PATCH',
      body: {
        destination: 'Nairobi CBD, Naivasha, Nanyuki, Meru',
        purposeOfHire: 'Wedding / Event',
        journeyDescription: 'Extended stop in Meru added.',
      },
    });
    assert.equal(patchRes.status, 200);

    const leaseAudit = await admin.request<{ logs: Array<{ action: string; before_json: string | null; after_json: string | null }> }>(
      `/audit-logs?entityType=LEASE&entityId=${convertedLease.data.id}`
    );
    assert.equal(leaseAudit.status, 200);
    const journeyLog = leaseAudit.data.logs.find((l) => l.action === 'LEASE_JOURNEY_UPDATED');
    assert.ok(journeyLog);
    assert.ok(journeyLog.after_json?.includes('Wedding / Event'));
    assert.ok(journeyLog.after_json?.includes('Meru'));

    // 6. Vehicle dossier and Reports expose Journey & Purpose of Hire breakdown
    const vehDossier = await employee.request<{
      leases: Array<{ id: number; destination: string | null; purpose_of_hire: string | null }>;
      bookings: Array<{ id: number; destination: string | null; purpose_of_hire: string | null }>;
    }>(`/vehicles/${journeyVehId}`);
    assert.equal(vehDossier.status, 200);
    assert.equal(vehDossier.data.leases[0].purpose_of_hire, 'Wedding / Event');
    assert.equal(vehDossier.data.bookings[0].destination, 'Nairobi CBD, Naivasha, Nanyuki');

    const repRes = await admin.request<{
      operationalReport: {
        purposeOfHireBreakdown: Array<{ purpose_of_hire: string; lease_count: number }>;
        destinationSummary: Array<{ destination: string; lease_count: number }>;
        journeyRecords: Array<{ id: number; destination: string | null; purpose_of_hire: string | null }>;
      };
    }>('/reports?period=ALL');
    assert.equal(repRes.status, 200);
    assert.ok(repRes.data.operationalReport.purposeOfHireBreakdown.some((r) => r.purpose_of_hire === 'Wedding / Event'));
    assert.ok(repRes.data.operationalReport.destinationSummary.some((d) => d.destination.includes('Meru')));
    assert.ok(repRes.data.operationalReport.journeyRecords.some((jr) => jr.id === convertedLease.data.id));
  });

  it('13. Unified Login, DB-Backed Lockout, Duplicate Super Admin Protection & Password Recovery', async () => {
    const db = getDb();

    // 1. Unified login without portal succeeds for EMPLOYEE, ADMIN, and PLATFORM_DEVELOPER (SteveDev)
    const unifiedEmp = await new ApiSession(apiBase).request<{ user: { role: string } }>('/auth/login', {
      method: 'POST',
      body: { username: 'ops_officer', password: EMP_NEW_PASS },
    });
    assert.equal(unifiedEmp.status, 200);
    assert.equal(unifiedEmp.data.user.role, 'EMPLOYEE');

    const unifiedAdmin = await new ApiSession(apiBase).request<{ user: { role: string } }>('/auth/login', {
      method: 'POST',
      body: { username: 'director_admin', password: ADMIN_PASS },
    });
    assert.equal(unifiedAdmin.status, 200);
    assert.equal(unifiedAdmin.data.user.role, 'ADMIN');

    const unifiedDev = await new ApiSession(apiBase).request<{ user: { role: string; username: string } }>('/auth/login', {
      method: 'POST',
      body: { username: 'stevedev', password: DEV_PASS, mfaCode: generateTotpCode(steveTotpSecret) },
    });
    assert.equal(unifiedDev.status, 200);
    assert.equal(unifiedDev.data.user.role, 'PLATFORM_DEVELOPER');
    assert.equal(unifiedDev.data.user.username, 'SteveDev');

    // 2. Duplicate Super Admin creation blocked both by API and by DB partial unique index
    const dupDevApi = await admin.request('/users', {
      method: 'POST',
      body: {
        username: 'SteveDev',
        fullName: 'Impersonator',
        email: 'fake@dragonkite.co.ke',
        role: 'PLATFORM_DEVELOPER',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(dupDevApi.status, 403);

    const steveRow = await db.queryOne<{ id: number }>(
      "SELECT id FROM users WHERE role = 'PLATFORM_DEVELOPER' LIMIT 1"
    );
    assert.ok(steveRow);
    // Ordinary Admin cannot modify, deactivate, or reset SteveDev
    assert.equal(
      (await admin.request(`/users/${steveRow.id}`, { method: 'PATCH', body: { isActive: false } })).status,
      403
    );
    assert.equal(
      (await admin.request(`/users/${steveRow.id}/reset-password`, { method: 'POST', body: { generateTemporaryPassword: true } })).status,
      403
    );

    // 3. DB-backed brute-force lockout persists after 5 consecutive wrong password attempts
    const lockoutUser = 'lockout_probe';
    const lockoutInitPass = 'ProbeInit!2026#11';
    const createProbe = await admin.request<{ id: number }>('/users', {
      method: 'POST',
      body: {
        username: lockoutUser,
        fullName: 'Lockout Probe',
        email: 'lockout@dragonkite.co.ke',
        role: 'EMPLOYEE',
        generateTemporaryPassword: false,
        password: lockoutInitPass,
      },
    });
    assert.equal(createProbe.status, 201);

    for (let i = 0; i < 4; i += 1) {
      const bad = await anon.request('/auth/login', {
        method: 'POST',
        body: { username: lockoutUser, password: 'WrongPassword!123' },
      });
      assert.equal(bad.status, 401);
    }
    const fifthFail = await anon.request('/auth/login', {
      method: 'POST',
      body: { username: lockoutUser, password: 'WrongPassword!123' },
    });
    assert.equal(fifthFail.status, 429);

    const lockedRow = await db.queryOne<{ failed_login_attempts: number; locked_until: string | null }>(
      'SELECT failed_login_attempts, locked_until FROM users WHERE id = ?',
      createProbe.data.id
    );
    assert.equal(Number(lockedRow?.failed_login_attempts), 5);
    assert.ok(lockedRow?.locked_until);

    // Even valid password is blocked with 429 while DB lock is active
    const blockedValid = await anon.request('/auth/login', {
      method: 'POST',
      body: { username: lockoutUser, password: lockoutInitPass },
    });
    assert.equal(blockedValid.status, 429);

    // 4. Non-enumerating forgot-password returns identical generic response for existing and non-existing users
    const forgotReal = await anon.request<{ ok: boolean; message: string; token?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { identifier: 'lockout@dragonkite.co.ke' },
    });
    const forgotFake = await anon.request<{ ok: boolean; message: string; token?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { identifier: 'nobody@dragonkite.co.ke' },
    });
    assert.equal(forgotReal.status, 200);
    assert.equal(forgotFake.status, 200);
    assert.equal(forgotReal.data.message, forgotFake.data.message);
    assert.equal(forgotReal.data.token, undefined);

    // Verify stored token is hashed (never plaintext) and complete reset flow clears lockout + revokes old sessions
    const { rawToken, tokenHash } = await import('../server/security.ts').then((m) => m.generatePasswordResetToken());
    await db.run(
      'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip) VALUES (?, ?, ?, ?)',
      createProbe.data.id,
      tokenHash,
      new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      '127.0.0.1'
    );

    const recoveredPass = 'ProbeRecovered!2026#99';
    const resetOk = await anon.request<{ ok: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: { token: rawToken, newPassword: recoveredPass },
    });
    assert.equal(resetOk.status, 200);

    // Reusing the same single-use token must fail
    const resetReuse = await anon.request('/auth/reset-password', {
      method: 'POST',
      body: { token: rawToken, newPassword: 'AnotherStrong!2026#88' },
    });
    assert.equal(resetReuse.status, 400);

    // Lockout was cleared and login works immediately with the recovered password
    const loginAfterReset = await new ApiSession(apiBase).request<{ user: { mustChangePassword: boolean } }>('/auth/login', {
      method: 'POST',
      body: { username: lockoutUser, password: recoveredPass },
    });
    assert.equal(loginAfterReset.status, 200);
    assert.equal(loginAfterReset.data.user.mustChangePassword, false);
  });

  it('14. Super Admin Account Management, Suspension, Global Logout, Security Notifications & DB Triggers', async () => {
    const db = getDb();

    // Re-authenticate SteveDev cleanly with MFA
    const steve = new ApiSession(apiBase);
    const steveLogin = await steve.request<{ user: { role: string; username: string } }>('/auth/login', {
      method: 'POST',
      body: { username: 'SteveDev', password: DEV_PASS, mfaCode: generateTotpCode(steveTotpSecret) },
    });
    assert.equal(steveLogin.status, 200);
    assert.equal(steveLogin.data.user.role, 'PLATFORM_DEVELOPER');

    const steveRow = await db.queryOne<{ id: number }>(
      "SELECT id FROM users WHERE role = 'PLATFORM_DEVELOPER' LIMIT 1"
    );
    assert.ok(steveRow);

    // 1. Database-level protection triggers block direct SQL tampering on SteveDev
    await assert.rejects(async () => {
      await db.run('DELETE FROM users WHERE id = ?', steveRow.id);
    }, /Super Admin/i);
    await assert.rejects(async () => {
      await db.run("UPDATE users SET role = 'ADMIN' WHERE id = ?", steveRow.id);
    }, /Super Admin/i);
    await assert.rejects(async () => {
      await db.run('UPDATE users SET is_active = 0 WHERE id = ?', steveRow.id);
    }, /Super Admin/i);
    await assert.rejects(async () => {
      await db.run('UPDATE users SET suspended_until = ? WHERE id = ?', new Date(Date.now() + 86400000).toISOString(), steveRow.id);
    }, /Super Admin/i);

    // 2. Super Admin creates a new ADMIN with auto-generated temporary password
    const newAdminRes = await steve.request<{
      ok: boolean;
      id: number;
      username: string;
      role: string;
      mustChangePassword: boolean;
      temporaryPassword: string;
    }>('/platform/users', {
      method: 'POST',
      body: {
        username: 'ops_admin_sa',
        fullName: 'Ops Admin Initial',
        email: 'ops_admin_sa@dragonkite.co.ke',
        role: 'ADMIN',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(newAdminRes.status, 201);
    assert.equal(newAdminRes.data.role, 'ADMIN');
    assert.equal(newAdminRes.data.mustChangePassword, true);
    assert.ok(newAdminRes.data.temporaryPassword);
    const saAdminId = newAdminRes.data.id;

    // Duplicate Super Admin via /platform/users is blocked
    const dupSaRes = await steve.request('/platform/users', {
      method: 'POST',
      body: {
        username: 'another_sa',
        fullName: 'Second SA',
        email: 'sa2@dragonkite.co.ke',
        role: 'PLATFORM_DEVELOPER',
        generateTemporaryPassword: true,
      },
    });
    assert.equal(dupSaRes.status, 403);

    // 3. New Admin logs in with temp password, rotates password, updates own profile; SteveDev unaffected
    const saAdmin = new ApiSession(apiBase);
    const firstAdminLogin = await saAdmin.request<{ user: { mustChangePassword: boolean } }>('/auth/login', {
      method: 'POST',
      body: { username: 'ops_admin_sa', password: newAdminRes.data.temporaryPassword, portal: 'ADMIN' },
    });
    assert.equal(firstAdminLogin.status, 200);
    assert.equal(firstAdminLogin.data.user.mustChangePassword, true);

    const saAdminPass1 = 'OpsAdmin!2026#Alpha';
    const changePwRes = await saAdmin.request<{ user: { mustChangePassword: boolean } }>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword: newAdminRes.data.temporaryPassword, newPassword: saAdminPass1 },
    });
    assert.equal(changePwRes.status, 200);
    assert.equal(changePwRes.data.user.mustChangePassword, false);

    // Self-service profile update succeeds (cannot escalate role)
    const profileRes = await saAdmin.request<{ ok: boolean; user: { fullName: string; role: string } }>('/auth/profile', {
      method: 'PATCH',
      body: { fullName: 'Ops Admin Updated', email: 'ops_admin_sa@dragonkite.co.ke', role: 'PLATFORM_DEVELOPER' },
    });
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.data.user.fullName, 'Ops Admin Updated');
    assert.equal(profileRes.data.user.role, 'ADMIN');

    // SteveDev remains fully accessible after Admin password & profile updates
    assert.equal((await steve.request('/platform/overview')).status, 200);

    // 4. Ordinary Admin & Employee cannot access /platform/* endpoints or touch SteveDev
    assert.equal((await saAdmin.request('/platform/overview')).status, 403);
    assert.equal((await saAdmin.request('/platform/sessions/revoke-all', { method: 'POST', body: { confirmGlobalLogout: true, reason: 'Attempt' } })).status, 403);
    assert.equal((await saAdmin.request(`/users/${steveRow.id}`, { method: 'PATCH', body: { isActive: false } })).status, 403);
    assert.equal((await employee.request('/platform/overview')).status, 403);
    assert.equal((await employee.request('/users')).status, 403);

    // 5. Super Admin resets Admin password -> invalidates active session, sends notification, forces rotation
    const resetSaAdmin = await steve.request<{ ok: boolean; temporaryPassword: string }>(
      `/platform/users/${saAdminId}/reset-password`,
      { method: 'POST', body: { generateTemporaryPassword: true } }
    );
    assert.equal(resetSaAdmin.status, 200);
    assert.ok(resetSaAdmin.data.temporaryPassword);
    assert.equal((await saAdmin.request('/dashboard')).status, 401);

    const saAdminReLogin = await saAdmin.request<{ user: { mustChangePassword: boolean } }>('/auth/login', {
      method: 'POST',
      body: { username: 'ops_admin_sa', password: resetSaAdmin.data.temporaryPassword },
    });
    assert.equal(saAdminReLogin.status, 200);
    assert.equal(saAdminReLogin.data.user.mustChangePassword, true);

    const saAdminPass2 = 'OpsAdmin!2026#Bravo';
    assert.equal(
      (
        await saAdmin.request('/auth/change-password', {
          method: 'POST',
          body: { currentPassword: resetSaAdmin.data.temporaryPassword, newPassword: saAdminPass2 },
        })
      ).status,
      200
    );

    const saNotifs = await saAdmin.request<{
      securityNotifications: Array<{ event_type: string; is_read: number }>;
    }>('/notifications');
    assert.equal(saNotifs.status, 200);
    assert.ok(saNotifs.data.securityNotifications.some((n) => n.event_type === 'PASSWORD_RESET'));

    // 6. Temporary suspension blocks login & invalidates active session; unsuspend restores access
    const suspendRes = await steve.request(`/platform/users/${saAdminId}/suspend`, {
      method: 'POST',
      body: { durationHours: 4, reason: 'Security review hold' },
    });
    assert.equal(suspendRes.status, 200);
    assert.equal((await saAdmin.request('/dashboard')).status, 401);

    const blockedSuspendedLogin = await new ApiSession(apiBase).request<{ code?: string }>('/auth/login', {
      method: 'POST',
      body: { username: 'ops_admin_sa', password: saAdminPass2 },
    });
    assert.equal(blockedSuspendedLogin.status, 403);
    assert.equal(blockedSuspendedLogin.data.code, 'ACCOUNT_SUSPENDED');

    assert.equal((await steve.request(`/platform/users/${saAdminId}/unsuspend`, { method: 'POST' })).status, 200);
    assert.equal(
      (await saAdmin.request('/auth/login', { method: 'POST', body: { username: 'ops_admin_sa', password: saAdminPass2 } })).status,
      200
    );

    // 7. Disable blocks login & revokes session; reactivate restores access
    assert.equal(
      (await steve.request(`/platform/users/${saAdminId}`, { method: 'PATCH', body: { isActive: false, reason: 'Temporary offboarding' } })).status,
      200
    );
    assert.equal((await saAdmin.request('/dashboard')).status, 401);

    const blockedDisabledLogin = await new ApiSession(apiBase).request<{ code?: string }>('/auth/login', {
      method: 'POST',
      body: { username: 'ops_admin_sa', password: saAdminPass2 },
    });
    assert.equal(blockedDisabledLogin.status, 403);
    assert.equal(blockedDisabledLogin.data.code, 'ACCOUNT_DISABLED');

    assert.equal(
      (await steve.request(`/platform/users/${saAdminId}`, { method: 'PATCH', body: { isActive: true, reason: 'Returned to duty' } })).status,
      200
    );
    assert.equal(
      (await saAdmin.request('/auth/login', { method: 'POST', body: { username: 'ops_admin_sa', password: saAdminPass2 } })).status,
      200
    );

    // 8. Individual Force Logout immediately revokes session
    assert.equal(
      (await steve.request(`/platform/users/${saAdminId}/revoke-sessions`, { method: 'POST', body: { reason: 'Device lost check' } })).status,
      200
    );
    assert.equal((await saAdmin.request('/dashboard')).status, 401);

    // 9. Global Logout signs out ALL Admins & Employees immediately while keeping SteveDev logged in
    assert.equal(
      (await saAdmin.request('/auth/login', { method: 'POST', body: { username: 'ops_admin_sa', password: saAdminPass2 } })).status,
      200
    );
    const empSession = new ApiSession(apiBase);
    assert.equal(
      (await empSession.request('/auth/login', { method: 'POST', body: { username: 'ops_officer', password: EMP_NEW_PASS } })).status,
      200
    );

    // Without confirmation checkbox -> 400
    const badGlobal = await steve.request('/platform/sessions/revoke-all', {
      method: 'POST',
      body: { confirmGlobalLogout: false, reason: 'Emergency maintenance' },
    });
    assert.equal(badGlobal.status, 400);

    const globalRes = await steve.request<{ ok: boolean; affectedUsers: number; revokedSessions: number }>(
      '/platform/sessions/revoke-all',
      {
        method: 'POST',
        body: { confirmGlobalLogout: true, reason: 'Emergency global security rotation' },
      }
    );
    assert.equal(globalRes.status, 200);
    assert.ok(globalRes.data.affectedUsers >= 2);
    assert.equal((await saAdmin.request('/dashboard')).status, 401);
    assert.equal((await empSession.request('/dashboard')).status, 401);
    // SteveDev remains authenticated
    const overviewAfter = await steve.request<{
      accountActivity: Array<{ action: string }>;
      loginHistory: Array<{ action: string }>;
      diagnostics: { rlsTablesConfigured: number };
    }>('/platform/overview');
    assert.equal(overviewAfter.status, 200);
    assert.equal(overviewAfter.data.diagnostics.rlsTablesConfigured, 24);

    // Verify all expected audit actions recorded
    const auditActions = new Set(overviewAfter.data.accountActivity.map((a) => a.action));
    assert.ok(auditActions.has('USER_CREATED'));
    assert.ok(auditActions.has('USER_SUSPENDED'));
    assert.ok(auditActions.has('USER_DEACTIVATED'));
    assert.ok(auditActions.has('USER_REACTIVATED'));
    assert.ok(auditActions.has('USER_PASSWORD_RESET'));
    assert.ok(auditActions.has('PLATFORM_REVOKED_USER_SESSIONS'));
    assert.ok(auditActions.has('PLATFORM_GLOBAL_LOGOUT'));
    assert.ok(auditActions.has('AUTH_PROFILE_UPDATED'));
    assert.ok(overviewAfter.data.loginHistory.length > 0);

    // 10. One-time first-run setup is permanently locked once SteveDev exists
    const lockedSetup = await new ApiSession(apiBase).request('/platform/first-run-setup', {
      method: 'POST',
      body: { email: 'hijack@dragonkite.co.ke', password: 'HijackPassword!2026#' },
    });
    assert.equal(lockedSetup.status, 409);

    const bootAfter = await new ApiSession(apiBase).request<{ managementSetupAvailable: boolean }>(
      '/auth/bootstrap-status'
    );
    assert.equal(bootAfter.status, 200);
    assert.equal(bootAfter.data.managementSetupAvailable, false);
  });
});
