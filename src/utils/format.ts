import type { AuthUser, PermissionKey, VehicleStatus } from '../types';

export function formatKSh(cents: number | null | undefined): string {
  const value = Math.round(Number(cents || 0) / 100);
  const abs = Math.abs(value).toLocaleString('en-KE');
  return value < 0 ? `-KSh ${abs}` : `KSh ${abs}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatNumber(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString('en-KE');
}

export function hasPerm(user: AuthUser | null, perm: PermissionKey): boolean {
  if (!user) return false;
  return user.permissions.includes(perm);
}

export function hasSensitiveAccess(user: AuthUser | null): boolean {
  if (!user) return false;
  return user.role === 'ADMIN' || (user.role === 'PLATFORM_DEVELOPER' && Boolean(user.supportSession));
}

export function isReadOnlySupport(user: AuthUser | null): boolean {
  if (!user || user.role !== 'PLATFORM_DEVELOPER') return false;
  return !user.supportSession || user.supportSession.mode === 'READ_ONLY';
}

export const VEHICLE_STATUS_LABEL: Record<VehicleStatus, string> = {
  AVAILABLE: 'Available',
  RESERVED: 'Reserved',
  LEASED: 'Currently Leased',
  OVERDUE: 'Overdue',
  MAINTENANCE: 'Under Maintenance',
  REPAIR: 'Under Repair',
  UNAVAILABLE: 'Temporarily Unavailable',
};

export function getStatusStyle(status: string): string {
  switch (status) {
    case 'AVAILABLE':
    case 'VERIFIED':
    case 'COMPLETED':
    case 'PAID':
    case 'RESOLVED':
    case 'APPROVED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'RESERVED':
    case 'CONFIRMED':
    case 'ACTIVE':
    case 'IN_PROGRESS':
    case 'PARTIAL':
    case 'UNDER_REVIEW':
    case 'IN_REVIEW':
    case 'RETURNED_PENDING_INSPECTION':
      return 'bg-sky-50 text-sky-900 border-sky-200';
    case 'MAINTENANCE':
    case 'RECORDED_UNVERIFIED':
    case 'PENDING_CONFIRMATION':
    case 'UPCOMING':
    case 'ENQUIRY':
    case 'DUE':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'OVERDUE':
    case 'REPAIR':
    case 'FLAGGED':
    case 'OPEN':
    case 'REVERSED':
    case 'CANCELLED':
    case 'UNAVAILABLE':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'DEFERRED':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function humanizeCode(code: string): string {
  return code
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
