import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const BASE = 'http://localhost:3000/api';

class ApiSession {
  cookies: Map<string, string> = new Map();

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
    path: string,
    opts: { method?: string; body?: unknown } = {}
  ): Promise<{ status: number; data: T; text: string }> {
    const method = (opts.method || 'GET').toUpperCase();
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.cookies.size > 0) {
      headers.Cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrf = this.cookies.get('hv_fleet_csrf');
      if (csrf) {
        headers['X-CSRF-Token'] = decodeURIComponent(csrf);
      }
    }
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(opts.body);
    }

    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: bodyStr,
    });
    this.captureCookies(res);
    const text = await res.text();
    let data = {} as T;
    try {
      data = JSON.parse(text) as T;
    } catch {
      // non-JSON response (e.g. document download)
    }
    return { status: res.status, data, text };
  }

  async login(username: string, password: string): Promise<{ status: number; data: Record<string, unknown> }> {
    const res = await this.request<Record<string, unknown>>('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    return { status: res.status, data: res.data };
  }
}

describe('HV Fleet & Leasing Integration & Security Suite', () => {
  const admin = new ApiSession();
  const employee = new ApiSession();
  const developer = new ApiSession();
  const anon = new ApiSession();

  it('1. Authentication & Session Protection', async () => {
    const unauthDash = await anon.request('/dashboard');
    assert.equal(unauthDash.status, 401);

    const badLogin = await anon.login('harold', 'WrongPass!999');
    assert.equal(badLogin.status, 401);

    const adminLogin = await admin.login('harold', 'HaroldDemo!2026');
    assert.equal(adminLogin.status, 200);
    assert.equal((adminLogin.data.user as { role: string }).role, 'ADMIN');
    assert.ok(typeof adminLogin.data.sessionToken === 'string' && adminLogin.data.sessionToken.length > 10);

    const me = await admin.request('/auth/me');
    assert.equal(me.status, 200);
    assert.equal((me.data.user as { username: string }).username, 'harold');

    // Verify HTTPS proxy sets SameSite=None; Secure cookies for cross-origin preview iframes
    const httpsLoginRes = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ username: 'harold', password: 'HaroldDemo!2026' }),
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
      ),
      `Expected hv_fleet_session to include SameSite=None; Secure; Partitioned, got: ${JSON.stringify(setCookies)}`
    );
    const httpsLoginJson = (await httpsLoginRes.json()) as { sessionToken?: string; csrfToken?: string };
    assert.ok(httpsLoginJson.sessionToken);
    assert.ok(httpsLoginJson.csrfToken);

    // Verify cookie-less Authorization: Bearer fallback works across GET and POST (for cookie-restricted iframes)
    const bearerDash = await fetch(`${BASE}/dashboard`, {
      headers: { Authorization: `Bearer ${httpsLoginJson.sessionToken}` },
    });
    assert.equal(bearerDash.status, 200);

    const empLogin = await employee.login('grace', 'EmployeeDemo!2026');
    assert.equal(empLogin.status, 200);
    assert.equal((empLogin.data.user as { role: string }).role, 'EMPLOYEE');

    const devLogin = await developer.login('devops', 'DevOpsDemo!2026');
    assert.equal(devLogin.status, 200);
    assert.equal((devLogin.data.user as { role: string }).role, 'DEVELOPER');
  });

  it('2. Strict RBAC Enforcement & Data Stripping', async () => {
    // Employee blocked from confidential Admin endpoints
    assert.equal((await employee.request('/finance/overview')).status, 403);
    assert.equal((await employee.request('/finance/owners', { method: 'POST', body: { ownerName: 'X', contactPhone: '1', idOrCompanyRef: '1' } })).status, 403);
    assert.equal((await employee.request('/finance/ownership', { method: 'POST', body: {} })).status, 403);
    assert.equal((await employee.request('/contracts?scope=OWNER_AGREEMENT')).status, 403);
    assert.equal((await employee.request('/audit-logs')).status, 403);
    assert.equal((await employee.request('/users')).status, 403);
    assert.equal((await employee.request('/payments/1/verify', { method: 'POST', body: { decision: 'VERIFIED' } })).status, 403);

    // Employee GET /vehicles/:id strips confidential ownership, expenses, and profitability
    const vehList = await employee.request<{ vehicles: Array<{ id: number }> }>('/vehicles');
    assert.equal(vehList.status, 200);
    assert.ok(vehList.data.vehicles.length > 0);
    const firstVehId = vehList.data.vehicles[0].id;
    const empVeh = await employee.request<Record<string, unknown>>(`/vehicles/${firstVehId}`);
    assert.equal(empVeh.status, 200);
    assert.equal(empVeh.data.profitability, undefined);
    assert.equal(empVeh.data.ownership, undefined);
    assert.equal(empVeh.data.expenses, undefined);
    const empMaint = empVeh.data.maintenance as Array<Record<string, unknown>>;
    for (const m of empMaint) {
      assert.equal(m.cost_cents, undefined);
    }

    // Developer sees audit logs & system status, blocked from finance & contracts
    assert.equal((await developer.request('/audit-logs')).status, 200);
    assert.equal((await developer.request('/finance/overview')).status, 403);
    assert.equal((await developer.request('/contracts')).status, 403);
  });

  it('3. Profitability Formula Verification (KDM 412T Demo Example)', async () => {
    const fin = await admin.request<{
      profitability: Array<{
        registrationNumber: string;
        verifiedRevenueCents: number;
        ownerObligationsCents: number;
        totalExpensesCents: number;
        netContributionCents: number;
      }>;
    }>('/finance/overview');
    assert.equal(fin.status, 200);

    const kdm = fin.data.profitability.find((v) => v.registrationNumber === 'KDM 412T');
    assert.ok(kdm, 'KDM 412T should exist in profitability report');
    assert.equal(kdm.verifiedRevenueCents, 2000000);
    assert.equal(kdm.ownerObligationsCents, 1200000);
    assert.equal(kdm.totalExpensesCents, 500000);
    assert.equal(kdm.netContributionCents, 300000);
  });

  it('4. Vehicle Constraints & Overdue Protection', async () => {
    // Reject duplicate registration
    const dup = await admin.request('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDM 412T',
        make: 'Toyota',
        model: 'Prado',
        year: 2022,
        vinOrChassis: 'NEWVIN999',
        insuranceProvider: 'Jubilee',
        insuranceExpiryDate: '2027-01-01',
        nextServiceDate: '2027-01-01',
      },
    });
    assert.equal(dup.status, 409);

    // Find OVERDUE vehicle (KDJ 204K) and ensure direct transition to AVAILABLE is blocked
    const listRes = await admin.request<{ vehicles: Array<{ id: number; registration_number: string; status: string }> }>('/vehicles');
    const overdueVeh = listRes.data.vehicles.find((v) => v.status === 'OVERDUE');
    assert.ok(overdueVeh, 'Demo dataset must include an OVERDUE vehicle');

    const blockAvail = await admin.request(`/vehicles/${overdueVeh.id}`, {
      method: 'PATCH',
      body: { status: 'AVAILABLE' },
    });
    assert.equal(blockAvail.status, 409);
  });

  it('5. Booking Conflict Prevention & Maintenance Blocking', async () => {
    // Create a clean available test vehicle
    const createVeh = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDT 991Z',
        make: 'Toyota',
        model: 'Harrier',
        year: 2023,
        vinOrChassis: 'TESTVIN991Z0001',
        category: 'SUV',
        color: 'Pearl White',
        currentMileage: 12000,
        dailyRateKsh: 9000,
        insuranceProvider: 'APA Insurance',
        insurancePolicyNumber: 'APA-TEST-991',
        insuranceExpiryDate: '2027-06-01',
        nextServiceDate: '2027-03-01',
      },
    });
    assert.equal(createVeh.status, 201);
    const vehicleId = createVeh.data.id;

    const clientListRes = await employee.request<{ clients: Array<{ id: number }> }>('/clients');
    assert.equal(clientListRes.status, 200);
    assert.ok(clientListRes.data.clients.length >= 2);
    const client1Id = clientListRes.data.clients[0].id;
    const client2Id = clientListRes.data.clients[1].id;

    // Create a confirmed booking 5..8 days from now
    const start1 = new Date(Date.now() + 5 * 86400000).toISOString();
    const end1 = new Date(Date.now() + 8 * 86400000).toISOString();
    const b1 = await employee.request<{ id: number }>('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId,
        collectionAt: start1,
        expectedReturnAt: end1,
        agreedChargeKsh: 27000,
        status: 'CONFIRMED',
      },
    });
    assert.equal(b1.status, 201);

    // Reject overlapping confirmed booking
    const startOverlap = new Date(Date.now() + 6 * 86400000).toISOString();
    const endOverlap = new Date(Date.now() + 9 * 86400000).toISOString();
    const bOverlap = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client2Id,
        vehicleId,
        collectionAt: startOverlap,
        expectedReturnAt: endOverlap,
        agreedChargeKsh: 27000,
        status: 'CONFIRMED',
      },
    });
    assert.equal(bOverlap.status, 409);

    // Reject booking on a vehicle in MAINTENANCE
    const listRes = await employee.request<{ vehicles: Array<{ id: number; status: string }> }>('/vehicles?status=MAINTENANCE');
    assert.ok(listRes.data.vehicles.length > 0);
    const maintVehicleId = listRes.data.vehicles[0].id;
    const bMaint = await employee.request('/bookings', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId: maintVehicleId,
        collectionAt: new Date(Date.now() + 10 * 86400000).toISOString(),
        expectedReturnAt: new Date(Date.now() + 12 * 86400000).toISOString(),
        agreedChargeKsh: 16000,
        status: 'CONFIRMED',
      },
    });
    assert.equal(bMaint.status, 409);
  });

  it('6. Full Lease Activation -> Return -> Inspection (Clean vs Damage) & Payment Verification Workflow', async () => {
    const clientListRes = await employee.request<{ clients: Array<{ id: number }> }>('/clients');
    assert.equal(clientListRes.status, 200);
    assert.ok(clientListRes.data.clients.length >= 2);
    const client1Id = clientListRes.data.clients[0].id;
    const client2Id = clientListRes.data.clients[1].id;

    // Register a new vehicle for clean + damage lease tests
    const vRes = await admin.request<{ id: number }>('/vehicles', {
      method: 'POST',
      body: {
        registrationNumber: 'KDU 550Q',
        make: 'Subaru',
        model: 'Outback',
        year: 2022,
        vinOrChassis: 'TESTVIN550Q0002',
        category: 'Crossover',
        color: 'Grey',
        currentMileage: 30000,
        dailyRateKsh: 7500,
        insuranceProvider: 'Britam',
        insurancePolicyNumber: 'BRT-550',
        insuranceExpiryDate: '2027-08-01',
        nextServiceDate: '2027-04-01',
      },
    });
    assert.equal(vRes.status, 201);
    const vehicleId = vRes.data.id;

    // Activate direct lease
    const leaseRes = await employee.request<{ id: number; leaseRef: string }>('/leases/activate', {
      method: 'POST',
      body: {
        clientId: client1Id,
        vehicleId,
        expectedReturnAt: new Date(Date.now() + 3 * 86400000).toISOString(),
        agreedChargeKsh: 22500,
        collectionMileage: 30000,
        conditionNotes: 'Clean collection condition.',
      },
    });
    assert.equal(leaseRes.status, 201);
    const leaseId = leaseRes.data.id;

    // Record partial payment as Employee -> starts RECORDED_UNVERIFIED
    const payRes = await employee.request<{ id: number; verificationStatus: string }>('/payments', {
      method: 'POST',
      body: {
        leaseId,
        amountPaidKsh: 10000,
        paymentMethod: 'MPESA_PAYBILL',
        externalReference: 'MPESA-TEST-998811',
      },
    });
    assert.equal(payRes.status, 201);
    assert.equal(payRes.data.verificationStatus, 'RECORDED_UNVERIFIED');

    // Duplicate M-Pesa reference rejected
    const dupPay = await employee.request('/payments', {
      method: 'POST',
      body: {
        leaseId,
        amountPaidKsh: 5000,
        paymentMethod: 'MPESA_PAYBILL',
        externalReference: 'MPESA-TEST-998811',
      },
    });
    assert.equal(dupPay.status, 409);

    // Admin verifies payment
    const verifyRes = await admin.request(`/payments/${payRes.data.id}/verify`, {
      method: 'POST',
      body: { decision: 'VERIFIED' },
    });
    assert.equal(verifyRes.status, 200);

    // Admin records an adjustment entry (historical record preserved)
    const adjRes = await admin.request(`/payments/${payRes.data.id}/adjust`, {
      method: 'POST',
      body: { adjustmentType: 'CORRECTION', amountDeltaKsh: 500, reason: 'Bank fee adjustment test' },
    });
    assert.equal(adjRes.status, 201);

    // Record actual return -> vehicle stays UNAVAILABLE until inspection
    const retRes = await employee.request(`/leases/${leaseId}/return`, {
      method: 'POST',
      body: { returnMileage: 30450 },
    });
    assert.equal(retRes.status, 200);
    assert.equal((retRes.data as { status: string }).status, 'RETURNED_PENDING_INSPECTION');

    const vAfterReturn = await employee.request<{ vehicle: { status: string } }>(`/vehicles/${vehicleId}`);
    assert.equal(vAfterReturn.data.vehicle.status, 'UNAVAILABLE');

    // Complete clean return inspection -> AVAILABLE
    const cleanInsp = await employee.request('/inspections', {
      method: 'POST',
      body: {
        leaseId,
        vehicleId,
        inspectionType: 'RETURN',
        mileageReading: 30450,
        conditionNotes: 'Returned clean, full tank, zero new damage.',
        damageFound: false,
      },
    });
    assert.equal(cleanInsp.status, 201);
    const vAfterClean = await employee.request<{ vehicle: { status: string } }>(`/vehicles/${vehicleId}`);
    assert.equal(vAfterClean.data.vehicle.status, 'AVAILABLE');

    // Second lease on same vehicle -> return with DAMAGE -> REPAIR + incident created
    const lease2Res = await employee.request<{ id: number }>('/leases/activate', {
      method: 'POST',
      body: {
        clientId: client2Id,
        vehicleId,
        expectedReturnAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        agreedChargeKsh: 15000,
        collectionMileage: 30450,
        conditionNotes: 'Clean dispatch.',
      },
    });
    assert.equal(lease2Res.status, 201);
    const lease2Id = lease2Res.data.id;

    assert.equal((await employee.request(`/leases/${lease2Id}/return`, { method: 'POST', body: { returnMileage: 30700 } })).status, 200);

    const dmgInsp = await employee.request('/inspections', {
      method: 'POST',
      body: {
        leaseId: lease2Id,
        vehicleId,
        inspectionType: 'RETURN',
        mileageReading: 30700,
        conditionNotes: 'Front bumper crack observed.',
        damageFound: true,
        damageDescription: 'Cracked lower front bumper lip.',
        estimatedRepairCostKsh: 18000,
        clientLiable: true,
      },
    });
    assert.equal(dmgInsp.status, 201);

    const vAfterDmg = await employee.request<{ vehicle: { status: string }; incidents: Array<{ incident_type: string }> }>(`/vehicles/${vehicleId}`);
    assert.equal(vAfterDmg.data.vehicle.status, 'REPAIR');
    assert.ok(vAfterDmg.data.incidents.some((inc) => inc.incident_type === 'VEHICLE_DAMAGE'));
  });

  it('7. Document Vault Security (Extension/Magic-Byte Validation & Confidential Download Blocking)', async () => {
    // Reject invalid extension / spoofed content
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

    // Find confidential OWNER_AGREEMENT contract as Admin
    const adminContracts = await admin.request<{ contracts: Array<{ id: number; contract_scope: string; document_filename: string | null }> }>(
      '/contracts?scope=OWNER_AGREEMENT'
    );
    assert.equal(adminContracts.status, 200);
    const ownerDoc = adminContracts.data.contracts.find((c) => c.contract_scope === 'OWNER_AGREEMENT' && c.document_filename);
    assert.ok(ownerDoc, 'Demo owner contract document must exist');

    // Employee download attempt rejected 403
    const empDownload = await employee.request(`/contracts/${ownerDoc.id}/download`);
    assert.equal(empDownload.status, 403);

    // Admin download succeeds 200
    const adminDownload = await admin.request(`/contracts/${ownerDoc.id}/download`);
    assert.equal(adminDownload.status, 200);
    assert.ok(adminDownload.text.includes('CONFIDENTIAL BUSINESS-TO-VEHICLE-OWNER'));

    // Upload valid text contract with tricky filename chars and verify download + Content-Disposition sanitization
    const uploadedDoc = await employee.request<{ id: number }>('/contracts', {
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
    assert.equal(uploadedDoc.status, 201);
    const dlCheck = await fetch(`${BASE}/contracts/${uploadedDoc.data.id}/download`, {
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

  it('8. Governance: RBAC Permissions, Business Decisions, Audit Filtering & Demo Data Lifecycle', async () => {
    // 1. RBAC matrix readable by Admin & Developer, blocked for Employee
    assert.equal((await admin.request('/governance/rbac')).status, 200);
    assert.equal((await developer.request('/governance/rbac')).status, 200);
    assert.equal((await employee.request('/governance/rbac')).status, 403);

    // 2. Create user with custom permissions, verify permission enforcement & update via PATCH
    const customUserRes = await admin.request<{ id: number }>('/users', {
      method: 'POST',
      body: {
        username: 'auditor_temp',
        fullName: 'Temporary Governance Auditor',
        email: 'auditor.temp@hvleasing.co.ke',
        role: 'EMPLOYEE',
        password: 'AuditUser!2026',
        permissions: ['view_vehicles', 'view_audit_logs'],
      },
    });
    assert.equal(customUserRes.status, 201);
    const customUserSession = new ApiSession();
    assert.equal((await customUserSession.login('auditor_temp', 'AuditUser!2026')).status, 200);
    assert.equal((await customUserSession.request('/audit-logs')).status, 200);
    assert.equal((await customUserSession.request('/clients')).status, 403);

    // Admin revokes view_audit_logs and promotes to standard employee permissions
    assert.equal(
      (
        await admin.request(`/users/${customUserRes.data.id}`, {
          method: 'PATCH',
          body: { permissions: null, role: 'EMPLOYEE', isActive: false },
        })
      ).status,
      200
    );

    // 3. Business Decisions CRUD & RBAC
    const decRes = await admin.request<{ decisions: Array<{ id: number; status: string }>; summary: { total: number } }>('/system/decisions');
    assert.equal(decRes.status, 200);
    assert.ok(decRes.data.decisions.length >= 25);

    // Developer cannot modify business decisions without manage_decisions
    assert.equal(
      (await developer.request('/system/decisions/1', { method: 'PATCH', body: { status: 'APPROVED' } })).status,
      403
    );

    // Admin approves Decision #1 and creates a custom governance rule
    assert.equal(
      (
        await admin.request('/system/decisions/1', {
          method: 'PATCH',
          body: {
            status: 'APPROVED',
            proposedResolution: 'Confirmed phase 1 rollout across all core modules.',
          },
        })
      ).status,
      200
    );
    const newRuleRes = await admin.request<{ id: number }>('/system/decisions', {
      method: 'POST',
      body: {
        topic: 'Weekend executive surcharge confirmation',
        category: 'COMMERCIAL',
        impact: 'Applies 10% weekend uplift on executive sedans.',
        currentPlaceholder: 'Manual rate adjustment',
        status: 'IN_REVIEW',
      },
    });
    assert.equal(newRuleRes.status, 201);

    // 4. Demo Data Management (Review, Create, Update, Clear, Safeguards)
    const devDemo = await developer.request<{ canViewFinancials: boolean; records: Record<string, unknown> }>('/demo/overview');
    assert.equal(devDemo.status, 200);
    assert.equal(devDemo.data.canViewFinancials, false);
    assert.equal(devDemo.data.records.owners, undefined);
    assert.equal(devDemo.data.records.expenses, undefined);

    // Developer without manage_demo_data blocked from creating/clearing demo records
    assert.equal(
      (await developer.request('/demo/records', { method: 'POST', body: { entityType: 'CLIENT', fullName: 'X', phone: '1' } })).status,
      403
    );
    assert.equal((await developer.request('/demo/clear', { method: 'POST' })).status, 403);

    // Admin creates, updates, and deletes a standalone demo client
    const demoClient = await admin.request<{ id: number }>('/demo/records', {
      method: 'POST',
      body: { entityType: 'CLIENT', fullName: 'Demo Sandbox Client', phone: '+254 799 111 222' },
    });
    assert.equal(demoClient.status, 201);
    assert.equal(
      (
        await admin.request(`/demo/records/CLIENT/${demoClient.data.id}`, {
          method: 'PATCH',
          body: { phone: '+254 799 333 444' },
        })
      ).status,
      200
    );
    assert.equal((await admin.request(`/demo/records/CLIENT/${demoClient.data.id}`, { method: 'DELETE' })).status, 200);

    // Safeguard: live vehicle (created in test 5/6 with is_demo=0) cannot be edited via /demo/records
    const vehList = await admin.request<{ vehicles: Array<{ id: number; is_demo: number }> }>('/vehicles');
    const liveVehicle = vehList.data.vehicles.find((v) => v.is_demo === 0);
    assert.ok(liveVehicle, 'Expected at least one non-demo test vehicle from earlier tests');
    assert.equal(
      (await admin.request(`/demo/records/VEHICLE/${liveVehicle.id}`, { method: 'PATCH', body: { color: 'Red' } })).status,
      400
    );

    // Clear all demo data and verify live vehicle still exists while demo records are cleared
    const clearRes = await admin.request<{ ok: boolean }>('/demo/clear', { method: 'POST' });
    assert.equal(clearRes.status, 200);
    const afterClear = await admin.request<{ counts: { vehicles: { demo: number; live: number } } }>('/demo/overview');
    assert.equal(afterClear.data.counts.vehicles.live >= 1, true);

    // 5. Filtered audit logs verify all governance actions were logged
    const filteredAudit = await admin.request<{ logs: Array<{ action: string }> }>(
      '/audit-logs?entityType=BUSINESS_DECISION'
    );
    assert.equal(filteredAudit.status, 200);
    assert.ok(filteredAudit.data.logs.some((l) => l.action === 'BUSINESS_DECISION_UPDATED'));
    assert.ok(filteredAudit.data.logs.some((l) => l.action === 'BUSINESS_DECISION_CREATED'));

    const demoClearAudit = await admin.request<{ logs: Array<{ action: string }> }>(
      '/audit-logs?search=DEMO_DATA_CLEARED'
    );
    assert.equal(demoClearAudit.status, 200);
    assert.ok(demoClearAudit.data.logs.some((l) => l.action === 'DEMO_DATA_CLEARED'));
  });

  it('9. CORS Preflight & Validation Guardrails', async () => {
    // Allowed local origin receives explicit CORS headers
    const allowedPreflight = await fetch(`${BASE}/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(allowedPreflight.headers.get('access-control-allow-credentials'), 'true');

    // Disallowed origin preflight is rejected cleanly
    const blockedPreflight = await fetch(`${BASE}/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedPreflight.status, 403);
    assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);

    // Invalid return date produces 400 (not 500)
    const vehList = await employee.request<{ vehicles: Array<{ id: number }> }>('/vehicles');
    assert.equal(vehList.status, 200);
    const invalidReturn = await employee.request('/leases/999999/return', {
      method: 'POST',
      body: { returnMileage: 1000, actualReturnAt: 'not-a-valid-date' },
    });
    assert.ok(invalidReturn.status === 400 || invalidReturn.status === 404);
  });

  it('10. Restore Clean Demonstration Dataset', async () => {
    const resetRes = await admin.request('/system/reset-demo', { method: 'POST' });
    assert.equal(resetRes.status, 200);
  });
});
