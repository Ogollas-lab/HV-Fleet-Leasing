export type UserRole = 'ADMIN' | 'EMPLOYEE' | 'DEVELOPER';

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
  | 'reset_demo_data';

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

export interface AuthenticatedUser {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  permissions: PermissionKey[];
  hasCustomPermissions?: boolean;
  isActive: boolean;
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
