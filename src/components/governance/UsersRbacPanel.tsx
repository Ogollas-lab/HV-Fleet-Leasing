import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
  UserX,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import type { AuthUser, PermissionKey, UserRole } from '../../types';
import { formatDateTime, hasPerm, humanizeCode } from '../../utils/format';
import { StatusBadge } from '../StatusBadge';
import { Modal } from '../Modal';

export interface ManagedUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: number;
  must_change_password?: boolean;
  session_version?: number;
  last_login_at: string | null;
  created_by_name?: string | null;
  effectivePermissions: PermissionKey[];
  hasCustomPermissions: boolean;
}

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  group: 'OPERATIONS' | 'CONFIDENTIAL_FINANCE' | 'GOVERNANCE';
  description: string;
  sensitive: boolean;
}

export interface RbacMetadata {
  rolePermissions: Record<UserRole, PermissionKey[]>;
  permissionCatalog: PermissionDefinition[];
  demoToolsEnabled?: boolean;
}

interface UsersRbacPanelProps {
  currentUser: AuthUser;
  users: ManagedUser[];
  rbacData: RbacMetadata | null;
  onRefresh: () => Promise<void>;
  variant?: 'staff' | 'governance';
  readOnly?: boolean;
}

const PAGE_SIZE = 10;

const GROUP_LABELS: Record<PermissionDefinition['group'], string> = {
  OPERATIONS: 'Fleet & Operations',
  CONFIDENTIAL_FINANCE: 'Confidential Financial & Owner Data',
  GOVERNANCE: 'Security, Governance & Audit Controls',
};

function roleDisplayLabel(role: UserRole): string {
  if (role === 'ADMIN') return 'Administrator';
  if (role === 'EMPLOYEE') return 'Employee';
  return humanizeCode(role);
}

