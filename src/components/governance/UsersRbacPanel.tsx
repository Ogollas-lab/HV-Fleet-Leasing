import { useState } from 'react';
import { Check, Lock, Plus, SlidersHorizontal } from 'lucide-react';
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
  last_login_at: string | null;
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
}

interface UsersRbacPanelProps {
  currentUser: AuthUser;
  users: ManagedUser[];
  rbacData: RbacMetadata | null;
  onRefresh: () => Promise<void>;
}

const GROUP_LABELS: Record<PermissionDefinition['group'], string> = {
  OPERATIONS: 'Fleet & Operations',
  CONFIDENTIAL_FINANCE: 'Confidential Financial & Owner Data',
  GOVERNANCE: 'Security, Governance & Demonstration Data',
};

export function UsersRbacPanel({ currentUser, users, rbacData, onRefresh }: UsersRbacPanelProps) {
  const canManageUsers = hasPerm(currentUser, 'manage_users');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create user modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [uName, setUName] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uRole, setURole] = useState<UserRole>('EMPLOYEE');
  const [uPassword, setUPassword] = useState('');
  const [uCustomMode, setUCustomMode] = useState(false);
  const [uPerms, setUPerms] = useState<PermissionKey[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Edit user & permissions modal state
  const [editTarget, setEditTarget] = useState<ManagedUser | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('EMPLOYEE');
  const [editPassword, setEditPassword] = useState('');
  const [editUseCustom, setEditUseCustom] = useState(false);
  const [editPerms, setEditPerms] = useState<PermissionKey[]>([]);
  const [editError, setEditError] = useState<string | null>(null);

  const [matrixFilter, setMatrixFilter] = useState<'ALL' | PermissionDefinition['group']>('ALL');

  const roleDefaults = (role: UserRole): PermissionKey[] => {
    return rbacData?.rolePermissions[role] ? [...rbacData.rolePermissions[role]] : [];
  };

  const openCreateModal = () => {
    setCreateError(null);
    setUName('');
    setUFullName('');
    setUEmail('');
    setURole('EMPLOYEE');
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
    setEditRole(u.role);
    setEditPassword('');
    setEditUseCustom(u.hasCustomPermissions);
    setEditPerms(u.hasCustomPermissions ? [...u.effectivePermissions] : roleDefaults(u.role));
  };

  const handleToggleActive = async (target: ManagedUser) => {
    setFeedback(null);
    try {
      await apiRequest(`/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: target.is_active !== 1 }),
      });
      setFeedback({
        type: 'ok',
        text: `${target.full_name} has been ${target.is_active === 1 ? 'deactivated' : 'activated'} and logged.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to update user status.' });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setSaving(true);
    try {
      await apiRequest('/users', {
        method: 'POST',
        body: JSON.stringify({
          username: uName,
          fullName: uFullName,
          email: uEmail,
          role: uRole,
          password: uPassword,
          permissions: uCustomMode ? uPerms : null,
        }),
      });
      setCreateOpen(false);
      setFeedback({ type: 'ok', text: `Created user @${uName.trim().toLowerCase()} and recorded audit entry.` });
      await onRefresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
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
          ...(editPassword.trim() ? { newPassword: editPassword } : {}),
        }),
      });
      setEditTarget(null);
      setFeedback({
        type: 'ok',
        text: `Updated role & permissions for @${editTarget.username} in the audit log.`,
      });
      await onRefresh();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update user access.');
    } finally {
      setSaving(false);
    }
  };

  const togglePermInList = (list: PermissionKey[], key: PermissionKey): PermissionKey[] => {
    return list.includes(key) ? list.filter((p) => p !== key) : [...list, key];
  };

  const catalog = rbacData?.permissionCatalog || [];
  const filteredCatalog = matrixFilter === 'ALL' ? catalog : catalog.filter((p) => p.group === matrixFilter);

  const activeCount = users.filter((u) => u.is_active === 1).length;
  const customOverrideCount = users.filter((u) => u.hasCustomPermissions).length;
  const adminCount = users.filter((u) => u.role === 'ADMIN').length;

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

      {canManageUsers ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Staff Accounts</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#172B3A] mt-0.5">{users.length}</div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Active Access</div>
              <div className="text-xl font-display font-bold font-mono-num text-emerald-700 mt-0.5">{activeCount}</div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Administrators</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#172B3A] mt-0.5">{adminCount}</div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Custom Permission Sets</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#B87948] mt-0.5">
                {customOverrideCount}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-semibold text-[#172B3A]">Registered Staff &amp; Role Assignments</h3>
              <p className="text-xs text-[#75818A]">
                Manage accounts, switch roles, reset credentials, or customize granular permissions per user.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              className="h-9 px-3.5 bg-[#172B3A] hover:bg-[#223d52] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Staff Account</span>
            </button>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {users.map((u) => (
              <div key={u.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#172B3A] text-sm truncate">{u.full_name}</div>
                    <div className="font-mono-num text-[#75818A] truncate">
                      @{u.username} · {u.email}
                    </div>
                  </div>
                  <StatusBadge
                    status={u.is_active === 1 ? 'AVAILABLE' : 'UNAVAILABLE'}
                    label={u.is_active === 1 ? 'Active' : 'Deactivated'}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E7E8] text-[#536675]">
                  <div>
                    <span className="font-semibold text-[#202B33]">{humanizeCode(u.role)}</span>
                    <span> · </span>
                    <span className="font-mono-num">
                      {u.effectivePermissions.length} perms ({u.hasCustomPermissions ? 'Custom' : 'Role Default'})
                    </span>
                  </div>
                  <span className="font-mono-num text-[#75818A]">
                    {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never logged in'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(u)}
                    className="flex-1 h-9 border border-[#E2E7E8] rounded font-medium text-[#172B3A] bg-[#F7F8F6] inline-flex items-center justify-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#B87948]" />
                    <span>Edit Access</span>
                  </button>
                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={() => handleToggleActive(u)}
                      className="flex-1 h-9 border border-[#E2E7E8] rounded font-medium text-[#172B3A] bg-white"
                    >
                      {u.is_active === 1 ? 'Deactivate' : 'Activate'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">User</th>
                  <th className="py-2.5 px-3.5">Role</th>
                  <th className="py-2.5 px-3.5">Permission Scope</th>
                  <th className="py-2.5 px-3.5">Last Login</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8]">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5">
                      <div className="font-semibold text-[#172B3A]">{u.full_name}</div>
                      <div className="font-mono-num text-[#75818A]">
                        @{u.username} · {u.email}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 font-medium text-[#202B33] whitespace-nowrap">{humanizeCode(u.role)}</td>
                    <td className="py-2.5 px-3.5 text-[#536675]">
                      <span className="font-mono-num font-semibold text-[#172B3A]">
                        {u.effectivePermissions.length}
                      </span>{' '}
                      permissions ·{' '}
                      <span className={u.hasCustomPermissions ? 'text-[#B87948] font-medium' : 'text-[#75818A]'}>
                        {u.hasCustomPermissions ? 'Custom Override' : 'Role Default'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono-num text-[#75818A] whitespace-nowrap">
                      {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never'}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge
                        status={u.is_active === 1 ? 'AVAILABLE' : 'UNAVAILABLE'}
                        label={u.is_active === 1 ? 'Active' : 'Deactivated'}
                      />
                    </td>
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="h-8 px-3 border border-[#E2E7E8] hover:border-[#B87948] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                      >
                        <SlidersHorizontal className="w-3 h-3 text-[#B87948]" />
                        <span>Edit Access</span>
                      </button>
                      {u.id !== currentUser.id && (
                        <button
                          type="button"
                          onClick={() => handleToggleActive(u)}
                          className="h-8 px-3 border border-[#E2E7E8] hover:bg-[#F7F8F6] rounded text-xs font-medium text-[#172B3A]"
                        >
                          {u.is_active === 1 ? 'Deactivate' : 'Activate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-3.5 flex items-start gap-2.5 text-xs text-[#536675]">
          <Lock className="w-4 h-4 text-[#B87948] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-[#172B3A]">Read-Only Role Matrix Inspection</div>
            <p className="mt-0.5">
              User account creation, role switching, and permission customization require the{' '}
              <span className="font-mono-num font-semibold">manage_users</span> permission (assigned to Administrators). You can audit the system RBAC baseline below.
            </p>
          </div>
        </div>
      )}

      {/* Role-Based Access Control Baseline Matrix */}
      {rbacData && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          <div className="p-3.5 border-b border-[#E2E7E8] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-semibold text-[#172B3A]">Role-Based Access Control (RBAC) Matrix</h3>
              <p className="text-xs text-[#75818A]">
                Default permission boundaries enforced by backend security middleware across all API routes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-[#F7F8F6] p-1 rounded-md border border-[#E2E7E8]">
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
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    matrixFilter === key ? 'bg-white text-[#172B3A] border border-[#E2E7E8]' : 'text-[#536675]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                  <th className="py-2 px-3.5">Permission</th>
                  <th className="py-2 px-3.5">Scope</th>
                  <th className="py-2 px-3.5 text-center">Admin</th>
                  <th className="py-2 px-3.5 text-center">Employee</th>
                  <th className="py-2 px-3.5 text-center">Developer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8]">
                {filteredCatalog.map((perm) => {
                  const hasAdmin = rbacData.rolePermissions.ADMIN.includes(perm.key);
                  const hasEmp = rbacData.rolePermissions.EMPLOYEE.includes(perm.key);
                  const hasDev = rbacData.rolePermissions.DEVELOPER.includes(perm.key);
                  return (
                    <tr key={perm.key} className="hover:bg-[#F7F8F6]/50">
                      <td className="py-2 px-3.5">
                        <div className="font-semibold text-[#172B3A]">{perm.label}</div>
                        <div className="text-[11px] text-[#75818A]">
                          <span className="font-mono-num">{perm.key}</span> · {perm.description}
                        </div>
                      </td>
                      <td className="py-2 px-3.5 text-[#536675] whitespace-nowrap">
                        {perm.sensitive ? 'Confidential / Admin' : GROUP_LABELS[perm.group]}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasAdmin ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#75818A]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasEmp ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#75818A]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2 px-3.5 text-center">
                        {hasDev ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Check className="w-3.5 h-3.5" /> Granted
                          </span>
                        ) : (
                          <span className="text-[#75818A]">Restricted</span>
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

      {/* Create Staff Account Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Staff or Administrator Account"
        subtitle="Passwords are salted and hashed with scrypt on the backend. Creation is recorded in the audit log."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          {createError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{createError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="nu-user" className="block text-sm font-medium text-[#202B33] mb-1">
                Username *
              </label>
              <input
                id="nu-user"
                required
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="nu-role" className="block text-sm font-medium text-[#202B33] mb-1">
                Base Role *
              </label>
              <select
                id="nu-role"
                value={uRole}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setURole(nextRole);
                  if (!uCustomMode) {
                    setUPerms(roleDefaults(nextRole));
                  }
                }}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm bg-white"
              >
                <option value="EMPLOYEE">Operations Employee</option>
                <option value="ADMIN">Administrator (Full Access)</option>
                <option value="DEVELOPER">Developer (Technical &amp; Audit)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="nu-full" className="block text-sm font-medium text-[#202B33] mb-1">
                Full Name *
              </label>
              <input
                id="nu-full"
                required
                value={uFullName}
                onChange={(e) => setUFullName(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
              />
            </div>
            <div>
              <label htmlFor="nu-email" className="block text-sm font-medium text-[#202B33] mb-1">
                Email *
              </label>
              <input
                id="nu-email"
                type="email"
                required
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
              />
            </div>
            <div>
              <label htmlFor="nu-pwd" className="block text-sm font-medium text-[#202B33] mb-1">
                Initial Password (min 8 chars) *
              </label>
              <input
                id="nu-pwd"
                type="password"
                minLength={8}
                required
                value={uPassword}
                onChange={(e) => setUPassword(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
              />
            </div>
          </div>

          <div className="border-t border-[#E2E7E8] pt-3 space-y-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#172B3A] cursor-pointer">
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
                className="rounded border-[#E2E7E8]"
              />
              <span>Customize granular permissions instead of using standard role defaults</span>
            </label>

            {uCustomMode && (
              <div className="max-h-60 overflow-y-auto border border-[#E2E7E8] rounded-md p-3 space-y-3 bg-[#F7F8F6]">
                {(['OPERATIONS', 'CONFIDENTIAL_FINANCE', 'GOVERNANCE'] as const).map((group) => (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#536675] uppercase">{GROUP_LABELS[group]}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {catalog
                        .filter((p) => p.group === group)
                        .map((perm) => (
                          <label
                            key={perm.key}
                            className="flex items-start gap-2 p-2 rounded bg-white border border-[#E2E7E8] text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={uPerms.includes(perm.key)}
                              onChange={() => setUPerms((prev) => togglePermInList(prev, perm.key))}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-medium text-[#172B3A]">{perm.label}</div>
                              <div className="text-[11px] text-[#75818A] font-mono-num">{perm.key}</div>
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
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
            >
              {saving ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit User Role & Granular Permissions Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit Access: @${editTarget.username}` : 'Edit User Access'}
        subtitle="Changes apply immediately on the user's next request and are permanently logged in the audit trail."
        maxWidthClass="max-w-2xl"
      >
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {editError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{editError}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="eu-full" className="block text-sm font-medium text-[#202B33] mb-1">
                  Full Name *
                </label>
                <input
                  id="eu-full"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
                />
              </div>
              <div>
                <label htmlFor="eu-role" className="block text-sm font-medium text-[#202B33] mb-1">
                  Role *
                </label>
                <select
                  id="eu-role"
                  value={editRole}
                  disabled={editTarget.id === currentUser.id}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setEditRole(nextRole);
                    if (!editUseCustom) {
                      setEditPerms(roleDefaults(nextRole));
                    }
                  }}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm bg-white disabled:bg-[#F7F8F6]"
                >
                  <option value="EMPLOYEE">Operations Employee</option>
                  <option value="ADMIN">Administrator (Full Access)</option>
                  <option value="DEVELOPER">Developer (Technical &amp; Audit)</option>
                </select>
              </div>
              <div>
                <label htmlFor="eu-email" className="block text-sm font-medium text-[#202B33] mb-1">
                  Email *
                </label>
                <input
                  id="eu-email"
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
                />
              </div>
              <div>
                <label htmlFor="eu-pwd" className="block text-sm font-medium text-[#202B33] mb-1">
                  Reset Password (optional)
                </label>
                <input
                  id="eu-pwd"
                  type="password"
                  minLength={8}
                  placeholder="Leave blank to keep current"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
                />
              </div>
            </div>

            <div className="border-t border-[#E2E7E8] pt-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-[#172B3A] cursor-pointer">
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
                  <span>Override role defaults with custom permission matrix</span>
                </label>
                {editUseCustom && (
                  <button
                    type="button"
                    onClick={() => setEditPerms(roleDefaults(editRole))}
                    className="text-xs font-medium text-[#B87948] hover:underline"
                  >
                    Load {humanizeCode(editRole)} Defaults
                  </button>
                )}
              </div>

              <div className="max-h-64 overflow-y-auto border border-[#E2E7E8] rounded-md p-3 space-y-3 bg-[#F7F8F6]">
                {(['OPERATIONS', 'CONFIDENTIAL_FINANCE', 'GOVERNANCE'] as const).map((group) => (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#536675] uppercase">{GROUP_LABELS[group]}</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {catalog
                        .filter((p) => p.group === group)
                        .map((perm) => {
                          const effectiveChecked = editUseCustom
                            ? editPerms.includes(perm.key)
                            : roleDefaults(editRole).includes(perm.key);
                          const lockSelfManageUsers =
                            editTarget.id === currentUser.id && perm.key === 'manage_users';
                          return (
                            <label
                              key={perm.key}
                              className={`flex items-start gap-2 p-2 rounded bg-white border border-[#E2E7E8] text-xs ${
                                editUseCustom && !lockSelfManageUsers ? 'cursor-pointer' : 'opacity-75'
                              }`}
                            >
                              <input
                                type="checkbox"
                                disabled={!editUseCustom || lockSelfManageUsers}
                                checked={effectiveChecked}
                                onChange={() => setEditPerms((prev) => togglePermInList(prev, perm.key))}
                                className="mt-0.5"
                              />
                              <div>
                                <div className="font-medium text-[#172B3A]">
                                  {perm.label}
                                  {perm.sensitive && (
                                    <span className="ml-1 text-[10px] font-semibold text-[#B87948]">· Restricted</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#75818A] font-mono-num">{perm.key}</div>
                              </div>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save Role & Permissions'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
