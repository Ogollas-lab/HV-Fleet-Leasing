import type { DbClient } from './db-adapter.ts';
import type { AuthenticatedUser, UnresolvedDecision } from './types.ts';

export const UNRESOLVED_DECISIONS: UnresolvedDecision[] = [
  { id: 1, topic: 'Initial feature priorities', category: 'OPERATIONS', impact: 'Determines rollout sequencing across fleet, finance, and client modules.', currentPlaceholder: 'All core modules active in demonstration mode', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 2, topic: 'Development budget', category: 'COMMERCIAL', impact: 'Governs third-party integrations and cloud tier sizing.', currentPlaceholder: 'Self-contained local SQLite / portable node runtime', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 3, topic: 'Delivery timeline', category: 'OPERATIONS', impact: 'Defines UAT milestones and phased go-live dates.', currentPlaceholder: 'Prototype ready for owner review', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 4, topic: 'Exact employee roles & granular permissions', category: 'OPERATIONS', impact: 'Controls whether senior clerks can modify bookings, apply discounts, or view incident notes.', currentPlaceholder: 'Operational RBAC matrix (blocks all confidential financial & owner records)', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 5, topic: 'Vehicle ownership & financing arrangements', category: 'FINANCIAL', impact: 'Determines exact loan schedules and asset categories.', currentPlaceholder: 'Supports BUSINESS_OWNED, EXTERNAL_OWNER, and FINANCED classifications', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 6, topic: 'Vehicle-owner payment calculation rules', category: 'FINANCIAL', impact: 'Fixed fee vs percentage split vs net-after-expense payout.', currentPlaceholder: 'Manual/configurable owner payout amounts per vehicle/lease (no hardcoded %)', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 7, topic: 'Vehicle profitability methodology', category: 'FINANCIAL', impact: 'Determines overhead, insurance proration, and depreciation allocation.', currentPlaceholder: 'Net Contribution = Verified/Agreed Lease Revenue − Owner Payments − Attributable Expenses', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 8, topic: 'Standard rental pricing rules', category: 'COMMERCIAL', impact: 'Daily/weekly rate tiers and seasonal adjustments.', currentPlaceholder: 'Configurable daily indicator & manual agreed lease charge', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 9, topic: 'Security deposits policy', category: 'COMMERCIAL', impact: 'Whether refundable deposits are held per vehicle class or client tier.', currentPlaceholder: 'Recorded in lease terms summary & payment notes', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 10, topic: 'Long-duration rental negotiations', category: 'COMMERCIAL', impact: 'Discount approval workflow for multi-week or corporate leases.', currentPlaceholder: 'Agreed charge entered manually upon approval', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 11, topic: 'Late-return grace periods', category: 'OPERATIONS', impact: 'Exact minutes/hours before an overdue lease incurs extra charges.', currentPlaceholder: 'Overdue flagged immediately after expected_return_at without auto-billing', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 12, topic: 'Late-return hourly charges', category: 'COMMERCIAL', impact: 'Rate calculation for late vehicle returns.', currentPlaceholder: 'Manual incident/adjustment entry subject to owner confirmation', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 13, topic: 'Exceptions to rental rules', category: 'OPERATIONS', impact: 'Approval workflow for special corporate or VIP overrides.', currentPlaceholder: 'Admin override note in booking/lease record', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 14, topic: 'Client assessment criteria', category: 'OPERATIONS', impact: 'Exact thresholds for flagging repeated late returns or damage.', currentPlaceholder: 'Evidence-only incident log & factual summary (no arbitrary risk scores)', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 15, topic: 'Manual vs automated payment verification', category: 'FINANCIAL', impact: 'Whether M-Pesa PayBill webhooks auto-verify or require admin reconciliation.', currentPlaceholder: 'Two-step flow: Employee records reference -> Admin verifies against statement', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 16, topic: 'M-Pesa Daraja API integration scope', category: 'TECHNICAL', impact: 'STK Push / C2B PayBill webhook credentials and Till/PayBill shortcode.', currentPlaceholder: 'Manual M-Pesa PayBill reference entry with duplicate-ref protection', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 17, topic: 'Bank integration scope', category: 'TECHNICAL', impact: 'Automated bank feed vs CSV/manual reconciliation.', currentPlaceholder: 'Manual Bank Transfer reference entry + Admin verification', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 18, topic: 'Public-facing website requirements', category: 'COMMERCIAL', impact: 'Whether external marketing pages are needed beyond internal portal.', currentPlaceholder: 'Internal Operations & Management Platform', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 19, topic: 'Customer-facing online booking requirements', category: 'COMMERCIAL', impact: 'Self-service reservation portal vs staff-assisted booking desk.', currentPlaceholder: 'Staff-assisted booking desk with real-time conflict check', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 20, topic: 'External notification channels (SMS / WhatsApp / Email)', category: 'TECHNICAL', impact: 'Provider selection, sender ID, and per-message cost approval.', currentPlaceholder: 'In-app operational notifications only (no unapproved SMS/WhatsApp spend)', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 21, topic: 'Contract templates & legally approved wording', category: 'LEGAL', impact: 'Legally binding client lease and vehicle-owner agreements.', currentPlaceholder: 'Placeholder template + secure file upload/download', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 22, topic: 'Document retention & Data Protection Act 2019 policies', category: 'LEGAL', impact: 'Retention schedules for client IDs, licenses, and financial ledgers.', currentPlaceholder: 'Historical preservation with audit trails; retention period configurable', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 23, topic: 'Data backup & recovery expectations (RPO / RTO)', category: 'TECHNICAL', impact: 'Automated daily off-site snapshots and restore testing cadence.', currentPlaceholder: 'PostgreSQL / SQLite persistence; snapshot schedule managed per host', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 24, topic: 'Specific cloud hosting provider', category: 'TECHNICAL', impact: 'Deployment target (AWS, GCP, DigitalOcean, Azure) and region.', currentPlaceholder: 'Portable Node/Express + Supabase PostgreSQL architecture', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
  { id: 25, topic: 'Final production database engine confirmation', category: 'TECHNICAL', impact: 'PostgreSQL (recommended) vs MySQL.', currentPlaceholder: 'Supabase PostgreSQL (with SQLite local fallback)', owner: 'Harold & Victor', status: 'PENDING_CONFIRMATION' },
];

export async function writeAuditLog(
  db: DbClient,
  params: {
    user?: AuthenticatedUser | null;
    usernameSnapshot?: string;
    roleSnapshot?: string;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    beforeObj?: unknown;
    afterObj?: unknown;
    contextNote?: string;
    ipAddress?: string;
  }
): Promise<void> {
  const userId = params.user?.id ?? null;
  const username = params.user?.username ?? params.usernameSnapshot ?? 'ANONYMOUS';
  const role = params.user?.role ?? params.roleSnapshot ?? 'NONE';
  const beforeJson = params.beforeObj !== undefined ? JSON.stringify(params.beforeObj) : null;
  const afterJson = params.afterObj !== undefined ? JSON.stringify(params.afterObj) : null;

  await db.run(
    `
    INSERT INTO audit_logs (
      user_id, username_snapshot, user_role_snapshot, action,
      entity_type, entity_id, before_json, after_json, context_note, ip_address
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    userId,
    username,
    role,
    params.action,
    params.entityType,
    params.entityId != null ? String(params.entityId) : null,
    beforeJson,
    afterJson,
    params.contextNote ?? null,
    params.ipAddress ?? null
  );
}

export async function checkVehicleSchedulingConflict(
  db: DbClient,
  vehicleId: number,
  collectionAt: string,
  expectedReturnAt: string,
  excludeBookingId?: number,
  excludeLeaseId?: number
): Promise<{ hasConflict: boolean; reason?: string }> {
  const vehicle = await db.queryOne<{ id: number; registration_number: string; status: string }>(
    'SELECT id, registration_number, status FROM vehicles WHERE id = ?',
    vehicleId
  );

  if (!vehicle) {
    return { hasConflict: true, reason: 'Selected vehicle does not exist.' };
  }

  if (['MAINTENANCE', 'REPAIR', 'UNAVAILABLE'].includes(vehicle.status)) {
    return {
      hasConflict: true,
      reason: `Vehicle ${vehicle.registration_number} is currently marked ${vehicle.status} and cannot be booked or leased.`,
    };
  }

  const overlappingBooking = await db.queryOne<{
    booking_ref: string;
    collection_at: string;
    expected_return_at: string;
  }>(
    `
    SELECT booking_ref, collection_at, expected_return_at
    FROM bookings
    WHERE vehicle_id = ?
      AND status = 'CONFIRMED'
      AND id != ?
      AND collection_at < ?
      AND expected_return_at > ?
    LIMIT 1
    `,
    vehicleId,
    excludeBookingId ?? -1,
    expectedReturnAt,
    collectionAt
  );

  if (overlappingBooking) {
    return {
      hasConflict: true,
      reason: `Scheduling conflict with confirmed booking ${overlappingBooking.booking_ref} (${overlappingBooking.collection_at.slice(0, 10)} to ${overlappingBooking.expected_return_at.slice(0, 10)}).`,
    };
  }

  const overlappingLease = await db.queryOne<{
    lease_ref: string;
    status: string;
    collection_at: string;
    expected_return_at: string;
  }>(
    `
    SELECT lease_ref, status, collection_at, expected_return_at
    FROM leases
    WHERE vehicle_id = ?
      AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION')
      AND id != ?
      AND collection_at < ?
      AND expected_return_at > ?
    LIMIT 1
    `,
    vehicleId,
    excludeLeaseId ?? -1,
    expectedReturnAt,
    collectionAt
  );

  if (overlappingLease) {
    return {
      hasConflict: true,
      reason: `Scheduling conflict with ${overlappingLease.status} lease ${overlappingLease.lease_ref}. Vehicle must be returned and inspected first.`,
    };
  }

  if (vehicle.status === 'OVERDUE') {
    return {
      hasConflict: true,
      reason: `Vehicle ${vehicle.registration_number} is currently OVERDUE and unavailable until actual return and inspection are completed.`,
    };
  }

  return { hasConflict: false };
}

export async function computeLeaseFinancials(
  db: DbClient,
  leaseId: number
): Promise<{
  agreedChargeCents: number;
  verifiedPaidCents: number;
  unverifiedRecordedCents: number;
  adjustmentsCents: number;
  outstandingBalanceCents: number;
}> {
  const lease = await db.queryOne<{ agreed_charge_cents: number }>(
    'SELECT agreed_charge_cents FROM leases WHERE id = ?',
    leaseId
  );

  if (!lease) {
    return {
      agreedChargeCents: 0,
      verifiedPaidCents: 0,
      unverifiedRecordedCents: 0,
      adjustmentsCents: 0,
      outstandingBalanceCents: 0,
    };
  }

  const verifiedRow = (await db.queryOne<{ total: number }>(
    `
    SELECT COALESCE(SUM(amount_paid_cents), 0) AS total
    FROM payments
    WHERE lease_id = ? AND verification_status = 'VERIFIED'
    `,
    leaseId
  )) ?? { total: 0 };

  const unverifiedRow = (await db.queryOne<{ total: number }>(
    `
    SELECT COALESCE(SUM(amount_paid_cents), 0) AS total
    FROM payments
    WHERE lease_id = ? AND verification_status = 'RECORDED_UNVERIFIED'
    `,
    leaseId
  )) ?? { total: 0 };

  const adjRow = (await db.queryOne<{ total: number }>(
    `
    SELECT COALESCE(SUM(pa.amount_delta_cents), 0) AS total
    FROM payment_adjustments pa
    JOIN payments p ON p.id = pa.payment_id
    WHERE p.lease_id = ?
    `,
    leaseId
  )) ?? { total: 0 };

  const agreedCharge = Number(lease.agreed_charge_cents);
  const verifiedTotal = Number(verifiedRow.total);
  const unverifiedTotal = Number(unverifiedRow.total);
  const adjTotal = Number(adjRow.total);
  const effectiveVerified = Math.max(0, verifiedTotal + adjTotal);
  const outstandingBalanceCents = Math.max(0, agreedCharge - effectiveVerified);

  return {
    agreedChargeCents: agreedCharge,
    verifiedPaidCents: effectiveVerified,
    unverifiedRecordedCents: unverifiedTotal,
    adjustmentsCents: adjTotal,
    outstandingBalanceCents,
  };
}

export async function computeVehicleProfitability(db: DbClient, vehicleId: number) {
  const revenueRow = (await db.queryOne<{
    verified_revenue_cents: number;
    pending_revenue_cents: number;
  }>(
    `
    SELECT
      COALESCE(SUM(CASE WHEN p.verification_status = 'VERIFIED' THEN p.amount_paid_cents ELSE 0 END), 0) AS verified_revenue_cents,
      COALESCE(SUM(CASE WHEN p.verification_status = 'RECORDED_UNVERIFIED' THEN p.amount_paid_cents ELSE 0 END), 0) AS pending_revenue_cents
    FROM payments p
    WHERE p.vehicle_id = ?
    `,
    vehicleId
  )) ?? { verified_revenue_cents: 0, pending_revenue_cents: 0 };

  const ownerRow = (await db.queryOne<{
    owner_due_total_cents: number;
    owner_paid_cents: number;
  }>(
    `
    SELECT
      COALESCE(SUM(amount_due_cents), 0) AS owner_due_total_cents,
      COALESCE(SUM(amount_paid_cents), 0) AS owner_paid_cents
    FROM owner_payments
    WHERE vehicle_id = ?
    `,
    vehicleId
  )) ?? { owner_due_total_cents: 0, owner_paid_cents: 0 };

  const expensesRow = (await db.queryOne<{
    maintenance_repair_cents: number;
    insurance_cents: number;
    financing_cents: number;
    operating_cents: number;
    total_expenses_cents: number;
  }>(
    `
    SELECT
      COALESCE(SUM(CASE WHEN is_reversed = 0 AND category IN ('MAINTENANCE', 'REPAIR') THEN amount_cents ELSE 0 END), 0) AS maintenance_repair_cents,
      COALESCE(SUM(CASE WHEN is_reversed = 0 AND category = 'INSURANCE' THEN amount_cents ELSE 0 END), 0) AS insurance_cents,
      COALESCE(SUM(CASE WHEN is_reversed = 0 AND category = 'FINANCING' THEN amount_cents ELSE 0 END), 0) AS financing_cents,
      COALESCE(SUM(CASE WHEN is_reversed = 0 AND category = 'OPERATING' THEN amount_cents ELSE 0 END), 0) AS operating_cents,
      COALESCE(SUM(CASE WHEN is_reversed = 0 THEN amount_cents ELSE 0 END), 0) AS total_expenses_cents
    FROM expenses
    WHERE vehicle_id = ?
    `,
    vehicleId
  )) ?? {
    maintenance_repair_cents: 0,
    insurance_cents: 0,
    financing_cents: 0,
    operating_cents: 0,
    total_expenses_cents: 0,
  };

  const verifiedRevenueCents = Number(revenueRow.verified_revenue_cents);
  const pendingRevenueCents = Number(revenueRow.pending_revenue_cents);
  const ownerObligationsCents = Number(ownerRow.owner_due_total_cents);
  const ownerPaidCents = Number(ownerRow.owner_paid_cents);
  const maintenanceRepairCents = Number(expensesRow.maintenance_repair_cents);
  const insuranceCents = Number(expensesRow.insurance_cents);
  const financingCents = Number(expensesRow.financing_cents);
  const operatingCents = Number(expensesRow.operating_cents);
  const totalExpensesCents = Number(expensesRow.total_expenses_cents);

  const totalCostsAndObligationsCents = ownerObligationsCents + totalExpensesCents;
  const netContributionCents = verifiedRevenueCents - totalCostsAndObligationsCents;

  return {
    verifiedRevenueCents,
    pendingRevenueCents,
    ownerObligationsCents,
    ownerPaidCents,
    ownerOutstandingCents: Math.max(0, ownerObligationsCents - ownerPaidCents),
    maintenanceRepairCents,
    insuranceCents,
    financingCents,
    operatingCents,
    totalExpensesCents,
    totalCostsAndObligationsCents,
    netContributionCents,
  };
}

export async function refreshOperationalStatusesAndNotifications(db: DbClient): Promise<void> {
  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);
  const in14Days = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const in2DaysIso = new Date(Date.now() + 2 * 86400000).toISOString();

  const newlyOverdue = await db.queryAll<{
    id: number;
    lease_ref: string;
    vehicle_id: number;
    expected_return_at: string;
  }>(
    `
    SELECT id, lease_ref, vehicle_id, expected_return_at
    FROM leases
    WHERE status = 'ACTIVE' AND expected_return_at < ?
    `,
    nowIso
  );

  for (const lease of newlyOverdue) {
    await db.run("UPDATE leases SET status = 'OVERDUE' WHERE id = ?", lease.id);
    await db.run("UPDATE vehicles SET status = 'OVERDUE' WHERE id = ? AND status = 'LEASED'", lease.vehicle_id);
  }

  const insertNotifSql = `
    INSERT INTO notifications (
      target_role, category, severity, title, message, entity_type, entity_id, dedupe_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (dedupe_key) DO NOTHING
  `;

  const overdueLeases = await db.queryAll<{
    id: number;
    lease_ref: string;
    registration_number: string;
    full_name: string;
    expected_return_at: string;
  }>(`
    SELECT l.id, l.lease_ref, v.registration_number, c.full_name, l.expected_return_at
    FROM leases l
    JOIN vehicles v ON v.id = l.vehicle_id
    JOIN clients c ON c.id = l.client_id
    WHERE l.status = 'OVERDUE'
  `);

  for (const row of overdueLeases) {
    await db.run(
      insertNotifSql,
      'ALL',
      'OVERDUE',
      'CRITICAL',
      `Overdue Return: ${row.registration_number}`,
      `Lease ${row.lease_ref} (${row.full_name}) passed expected return (${row.expected_return_at.slice(0, 16).replace('T', ' ')}). Actual return & inspection required.`,
      'LEASE',
      row.id,
      `OVERDUE_LEASE_${row.id}`
    );
  }

  const upcomingReturns = await db.queryAll<{
    id: number;
    lease_ref: string;
    registration_number: string;
    full_name: string;
    expected_return_at: string;
  }>(
    `
    SELECT l.id, l.lease_ref, v.registration_number, c.full_name, l.expected_return_at
    FROM leases l
    JOIN vehicles v ON v.id = l.vehicle_id
    JOIN clients c ON c.id = l.client_id
    WHERE l.status = 'ACTIVE' AND l.expected_return_at >= ? AND l.expected_return_at <= ?
    `,
    nowIso,
    in2DaysIso
  );

  for (const row of upcomingReturns) {
    await db.run(
      insertNotifSql,
      'ALL',
      'UPCOMING_RETURN',
      'INFO',
      `Upcoming Return: ${row.registration_number}`,
      `Lease ${row.lease_ref} (${row.full_name}) expected back at ${row.expected_return_at.slice(0, 16).replace('T', ' ')} UTC.`,
      'LEASE',
      row.id,
      `UPCOMING_RETURN_${row.id}_${row.expected_return_at.slice(0, 10)}`
    );
  }

  const expiringIns = await db.queryAll<{
    id: number;
    registration_number: string;
    insurance_provider: string;
    insurance_expiry_date: string;
  }>(
    `
    SELECT id, registration_number, insurance_provider, insurance_expiry_date
    FROM vehicles
    WHERE insurance_expiry_date <= ?
    `,
    in30Days
  );

  for (const v of expiringIns) {
    const severity = v.insurance_expiry_date <= in14Days ? 'WARNING' : 'INFO';
    await db.run(
      insertNotifSql,
      'ALL',
      'INSURANCE_EXPIRY',
      severity,
      `Insurance Renewal: ${v.registration_number}`,
      `${v.insurance_provider} policy expires on ${v.insurance_expiry_date}.`,
      'VEHICLE',
      v.id,
      `INSURANCE_${v.id}_${v.insurance_expiry_date}`
    );
  }

  const dueMaint = await db.queryAll<{
    id: number;
    registration_number: string;
    title: string;
    scheduled_date: string;
  }>(
    `
    SELECT m.id, v.registration_number, m.title, m.scheduled_date
    FROM maintenance_records m
    JOIN vehicles v ON v.id = m.vehicle_id
    WHERE m.status IN ('UPCOMING', 'IN_PROGRESS') AND m.scheduled_date <= ?
    `,
    in14Days
  );

  for (const m of dueMaint) {
    await db.run(
      insertNotifSql,
      'ALL',
      'MAINTENANCE_DUE',
      m.scheduled_date <= todayDate ? 'WARNING' : 'INFO',
      `Maintenance: ${m.registration_number}`,
      `${m.title} scheduled for ${m.scheduled_date}.`,
      'MAINTENANCE',
      m.id,
      `MAINT_${m.id}_${m.scheduled_date}`
    );
  }

  const unverifiedPayments = await db.queryAll<{
    id: number;
    payment_ref: string;
    external_reference: string;
  }>(`
    SELECT id, payment_ref, external_reference
    FROM payments
    WHERE verification_status = 'RECORDED_UNVERIFIED'
  `);

  for (const p of unverifiedPayments) {
    await db.run(
      insertNotifSql,
      'ADMIN',
      'PAYMENT_PENDING',
      'WARNING',
      `Verify Payment ${p.payment_ref}`,
      `Reference ${p.external_reference} was recorded by staff and awaits Administrator verification.`,
      'PAYMENT',
      p.id,
      `UNVERIFIED_PAY_${p.id}`
    );
  }
}