export function UsersRbacPanel({
  currentUser,
  users,
  rbacData,
  onRefresh,
  variant = 'governance',
  readOnly = false,
}: UsersRbacPanelProps) {
  const isStaffView = variant === 'staff';
  const canManageUsers =
    !readOnly &&
    (currentUser.role === 'PLATFORM_DEVELOPER'
      ? currentUser.supportSession?.mode === 'FULL_TROUBLESHOOTING'
      : currentUser.role === 'ADMIN' && hasPerm(currentUser, 'manage_users'));
  const canInspectDirectory =
    currentUser.role === 'PLATFORM_DEVELOPER'
      ? Boolean(currentUser.supportSession)
      : currentUser.role === 'ADMIN' && hasPerm(currentUser, 'manage_users');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [issuedTempSecret, setIssuedTempSecret] = useState<{ username: string; password: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Search, filters & pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'EMPLOYEE' | 'ADMIN'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [page, setPage] = useState(1);

  // Create staff modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [uName, setUName] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uRole, setURole] = useState<'EMPLOYEE' | 'ADMIN'>('EMPLOYEE');
  const [uGenerateTemp, setUGenerateTemp] = useState(true);
  const [uPassword, setUPassword] = useState('');
  const [uCustomMode, setUCustomMode] = useState(false);
  const [uPerms, setUPerms] = useState<PermissionKey[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Edit / Change Role modal state
  const [editTarget, setEditTarget] = useState<ManagedUser | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<'EMPLOYEE' | 'ADMIN'>('EMPLOYEE');
  const [editRoleConfirmed, setEditRoleConfirmed] = useState(false);
  const [editUseCustom, setEditUseCustom] = useState(false);
  const [editPerms, setEditPerms] = useState<PermissionKey[]>([]);
  const [editError, setEditError] = useState<string | null>(null);

  // Reset password confirmation modal state
  const [resetTarget, setResetTarget] = useState<ManagedUser | null>(null);
  const [resetGenerateTemp, setResetGenerateTemp] = useState(true);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);

  // Activate / Deactivate confirmation modal state
  const [statusTarget, setStatusTarget] = useState<ManagedUser | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [matrixFilter, setMatrixFilter] = useState<'ALL' | PermissionDefinition['group']>('ALL');

  const activeAdminCount = useMemo(
    () => users.filter((u) => u.role === 'ADMIN' && u.is_active === 1).length,
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (statusFilter === 'ACTIVE' && u.is_active !== 1) return false;
      if (statusFilter === 'INACTIVE' && u.is_active === 1) return false;
      if (q) {
        return (
          u.full_name.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedUsers = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredUsers.slice(start, start + PAGE_SIZE);
  }, [filteredUsers, safePage]);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, roleFilter, statusFilter]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const roleDefaults = (role: UserRole): PermissionKey[] => {
    return rbacData?.rolePermissions?.[role] ? [...rbacData.rolePermissions[role]] : [];
  };

  const isLastActiveAdmin = (u: ManagedUser): boolean => {
    return u.role === 'ADMIN' && u.is_active === 1 && activeAdminCount <= 1;
  };

  const openCreateModal = () => {
    setCreateError(null);
    setUName('');
    setUFullName('');
    setUEmail('');
    setURole('EMPLOYEE');
    setUGenerateTemp(true);
    setUPassword('');
    setUCustomMode(false);
    setUPerms(roleDefaults('EMPLOYEE'));
    setCreateOpen(true);
  };

  const openEditModal = (u: ManagedUser) => {
    setEditError(null);
    setEditTarget(u);
    setEditFullName(u.full_name);
    setEditEmail(u.email);
    setEditRole(u.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE');
    setEditRoleConfirmed(false);
    setEditUseCustom(u.hasCustomPermissions);
    setEditPerms(u.hasCustomPermissions ? [...u.effectivePermissions] : roleDefaults(u.role));
  };

  const openResetModal = (u: ManagedUser) => {
    setResetError(null);
    setResetGenerateTemp(true);
    setResetPasswordInput('');
    setResetTarget(u);
  };

  const openStatusModal = (u: ManagedUser) => {
    setStatusError(null);
    setStatusTarget(u);
  };

  const handleConfirmToggleActive = async () => {
    if (!statusTarget) return;
    setStatusError(null);
    setFeedback(null);
    setSaving(true);
    const willActivate = statusTarget.is_active !== 1;
    try {
      await apiRequest(`/users/${statusTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: willActivate }),
      });
      const targetName = statusTarget.full_name;
      setStatusTarget(null);
      setFeedback({
        type: 'ok',
        text: willActivate
          ? `${targetName} has been reactivated and can now sign in.`
          : `${targetName} has been deactivated. All active sessions were invalidated and historical records remain preserved.`,
      });
      await onRefresh();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to update staff status.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    setFeedback(null);
    setIssuedTempSecret(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; temporaryPassword?: string }>(
        `/users/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify(
            resetGenerateTemp
              ? { generateTemporaryPassword: true }
              : { newPassword: resetPasswordInput }
          ),
        }
      );
      const targetUser = resetTarget.username;
      setResetTarget(null);
      if (res.temporaryPassword) {
        setIssuedTempSecret({ username: targetUser, password: res.temporaryPassword });
        setCopiedSecret(false);
      }
      setFeedback({
        type: 'ok',
        text: `Password reset for @${targetUser}. Existing sessions have been revoked and password change is required on next login.`,
      });
      await onRefresh();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeSessions = async (target: ManagedUser) => {
    setFeedback(null);
    setSaving(true);
    try {
      await apiRequest(`/users/${target.id}/revoke-sessions`, { method: 'POST' });
      setEditTarget(null);
      setFeedback({
        type: 'ok',
        text: `Force-revoked all active sessions for @${target.username}. They must sign in again.`,
      });
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to revoke user sessions.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setIssuedTempSecret(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ id: number; temporaryPassword?: string }>('/users', {
        method: 'POST',
        body: JSON.stringify({
          username: uName,
          fullName: uFullName,
          email: uEmail,
          role: uRole,
          generateTemporaryPassword: uGenerateTemp,
          ...(uGenerateTemp ? {} : { password: uPassword }),
          permissions: uCustomMode ? uPerms : null,
        }),
      });
      setCreateOpen(false);
      const cleanU = uName.trim().toLowerCase();
      if (res.temporaryPassword) {
        setIssuedTempSecret({ username: cleanU, password: res.temporaryPassword });
        setCopiedSecret(false);
      }
      setFeedback({
        type: 'ok',
        text: `Created staff account @${cleanU} (${roleDisplayLabel(uRole)}). Password change is required on first login.`,
      });
      await onRefresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create staff member.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const roleChanged = editRole !== editTarget.role;
    if (roleChanged && !editRoleConfirmed) {
      setEditError('Please confirm the role change before saving.');
      return;
    }
    setEditError(null);
    setSaving(true);
    try {
      await apiRequest(`/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editFullName,
          email: editEmail,
          role: editRole,
          permissions: editUseCustom ? editPerms : null,
        }),
      });
      const updatedUsername = editTarget.username;
      setEditTarget(null);
      setFeedback({
        type: 'ok',
        text: roleChanged
          ? `Changed role for @${updatedUsername} to ${roleDisplayLabel(editRole)}, refreshed active sessions, and logged in audit trail.`
          : `Updated staff details and access for @${updatedUsername} in the audit log.`,
      });
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update staff role and access.');
    } finally {
      setSaving(false);
    }
  };

  const togglePermInList = (list: PermissionKey[], key: PermissionKey): PermissionKey[] => {
    return list.includes(key) ? list.filter((p) => p !== key) : [...list, key];
  };

  const copySecret = () => {
    if (!issuedTempSecret || typeof navigator === 'undefined') return;
    void navigator.clipboard?.writeText(issuedTempSecret.password);
    setCopiedSecret(true);
  };

  const clearFilters = () => {
    setSearchQuery('');
    setRoleFilter('ALL');
    setStatusFilter('ALL');
  };

  const catalog = rbacData?.permissionCatalog || [];
  const filteredCatalog = matrixFilter === 'ALL' ? catalog : catalog.filter((p) => p.group === matrixFilter);

  const activeCount = users.filter((u) => u.is_active === 1).length;
  const inactiveCount = users.filter((u) => u.is_active !== 1).length;
  const customOverrideCount = users.filter((u) => u.hasCustomPermissions).length;
  const adminCount = users.filter((u) => u.role === 'ADMIN').length;
  const hasActiveFilters = searchQuery.trim() !== '' || roleFilter !== 'ALL' || statusFilter !== 'ALL';

  const startIndex = filteredUsers.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIndex = Math.min(safePage * PAGE_SIZE, filteredUsers.length);

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`p-3 rounded-md text-xs sm:text-sm border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {issuedTempSecret && (
        <div className="p-3.5 rounded-lg bg-[#111214] text-white border border-[#F59E0B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-semibold text-[#F59E0B] uppercase tracking-wide break-words">
              One-Time Temporary Password for @{issuedTempSecret.username}
            </div>
            <p className="text-xs text-white/75">
              Share securely with the staff member. It will not be shown again, and they will be forced to set a personal password on sign-in.
            </p>
            <code className="inline-block max-w-full break-all mt-1 px-2.5 py-1 rounded bg-black border border-white/15 font-mono-num text-sm text-amber-300 select-all">
              {issuedTempSecret.password}
            </code>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={copySecret}
              className="min-h-[40px] sm:h-9 px-3 rounded bg-[#F59E0B] hover:bg-[#D97706] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>{copiedSecret ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIssuedTempSecret(null)}
              className="min-h-[40px] sm:h-9 px-3 rounded bg-white/10 hover:bg-white/15 text-xs text-white whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {canInspectDirectory ? (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
              <div className="text-xs text-[#6C707A]">{isStaffView ? 'Total Staff' : 'Company Staff Accounts'}</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#111214] mt-0.5">{users.length}</div>
            </div>
            <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
              <div className="text-xs text-[#6C707A]">{isStaffView ? 'Active Staff' : 'Active Access'}</div>
              <div className="text-xl font-display font-bold font-mono-num text-emerald-700 mt-0.5">{activeCount}</div>
            </div>
            <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
              <div className="text-xs text-[#6C707A]">
                {isStaffView ? 'Inactive Staff' : 'Administrators'}
              </div>
              <div
                className={`text-xl font-display font-bold font-mono-num mt-0.5 ${
                  isStaffView ? 'text-[#52555E]' : 'text-[#111214]'
                }`}
              >
                {isStaffView ? inactiveCount : adminCount}
              </div>
            </div>
            <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
              <div className="text-xs text-[#6C707A]">
                {isStaffView ? 'Administrators' : 'Custom Permission Sets'}
              </div>
              <div
                className={`text-xl font-display font-bold font-mono-num mt-0.5 ${
                  isStaffView ? 'text-[#111214]' : 'text-[#D97706]'
                }`}
              >
                {isStaffView ? adminCount : customOverrideCount}
              </div>
            </div>
          </div>

          {/* Toolbar: Search, Filters & Add Staff */}
          <div className="bg-white border border-[#E3E1DC] rounded-md p-3 space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-[#6C707A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search staff by name, username, or email..."
                    aria-label="Search staff accounts"
                    className="w-full min-h-[40px] sm:h-9 pl-9 pr-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm bg-[#F4F3F0]/60 focus:bg-white focus:border-[#D97706] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                  <select
                    aria-label="Filter by role"
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'EMPLOYEE' | 'ADMIN')}
                    className="min-h-[40px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-xs bg-white text-[#18191D] min-w-0 w-full sm:w-auto"
                  >
                    <option value="ALL">All Roles</option>
                    <option value="EMPLOYEE">Employee</option>
                    <option value="ADMIN">Administrator</option>
                  </select>

                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                    className="min-h-[40px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-xs bg-white text-[#18191D] min-w-0 w-full sm:w-auto"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="min-h-[40px] sm:h-9 px-3 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E] hover:bg-[#F4F3F0] whitespace-nowrap shrink-0"
                  >
                    Reset Filters
                  </button>
                )}
                {canManageUsers && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="w-full sm:w-auto min-h-[40px] sm:h-9 px-3.5 bg-[#111214] hover:bg-[#23262B] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                    <span>{isStaffView ? 'Add Staff Member' : 'Add Staff Account'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Empty State */}
          {filteredUsers.length === 0 ? (
            <div className="bg-white border border-[#E3E1DC] rounded-md p-6 text-center space-y-2.5">
              <p className="text-sm font-medium text-[#111214]">
                {users.length === 0
                  ? 'No company staff accounts have been added yet.'
                  : 'No staff accounts match your current search or filter criteria.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="min-h-[38px] px-3.5 rounded-md border border-[#E3E1DC] bg-[#F4F3F0] hover:bg-[#E3E1DC]/70 text-xs font-semibold text-[#111214]"
                >
                  Clear Search &amp; Filters
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden space-y-2.5">
                {paginatedUsers.map((u) => {
                  const selfAccount = u.id === currentUser.id;
                  const lastAdminProtected = isLastActiveAdmin(u);
                  return (
                    <div key={u.id} className="bg-white border border-[#E3E1DC] rounded-md p-3.5 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#111214] text-sm break-words">{u.full_name}</div>
                          <div className="font-mono-num text-[#6C707A] break-all">@{u.username}</div>
                          <div className="text-[#52555E] break-all mt-0.5">{u.email}</div>
                          {u.must_change_password && (
                            <div className="mt-1 text-[11px] font-medium text-amber-800">
                              Temporary password pending change
                            </div>
                          )}
                        </div>
                        <div className="shrink-0">
                          <StatusBadge
                            status={u.is_active === 1 ? 'AVAILABLE' : 'UNAVAILABLE'}
                            label={u.is_active === 1 ? 'Active' : 'Inactive'}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E3E1DC] text-[#52555E]">
                        <div>
                          <span className="font-semibold text-[#18191D]">{roleDisplayLabel(u.role)}</span>
                          {!isStaffView && (
                            <span className="font-mono-num text-[#6C707A]">
                              {' '}
                              · {u.effectivePermissions.length} perms ({u.hasCustomPermissions ? 'Custom' : 'Default'})
                            </span>
                          )}
                        </div>
                        <span className="font-mono-num text-[#6C707A]">
                          {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never logged in'}
                        </span>
                      </div>

                      {canManageUsers && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            className="min-h-[40px] px-2 border border-[#E3E1DC] rounded font-medium text-[#111214] bg-[#F4F3F0] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                            <span>Change Role</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openResetModal(u)}
                            className="min-h-[40px] px-2 border border-[#E3E1DC] rounded font-medium text-[#111214] bg-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                            <span>Reset Password</span>
                          </button>
                          <button
                            type="button"
                            disabled={selfAccount || lastAdminProtected}
                            onClick={() => openStatusModal(u)}
                            title={
                              selfAccount
                                ? 'You cannot deactivate your own active account.'
                                : lastAdminProtected
                                ? 'Cannot deactivate the last active Administrator.'
                                : undefined
                            }
                            className="col-span-2 min-h-[40px] px-2 border border-[#E3E1DC] rounded font-medium text-[#111214] bg-white disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            {u.is_active === 1 ? (
                              <>
                                <UserX className="w-3.5 h-3.5 text-[#52555E] shrink-0" />
                                <span>Deactivate Staff</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>Reactivate Staff</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block bg-white border border-[#E3E1DC] rounded-md overflow-x-auto">
                <table className="w-full min-w-[840px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E3E1DC] bg-[#F4F3F0] font-semibold text-[#52555E]">
                      <th className="py-2.5 px-3.5">Employee</th>
                      <th className="py-2.5 px-3.5">Username</th>
                      <th className="py-2.5 px-3.5">Email</th>
                      <th className="py-2.5 px-3.5">Role</th>
                      <th className="py-2.5 px-3.5">Status</th>
                      <th className="py-2.5 px-3.5">Last Login</th>
                      <th className="py-2.5 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E1DC]">
                    {paginatedUsers.map((u) => {
                      const selfAccount = u.id === currentUser.id;
                      const lastAdminProtected = isLastActiveAdmin(u);
                      return (
                        <tr key={u.id} className="hover:bg-[#F4F3F0]/60">
                          <td className="py-2.5 px-3.5">
                            <div className="font-semibold text-[#111214]">{u.full_name}</div>
                            {u.must_change_password && (
                              <div className="text-[11px] font-medium text-amber-800 mt-0.5">
                                Temp password change required
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 font-mono-num text-[#18191D] whitespace-nowrap">
                            @{u.username}
                          </td>
                          <td className="py-2.5 px-3.5 text-[#52555E] max-w-[220px] truncate">{u.email}</td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <span className="font-medium text-[#18191D]">{roleDisplayLabel(u.role)}</span>
                            {u.hasCustomPermissions && (
                              <span className="ml-1.5 text-[11px] text-[#D97706] font-medium">· Custom</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <StatusBadge
                              status={u.is_active === 1 ? 'AVAILABLE' : 'UNAVAILABLE'}
                              label={u.is_active === 1 ? 'Active' : 'Inactive'}
                            />
                          </td>
                          <td className="py-2.5 px-3.5 font-mono-num text-[#6C707A] whitespace-nowrap">
                            {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never'}
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            {canManageUsers ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(u)}
                                  className="h-8 px-2.5 border border-[#E3E1DC] hover:border-[#D97706] rounded text-xs font-medium text-[#111214] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <SlidersHorizontal className="w-3 h-3 text-[#D97706]" />
                                  <span>{isStaffView ? 'Change Role' : 'Edit'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openResetModal(u)}
                                  className="h-8 px-2.5 border border-[#E3E1DC] hover:border-[#D97706] rounded text-xs font-medium text-[#111214] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <KeyRound className="w-3 h-3 text-[#D97706]" />
                                  <span>Reset Password</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={selfAccount || lastAdminProtected}
                                  onClick={() => openStatusModal(u)}
                                  title={
                                    selfAccount
                                      ? 'You cannot deactivate your own active account.'
                                      : lastAdminProtected
                                      ? 'Cannot deactivate the last active Administrator.'
                                      : undefined
                                  }
                                  className="h-8 px-2.5 border border-[#E3E1DC] hover:bg-[#F4F3F0] disabled:opacity-45 rounded text-xs font-medium text-[#111214] whitespace-nowrap shrink-0"
                                >
                                  {u.is_active === 1 ? 'Deactivate' : 'Reactivate'}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#6C707A]">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#6C707A] px-1">
                <div className="font-mono-num">
                  Showing {startIndex}–{endIndex} of {filteredUsers.length} staff accounts
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] px-2.5 rounded border border-[#E3E1DC] bg-white text-[#111214] font-medium disabled:opacity-45 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Previous</span>
                    </button>
                    <span className="px-2 font-mono-num text-[#111214] font-medium">
                      Page {safePage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[34px] px-2.5 rounded border border-[#E3E1DC] bg-white text-[#111214] font-medium disabled:opacity-45 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <div className="bg-white border border-[#E3E1DC] rounded-md p-3.5 flex items-start gap-2.5 text-xs text-[#52555E]">
          <Lock className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#111214]">Restricted Staff Directory</div>
            <p className="mt-0.5">
              Staff account creation, role assignments, password resets, and status management require Administrator privileges (or an active Platform Developer Support Session).
            </p>
          </div>
        </div>
      )}

      {/* Role-Based Access Control Baseline Matrix (shown in Governance & Audit view) */}
      {!isStaffView && rbacData && (
        <div className="bg-white border border-[#E3E1DC] rounded-md overflow-hidden">
          <div className="p-3.5 border-b border-[#E3E1DC] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111214]">Role-Based Access Control (RBAC) Matrix</h3>
              <p className="text-xs text-[#6C707A]">
                Default permission boundaries enforced by backend security middleware across all API routes.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#F4F3F0] p-1 rounded-md border border-[#E3E1DC] overflow-x-auto no-scrollbar max-w-full">
              {(
                [
                  ['ALL', 'All Scopes'],
                  ['OPERATIONS', 'Operations'],
                  ['CONFIDENTIAL_FINANCE', 'Confidential Finance'],
                  ['GOVERNANCE', 'Governance'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMatrixFilter(key)}
                  className={`min-h-[34px] sm:min-h-0 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    matrixFilter === key ? 'bg-white text-[#111214] border border-[#E3E1DC]' : 'text-[#52555E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="md:hidden divide-y divide-[#E3E1DC] text-xs">
            {filteredCatalog.map((perm) => {
              const hasAdmin = rbacData.rolePermissions.ADMIN?.includes(perm.key);
              const hasEmp = rbacData.rolePermissions.EMPLOYEE?.includes(perm.key);
              const hasDev = rbacData.rolePermissions.PLATFORM_DEVELOPER?.includes(perm.key);
              return (
                <div key={perm.key} className="p-3.5 space-y-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#111214] break-words">{perm.label}</div>
                    <div className="text-[11px] text-[#6C707A] break-words mt-0.5">
                      <span className="font-mono-num break-all">{perm.key}</span> · {perm.description}
                    </div>
                    <div className="text-[11px] font-medium text-[#52555E] mt-1">
                      Scope: {perm.sensitive ? 'Confidential / Admin' : GROUP_LABELS[perm.group]}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E3E1DC] text-center">
                    <div>
                      <div className="text-[10px] text-[#6C707A]">Admin</div>
                      <div className={hasAdmin ? 'text-emerald-700 font-semibold mt-0.5' : 'text-[#6C707A] mt-0.5'}>
                        {hasAdmin ? 'Granted' : 'Restricted'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#6C707A]">Employee</div>
                      <div className={hasEmp ? 'text-emerald-700 font-semibold mt-0.5' : 'text-[#6C707A] mt-0.5'}>
                        {hasEmp ? 'Granted' : 'Restricted'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#6C707A]">Platform Dev</div>
                      <div className={hasDev ? 'text-emerald-700 font-semibold mt-0.5' : 'text-[#6C707A] mt-0.5'}>
                        {hasDev ? 'Granted' : 'Restricted'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E3E1DC] bg-[#F4F3F0] font-semibold text-[#52555E]">
                  <th className="py-2 px-3.5">Permission</th>
                  <th className="py-2 px-3.5">Scope</th>
                  <th className="py-2 px-3.5 text-center">Admin</th>
                  <th className="py-2 px-3.5 text-center">Employee</th>
                  <th className="py-2 px-3.5 text-center">Platform Dev</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E1DC]">
                {filteredCatalog.map((perm) => {
                  const hasAdmin = rbacData.rolePermissions.ADMIN?.includes(perm.key);
                  const hasEmp = rbacData.rolePermissions.EMPLOYEE?.includes(perm.key);
                  const hasDev = rbacData.rolePermissions.PLATFORM_DEVELOPER?.includes(perm.key);
                  return (
                    <tr key={perm.key} className="hover:bg-[#F4F3F0]/50">
                      <td className="py-2 px-3.5">
                        <div className="font-semibold text-[#111214]">{perm.label}</div>
                        <div className="text-[11px] text-[#6C707A]">
                          <span className="font-mono-num">{perm.key}</span> · {perm.description}
                        </div>
                      </td>
                      <td className="py-2 px-3.5 text-[#52555E] whitespace-nowrap">
                        {perm.sensitive ? 'Confidential / Admin' : GROUP_LABELS[perm.group]}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasAdmin ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#6C707A]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasEmp ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#6C707A]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasDev ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#6C707A]">Restricted</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Staff Member Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Staff Member"
        subtitle="New staff accounts require a personal password update upon first sign-in."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          {createError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{createError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="nu-full" className="block text-sm font-medium text-[#18191D] mb-1">
                Full Name *
              </label>
              <input
                id="nu-full"
                required
                value={uFullName}
                onChange={(e) => setUFullName(e.target.value)}
                className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="nu-user" className="block text-sm font-medium text-[#18191D] mb-1">
                Username *
              </label>
              <input
                id="nu-user"
                required
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="nu-email" className="block text-sm font-medium text-[#18191D] mb-1">
                Email Address *
              </label>
              <input
                id="nu-email"
                type="email"
                required
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="nu-role" className="block text-sm font-medium text-[#18191D] mb-1">
                Role *
              </label>
              <select
                id="nu-role"
                value={uRole}
                onChange={(e) => {
                  const nextRole = e.target.value as 'EMPLOYEE' | 'ADMIN';
                  setURole(nextRole);
                  if (!uCustomMode) {
                    setUPerms(roleDefaults(nextRole));
                  }
                }}
                className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="EMPLOYEE">Operations Employee</option>
                <option value="ADMIN">Administrator (Full Access)</option>
              </select>
            </div>
            <div className="sm:col-span-2 space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#111214] cursor-pointer">
                <input
                  type="checkbox"
                  checked={uGenerateTemp}
                  onChange={(e) => setUGenerateTemp(e.target.checked)}
                  className="rounded border-[#E3E1DC]"
                />
                <span>Auto-generate strong one-time temporary password (Recommended)</span>
              </label>

              {!uGenerateTemp && (
                <div>
                  <label htmlFor="nu-pwd" className="block text-sm font-medium text-[#18191D] mb-1">
                    Initial Temporary Password (min 10 chars, upper, lower, digit, symbol) *
                  </label>
                  <input
                    id="nu-pwd"
                    type="password"
                    minLength={10}
                    required
                    value={uPassword}
                    onChange={(e) => setUPassword(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-[#E3E1DC] pt-3 space-y-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#111214] cursor-pointer">
              <input
                type="checkbox"
                checked={uCustomMode}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setUCustomMode(checked);
                  if (checked && uPerms.length === 0) {
                    setUPerms(roleDefaults(uRole));
                  }
                }}
                className="rounded border-[#E3E1DC]"
              />
              <span>Customize granular permissions instead of standard role defaults</span>
            </label>

            {uCustomMode && (
              <div className="max-h-60 overflow-y-auto border border-[#E3E1DC] rounded-md p-3 space-y-3 bg-[#F4F3F0]">
                {(['OPERATIONS', 'CONFIDENTIAL_FINANCE', 'GOVERNANCE'] as const).map((group) => (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#52555E] uppercase">{GROUP_LABELS[group]}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {catalog
                        .filter((p) => p.group === group)
                        .map((perm) => (
                          <label
                            key={perm.key}
                            className="flex items-start gap-2 p-2 rounded bg-white border border-[#E3E1DC] text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={uPerms.includes(perm.key)}
                              onChange={() => setUPerms((prev) => togglePermInList(prev, perm.key))}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-medium text-[#111214]">{perm.label}</div>
                              <div className="text-[11px] text-[#6C707A] font-mono-num">{perm.key}</div>
                            </div>
                          </label>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-11 px-5 bg-[#D97706] hover:bg-[#B45309] text-white rounded-md text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Creating...' : 'Create Staff Member'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Change Role & Access Confirmation Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Change Role & Access: ${editTarget.full_name}` : 'Change Staff Role'}
        subtitle="Role updates immediately refresh permissions, revoke stale sessions, and write an immutable audit entry."
        maxWidthClass="max-w-2xl"
      >
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {editError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{editError}</div>
            )}

            <div className="bg-[#F4F3F0] border border-[#E3E1DC] rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-[#6C707A]">Current Role: </span>
                <strong className="text-[#111214]">{roleDisplayLabel(editTarget.role)}</strong>
                <span className="text-[#6C707A]"> · Account: </span>
                <span className="font-mono-num text-[#111214]">@{editTarget.username}</span>
              </div>
              {editTarget.id !== currentUser.id && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRevokeSessions(editTarget)}
                  className="px-2.5 py-1 rounded border border-[#E3E1DC] bg-white hover:bg-[#E3E1DC]/50 text-[#111214] font-medium whitespace-nowrap"
                >
                  Force Revoke Sessions
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="eu-full" className="block text-sm font-medium text-[#18191D] mb-1">
                  Full Name *
                </label>
                <input
                  id="eu-full"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label htmlFor="eu-email" className="block text-sm font-medium text-[#18191D] mb-1">
                  Email Address *
                </label>
                <input
                  id="eu-email"
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="eu-role" className="block text-sm font-medium text-[#18191D] mb-1">
                  Assigned Company Role *
                </label>
                <select
                  id="eu-role"
                  value={editRole}
                  disabled={editTarget.id === currentUser.id || isLastActiveAdmin(editTarget)}
                  onChange={(e) => {
                    const nextRole = e.target.value as 'EMPLOYEE' | 'ADMIN';
                    setEditRole(nextRole);
                    setEditRoleConfirmed(false);
                    if (!editUseCustom) {
                      setEditPerms(roleDefaults(nextRole));
                    }
                  }}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm bg-white disabled:bg-[#F4F3F0]"
                >
                  <option value="EMPLOYEE">Operations Employee</option>
                  <option value="ADMIN">Administrator (Full Access)</option>
                </select>
                {editTarget.id === currentUser.id && (
                  <p className="text-[11px] text-[#6C707A] mt-1">
                    You cannot downgrade your own active Administrator role.
                  </p>
                )}
                {editTarget.id !== currentUser.id && isLastActiveAdmin(editTarget) && (
                  <p className="text-[11px] text-amber-800 mt-1">
                    This is the last active Administrator account and cannot be downgraded until another active Administrator exists.
                  </p>
                )}
              </div>
            </div>

            {editRole !== editTarget.role && (
              <div className="p-3 rounded-md bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Confirm Role Change: {roleDisplayLabel(editTarget.role)} &rarr; {roleDisplayLabel(editRole)}
                    </div>
                    <p className="mt-0.5 text-amber-900">
                      This will update the staff member&apos;s permissions immediately, invalidate stale sessions, and log the change in the audit trail.
                    </p>
                  </div>
                </div>
                <label className="flex items-center gap-2 font-semibold cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={editRoleConfirmed}
                    onChange={(e) => setEditRoleConfirmed(e.target.checked)}
                    className="rounded border-amber-400"
                  />
                  <span>
                    I confirm changing @{editTarget.username} from {roleDisplayLabel(editTarget.role)} to{' '}
                    {roleDisplayLabel(editRole)}.
                  </span>
                </label>
              </div>
            )}

            <div className="border-t border-[#E3E1DC] pt-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-[#111214] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editUseCustom}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setEditUseCustom(checked);
                      if (!checked) {
                        setEditPerms(roleDefaults(editRole));
                      }
                    }}
                  />
                  <span>Customize granular permissions instead of role defaults</span>
                </label>
                {editUseCustom && (
                  <button
                    type="button"
                    onClick={() => setEditPerms(roleDefaults(editRole))}
                    className="text-xs font-medium text-[#D97706] hover:underline"
                  >
                    Load {roleDisplayLabel(editRole)} Defaults
                  </button>
                )}
              </div>

              {editUseCustom && (
                <div className="max-h-56 overflow-y-auto border border-[#E3E1DC] rounded-md p-3 space-y-3 bg-[#F4F3F0]">
                  {(['OPERATIONS', 'CONFIDENTIAL_FINANCE', 'GOVERNANCE'] as const).map((group) => (
                    <div key={group} className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#52555E] uppercase">{GROUP_LABELS[group]}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {catalog
                          .filter((p) => p.group === group)
                          .map((perm) => {
                            const lockSelfManageUsers =
                              editTarget.id === currentUser.id && perm.key === 'manage_users';
                            return (
                              <label
                                key={perm.key}
                                className={`flex items-start gap-2 p-2 rounded bg-white border border-[#E3E1DC] text-xs ${
                                  !lockSelfManageUsers ? 'cursor-pointer' : 'opacity-75'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={lockSelfManageUsers}
                                  checked={editPerms.includes(perm.key)}
                                  onChange={() => setEditPerms((prev) => togglePermInList(prev, perm.key))}
                                  className="mt-0.5"
                                />
                                <div>
                                  <div className="font-medium text-[#111214]">
                                    {perm.label}
                                    {perm.sensitive && (
                                      <span className="ml-1 text-[10px] font-semibold text-[#D97706]">· Restricted</span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#6C707A] font-mono-num">{perm.key}</div>
                                </div>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || (editRole !== editTarget.role && !editRoleConfirmed)}
                className="h-11 px-5 bg-[#D97706] hover:bg-[#B45309] text-white rounded-md text-sm font-semibold disabled:opacity-50"
              >
                {saving
                  ? 'Saving...'
                  : editRole !== editTarget.role
                  ? 'Confirm Role Change'
                  : 'Save Staff Access'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reset Password Confirmation Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Confirm Password Reset: ${resetTarget.full_name}` : 'Reset Staff Password'}
        subtitle="Revokes all active sessions and requires a new personal password on next sign-in."
        maxWidthClass="max-w-lg"
      >
        {resetTarget && (
          <form onSubmit={handleConfirmResetPassword} className="space-y-4">
            {resetError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{resetError}</div>
            )}

            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">
                  Resetting password for @{resetTarget.username} ({roleDisplayLabel(resetTarget.role)})
                </div>
                <p>
                  Existing active sessions for this staff member will be signed out immediately, and they will be prompted to set a personal password on their next login.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#111214] cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetGenerateTemp}
                  onChange={(e) => setResetGenerateTemp(e.target.checked)}
                  className="rounded border-[#E3E1DC]"
                />
                <span>Auto-generate a strong one-time temporary password (Recommended)</span>
              </label>

              {!resetGenerateTemp && (
                <div>
                  <label htmlFor="rst-pwd" className="block text-sm font-medium text-[#18191D] mb-1">
                    Assign Temporary Password *
                  </label>
                  <input
                    id="rst-pwd"
                    type="password"
                    required
                    minLength={10}
                    value={resetPasswordInput}
                    onChange={(e) => setResetPasswordInput(e.target.value)}
                    placeholder="Min 10 chars, upper, lower, digit & symbol"
                    className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-11 px-5 bg-[#111214] hover:bg-[#23262B] text-white rounded-md text-sm font-semibold disabled:opacity-60"
              >
                {saving ? 'Resetting...' : 'Confirm Password Reset'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Activate / Deactivate Staff Confirmation Modal */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        title={
          statusTarget
            ? statusTarget.is_active === 1
              ? `Deactivate Staff Account: ${statusTarget.full_name}`
              : `Reactivate Staff Account: ${statusTarget.full_name}`
            : 'Update Staff Status'
        }
        subtitle="Account status changes are enforced immediately and recorded in the audit log."
        maxWidthClass="max-w-lg"
      >
        {statusTarget && (
          <div className="space-y-4">
            {statusError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{statusError}</div>
            )}

            <div className="p-3.5 rounded-md bg-[#F4F3F0] border border-[#E3E1DC] text-xs space-y-1.5 text-[#18191D]">
              <div>
                <span className="text-[#6C707A]">Staff Member: </span>
                <strong>{statusTarget.full_name}</strong> (@{statusTarget.username})
              </div>
              <div>
                <span className="text-[#6C707A]">Role: </span>
                <strong>{roleDisplayLabel(statusTarget.role)}</strong>
              </div>
              <div>
                <span className="text-[#6C707A]">Current Status: </span>
                <strong>{statusTarget.is_active === 1 ? 'Active' : 'Inactive'}</strong>
              </div>
            </div>

            {statusTarget.is_active === 1 ? (
              <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Deactivating this account blocks all future logins and immediately ends any active sessions for @{statusTarget.username}. All historical bookings, leases, payments, and audit trail records created by this staff member remain intact.
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 flex items-start gap-2">
                <UserCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Reactivating this account restores sign-in access for @{statusTarget.username} using their assigned {roleDisplayLabel(statusTarget.role)} permissions.
                </p>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmToggleActive()}
                className={`h-11 px-5 rounded-md text-sm font-semibold text-white disabled:opacity-60 ${
                  statusTarget.is_active === 1
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {saving
                  ? 'Updating...'
                  : statusTarget.is_active === 1
                  ? 'Confirm Deactivation'
                  : 'Confirm Reactivation'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
