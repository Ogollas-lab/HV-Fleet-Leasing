export type UserRole = 'ADMIN' | 'EMPLOYEE' | 'PLATFORM_DEVELOPER';

export type PermissionKey =
  | 'view_vehicles'
  | 'manage_vehicles'
  | 'view_clients'
  | 'manage_clients'
  | 'view_bookings'
  | 'manage_bookings'
  | 'manage_leases'
  | 'record_payments'
  | 'verify_payments'
  | 'view_financials'
  | 'manage_expenses'
  | 'manage_owner_contracts'
  | 'view_profitability'
  | 'manage_maintenance'
  | 'manage_incidents'
  | 'manage_users'
  | 'view_audit_logs'
  | 'manage_decisions'
  | 'manage_demo_data'
  | 'reset_demo_data'
  | 'manage_platform_access'
  | 'manage_platform_diagnostics'
  | 'revoke_user_sessions';

export type OrganisationAccessStatus =
  | 'ACTIVE'
  | 'PAYMENT_PENDING'
  | 'SUSPENDED'
  | 'REACTIVATION_PENDING'
  | 'DEACTIVATED';

export type SupportAccessMode = 'READ_ONLY' | 'FULL_TROUBLESHOOTING';

export interface SupportSessionInfo {
  id: number;
  mode: SupportAccessMode;
  reason: string;
  ticketRef: string | null;
  grantedAt: string;
  expiresAt: string;
}

export interface OrgAccessPublicInfo {
  organisationName: string;
  status: OrganisationAccessStatus;
  notice: string | null;
  paymentPolicySummary: string | null;
  agreedAmountKsh: number | null;
  paymentDueDate: string | null;
  gracePeriodDays: number;
  gracePeriodEndsAt: string | null;
  paymentReference: string | null;
  supportContactEmail: string | null;
  supportContactPhone: string | null;
  updatedAt: string | null;
}

export type VehicleStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'LEASED'
  | 'OVERDUE'
  | 'MAINTENANCE'
  | 'REPAIR'
  | 'UNAVAILABLE';

export type VehicleCategory = 'SUV' | 'Sedan' | 'Crossover' | 'Executive';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  permissions: PermissionKey[];
  hasCustomPermissions?: boolean;
  isActive: boolean;
  mustChangePassword?: boolean;
  mfaEnabled?: boolean;
  sessionVersion?: number;
  suspendedUntil?: string | null;
  supportSession?: SupportSessionInfo | null;
}

export interface VehicleProfitability {
  verifiedRevenueCents: number;
  pendingRevenueCents: number;
  ownerObligationsCents: number;
  ownerPaidCents: number;
  ownerOutstandingCents: number;
  maintenanceRepairCents: number;
  insuranceCents: number;
  financingCents: number;
  operatingCents: number;
  totalExpensesCents: number;
  totalCostsAndObligationsCents: number;
  netContributionCents: number;
}

export interface VehicleRecord {
  id: number;
  registration_number: string;
  make: string;
  model: string;
  year: number;
  vin_or_chassis: string;
  category: VehicleCategory;
  color: string;
  current_mileage: number;
  condition_summary: string;
  status: VehicleStatus;
  daily_rate_cents: number;
  insurance_provider: string;
  insurance_policy_number: string;
  insurance_expiry_date: string;
  service_interval_km: number;
  next_service_mileage: number;
  next_service_date: string;
  is_demo: number;
  active_expected_return_at?: string | null;
  active_lease_ref?: string | null;
  next_booking_at?: string | null;
  ownership?: {
    ownership_type: string;
    owner_name: string | null;
  } | null;
  profitability?: VehicleProfitability;
}

export interface ClientRecord {
  id: number;
  full_name: string;
  phone: string;
  email: string | null;
  national_id_or_passport: string;
  driver_license_no: string;
  address: string;
  is_returning: number;
  internal_notes: string | null;
  assessment_summary?: string | null;
  total_leases: number;
  incident_count: number;
  outstandingBalanceCents: number;
  is_demo: number;
  created_at: string;
}

