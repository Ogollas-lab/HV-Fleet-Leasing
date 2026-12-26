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

export type VehicleStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'LEASED'
  | 'OVERDUE'
  | 'MAINTENANCE'
  | 'REPAIR'
  | 'UNAVAILABLE';

export type VehicleCategory = 'SUV' | 'Sedan' | 'Crossover' | 'Executive';

export type OwnershipType = 'BUSINESS_OWNED' | 'EXTERNAL_OWNER' | 'FINANCED';

export type BookingStatus = 'ENQUIRY' | 'CONFIRMED' | 'CANCELLED' | 'CONVERTED';

export type LeaseStatus =
  | 'ACTIVE'
  | 'OVERDUE'
  | 'RETURNED_PENDING_INSPECTION'
  | 'COMPLETED';

export type PaymentMethod = 'MPESA_PAYBILL' | 'BANK_TRANSFER';

export type PaymentVerificationStatus =
  | 'RECORDED_UNVERIFIED'
  | 'VERIFIED'
  | 'FLAGGED'
  | 'REVERSED';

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

export interface AuthenticatedUser {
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