export interface BookingRecord {
  id: number;
  booking_ref: string;
  client_id: number;
  vehicle_id: number;
  collection_at: string;
  expected_return_at: string;
  duration_days: number;
  agreed_charge_cents: number;
  status: 'ENQUIRY' | 'CONFIRMED' | 'CANCELLED' | 'CONVERTED';
  assigned_employee: string | null;
  notes: string | null;
  destination?: string | null;
  purpose_of_hire?: string | null;
  purpose_other_detail?: string | null;
  journey_description?: string | null;
  client_name: string;
  client_phone: string;
  registration_number: string;
  make: string;
  model: string;
  vehicle_status: VehicleStatus;
}

export interface LeaseFinancials {
  agreedChargeCents: number;
  verifiedPaidCents: number;
  unverifiedRecordedCents: number;
  adjustmentsCents: number;
  outstandingBalanceCents: number;
}

export interface LeaseRecord {
  id: number;
  lease_ref: string;
  booking_id: number | null;
  client_id: number;
  vehicle_id: number;
  collection_at: string;
  expected_return_at: string;
  actual_return_at: string | null;
  duration_days: number;
  agreed_charge_cents: number;
  terms_summary: string;
  status: 'ACTIVE' | 'OVERDUE' | 'RETURNED_PENDING_INSPECTION' | 'COMPLETED';
  collection_mileage: number;
  return_mileage: number | null;
  inspection_completed: number;
  destination?: string | null;
  purpose_of_hire?: string | null;
  purpose_other_detail?: string | null;
  journey_description?: string | null;
  client_name: string;
  client_phone: string;
  registration_number: string;
  make: string;
  model: string;
  vehicle_status: VehicleStatus;
  assigned_employee: string | null;
  financials: LeaseFinancials;
}

export interface PaymentAdjustmentRecord {
  id: number;
  payment_id: number;
  adjustment_type: 'CORRECTION' | 'REVERSAL' | 'DAMAGE_CHARGE';
  amount_delta_cents: number;
  reason: string;
  created_by_name: string | null;
  created_at: string;
}

export interface PaymentRecord {
  id: number;
  payment_ref: string;
  lease_id: number;
  client_id: number;
  vehicle_id: number;
  amount_charged_cents: number;
  amount_paid_cents: number;
  payment_date: string;
  payment_method: 'MPESA_PAYBILL' | 'BANK_TRANSFER';
  external_reference: string;
  verification_status: 'RECORDED_UNVERIFIED' | 'VERIFIED' | 'FLAGGED' | 'REVERSED';
  recorded_by_name: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  notes: string | null;
  client_name: string;
  registration_number: string;
  lease_ref: string;
  agreed_charge_cents: number;
  leaseFinancials: LeaseFinancials;
  adjustments: PaymentAdjustmentRecord[];
}

export interface NotificationRecord {
  id: number;
  target_role: string;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  entity_type: string;
  entity_id: number;
  is_read: number;
  created_at: string;
}

export interface SecurityNotificationRecord {
  id: number;
  user_id: number;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  event_type: string;
  title: string;
  message: string;
  actor_username: string | null;
  is_read: number;
  created_at: string;
}

export type DecisionCategory = 'COMMERCIAL' | 'FINANCIAL' | 'OPERATIONS' | 'LEGAL' | 'TECHNICAL';
export type DecisionStatus = 'PENDING_CONFIRMATION' | 'IN_REVIEW' | 'APPROVED' | 'DEFERRED';

export interface UnresolvedDecision {
  id: number;
  topic: string;
  category: DecisionCategory;
  impact: string;
  currentPlaceholder: string;
  proposedResolution?: string | null;
  owner: string;
  status: DecisionStatus;
  decidedByName?: string | null;
  decidedAt?: string | null;
  updatedAt?: string;
}
