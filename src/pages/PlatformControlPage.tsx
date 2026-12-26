import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  History,
  KeyRound,
  Lock,
  LogOut,
  MonitorSmartphone,
  Pencil,
  Power,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import type {
  AuthUser,
  OrganisationAccessStatus,
  OrgAccessPublicInfo,
  SupportAccessMode,
  SupportSessionInfo,
} from '../types';
import { formatDateTime, getStatusStyle, humanizeCode } from '../utils/format';
import { Modal } from '../components/Modal';

interface OrgAccessFullRow {
  id: number;
  organisation_name: string;
  access_status: OrganisationAccessStatus;
  billing_status_note: string | null;
  payment_policy_summary: string | null;
  agreed_amount_ksh: number | null;
  payment_due_date: string | null;
  grace_period_days: number;
  grace_period_ends_at: string | null;
  payment_reference: string | null;
  notice_sent_at: string | null;
  suspension_reason: string | null;
  suspended_at: string | null;
  reactivated_at: string | null;
  support_contact_email: string | null;
  support_contact_phone: string | null;
  updated_by_username: string | null;
  updated_at: string;
}

interface OrgAccessHistoryRow {
  id: number;
  previous_status: string | null;
  new_status: string;
  reason: string;
  billing_note: string | null;
  payment_reference: string | null;
  grace_period_days: number | null;
  changed_by_username: string;
  changed_by_role: string;
  created_at: string;
}

interface SupportSessionHistoryRow {
  id: number;
  username_snapshot: string;
  mode: SupportAccessMode;
  reason: string;
  ticket_ref: string | null;
  granted_at: string;
  expires_at: string;
  revoked_at: string | null;
}

interface OrgUserMonitorRow {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: 'ADMIN' | 'EMPLOYEE';
  is_active: number;
  must_change_password: number;
  session_version: number;
  failed_login_attempts: number;
  locked_until: string | null;
  suspended_until: string | null;
  suspension_reason: string | null;
  last_login_at: string | null;
  updated_at: string | null;
  created_at: string;
  created_by_name: string | null;
  active_session_count: number;
  effectivePermissions: string[];
  hasCustomPermissions: boolean;
}

interface ActiveSessionRow {
  id: number;
  user_id: number;
  username: string;
  full_name: string;
  role: 'ADMIN' | 'EMPLOYEE' | 'PLATFORM_DEVELOPER';
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

interface AuditSummaryRow {
  id: number;
  username_snapshot: string | null;
  user_role_snapshot: string | null;
  action: string;
  entity_id?: string | number | null;
  context_note: string | null;
  ip_address: string | null;
  created_at: string;
}

interface PlatformOverviewResponse {
  orgAccess: OrgAccessFullRow;
  publicOrgAccess: OrgAccessPublicInfo;
  accessHistory: OrgAccessHistoryRow[];
  activeSupportSession: SupportSessionInfo | null;
  supportSessionHistory: SupportSessionHistoryRow[];
  orgUsers: OrgUserMonitorRow[];
  activeSessions: ActiveSessionRow[];
  loginHistory: AuditSummaryRow[];
  accountActivity: AuditSummaryRow[];
  diagnostics: {
    databaseEngine: string;
    fallbackFromPostgres: boolean;
    counts: Record<string, number>;
    rlsTablesConfigured: number;
    sessionSecretConfigured: boolean;
    mfaEnabled: boolean;
    environment: string;
  };
}

interface PlatformControlPageProps {
  user: AuthUser;
  onRefreshSession: () => Promise<void>;
  onOrgAccessUpdated: (publicAccess: OrgAccessPublicInfo) => void;
}

function summarizeDevice(ua: string | null): string {
  if (!ua) return 'Browser / API client';
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Chrome\//i.test(ua)) return 'Chrome';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/curl/i.test(ua)) return 'API Client';
  return ua.length > 36 ? `${ua.slice(0, 36)}…` : ua;
}

function getUserStatusBadge(u: OrgUserMonitorRow): { label: string; cls: string } {
  if (u.is_active === 0) {
    return { label: 'Disabled', cls: 'bg-red-50 text-red-700 border-red-200' };
  }
  if (u.suspended_until && new Date(u.suspended_until).getTime() > Date.now()) {
    return { label: 'Suspended', cls: 'bg-orange-50 text-orange-800 border-orange-200' };
  }
  if (u.locked_until && new Date(u.locked_until).getTime() > Date.now()) {
    return { label: 'Locked Out', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { label: 'Active', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
}

export function PlatformControlPage({
  user,
  onRefreshSession,
  onOrgAccessUpdated,
}: PlatformControlPageProps) {
  const [data, setData] = useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // One-time copyable issued credentials banner
  const [issuedCreds, setIssuedCreds] = useState<{
    username: string;
    role: string;
    temporaryPassword: string;
    action: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Account filters
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'ADMIN' | 'EMPLOYEE'>('ALL');
  const [accountSearch, setAccountSearch] = useState('');

  // Create Account Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createUsername, setCreateUsername] = useState('');
  const [createFullName, setCreateFullName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createRole, setCreateRole] = useState<'ADMIN' | 'EMPLOYEE'>('ADMIN');
  const [createAutoTemp, setCreateAutoTemp] = useState(true);
  const [createCustomPwd, setCreateCustomPwd] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  // Edit Account Modal
  const [editTarget, setEditTarget] = useState<OrgUserMonitorRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<'ADMIN' | 'EMPLOYEE'>('ADMIN');
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<OrgUserMonitorRow | null>(null);
  const [resetAutoTemp, setResetAutoTemp] = useState(true);
  const [resetCustomPwd, setResetCustomPwd] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetErr, setResetErr] = useState<string | null>(null);

  // Suspend Modal
  const [suspendTarget, setSuspendTarget] = useState<OrgUserMonitorRow | null>(null);
  const [suspendMode, setSuspendMode] = useState<'preset' | 'custom'>('preset');
  const [suspendHours, setSuspendHours] = useState('24');
  const [suspendUntilDate, setSuspendUntilDate] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendBusy, setSuspendBusy] = useState(false);
  const [suspendErr, setSuspendErr] = useState<string | null>(null);

  // Disable Confirmation Modal
  const [disableTarget, setDisableTarget] = useState<OrgUserMonitorRow | null>(null);
  const [disableReason, setDisableReason] = useState('');
  const [disableBusy, setDisableBusy] = useState(false);

  // Force Logout Confirmation Modal
  const [forceLogoutTarget, setForceLogoutTarget] = useState<OrgUserMonitorRow | null>(null);
  const [forceLogoutReason, setForceLogoutReason] = useState('');
  const [forceLogoutBusy, setForceLogoutBusy] = useState(false);

  // Global Logout Confirmation Modal
  const [globalLogoutOpen, setGlobalLogoutOpen] = useState(false);
  const [globalLogoutReason, setGlobalLogoutReason] = useState('');
  const [globalLogoutAck, setGlobalLogoutAck] = useState(false);
  const [globalLogoutBusy, setGlobalLogoutBusy] = useState(false);
  const [globalLogoutErr, setGlobalLogoutErr] = useState<string | null>(null);

  // Activity Log Tabs
  const [activityTab, setActivityTab] = useState<'logins' | 'accounts' | 'org'>('logins');

  // Support session state
  const [supportMode, setSupportMode] = useState<SupportAccessMode>('READ_ONLY');
  const [supportReason, setSupportReason] = useState('');
  const [supportTicketRef, setSupportTicketRef] = useState('');
  const [supportMinutes, setSupportMinutes] = useState(120);
  const [startingSupport, setStartingSupport] = useState(false);

  // Organisation billing & access form state
  const [accessStatus, setAccessStatus] = useState<OrganisationAccessStatus>('ACTIVE');
  const [agreedAmountKsh, setAgreedAmountKsh] = useState('');
  const [paymentDueDate, setPaymentDueDate] = useState('');
  const [gracePeriodDays, setGracePeriodDays] = useState('7');
  const [gracePeriodEndsAt, setGracePeriodEndsAt] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [billingStatusNote, setBillingStatusNote] = useState('');
  const [paymentPolicySummary, setPaymentPolicySummary] = useState('');
  const [supportContactEmail, setSupportContactEmail] = useState('');
  const [supportContactPhone, setSupportContactPhone] = useState('');
  const [statusChangeReason, setStatusChangeReason] = useState('');
  const [noticeConfirmed, setNoticeConfirmed] = useState(false);
  const [suspendOrgModalOpen, setSuspendOrgModalOpen] = useState(false);
  const [savingOrgAccess, setSavingOrgAccess] = useState(false);

  // MFA management state
  const [mfaSecretInfo, setMfaSecretInfo] = useState<{ secret: string; otpAuthUri: string } | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaDisablePassword, setMfaDisablePassword] = useState('');
  const [mfaDisableCode, setMfaDisableCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<PlatformOverviewResponse>('/platform/overview');
      setData(res);
      setAccessStatus(res.orgAccess.access_status);
      setAgreedAmountKsh(
        res.orgAccess.agreed_amount_ksh !== null ? String(res.orgAccess.agreed_amount_ksh) : ''
      );
      setPaymentDueDate(res.orgAccess.payment_due_date || '');
      setGracePeriodDays(String(res.orgAccess.grace_period_days ?? 7));
      setGracePeriodEndsAt(res.orgAccess.grace_period_ends_at || '');
      setPaymentReference(res.orgAccess.payment_reference || '');
      setBillingStatusNote(res.orgAccess.billing_status_note || '');
      setPaymentPolicySummary(res.orgAccess.payment_policy_summary || '');
      setSupportContactEmail(res.orgAccess.support_contact_email || '');
      setSupportContactPhone(res.orgAccess.support_contact_phone || '');
      onOrgAccessUpdated(res.publicOrgAccess);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load platform control overview.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleCopyCreds = async () => {
    if (!issuedCreds) return;
    const text = `Username: ${issuedCreds.username}\nRole: ${issuedCreds.role}\nTemporary Password: ${issuedCreds.temporaryPassword}\nNote: You must change this password on first login.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    setFeedback(null);
    setCreateBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        username: string;
        role: string;
        temporaryPassword?: string;
      }>('/platform/users', {
        method: 'POST',
        body: JSON.stringify({
          username: createUsername.trim(),
          fullName: createFullName.trim(),
          email: createEmail.trim(),
          role: createRole,
          generateTemporaryPassword: createAutoTemp,
          password: createAutoTemp ? undefined : createCustomPwd,
        }),
      });
      setCreateOpen(false);
      setCreateUsername('');
      setCreateFullName('');
      setCreateEmail('');
      setCreateCustomPwd('');
      setCreateAutoTemp(true);
      if (res.temporaryPassword) {
        setIssuedCreds({
          username: res.username,
          role: res.role,
          temporaryPassword: res.temporaryPassword,
          action: 'Account Created',
        });
      }
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `${humanizeCode(res.role)} account @${res.username} created. First-login password rotation is required.`,
      });
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setCreateBusy(false);
    }
  };

  const openEditModal = (target: OrgUserMonitorRow) => {
    setEditTarget(target);
    setEditFullName(target.full_name);
    setEditEmail(target.email);
    setEditRole(target.role);
    setEditErr(null);
  };

  const handleEditAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditErr(null);
    setEditBusy(true);
    try {
      await apiRequest(`/platform/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editFullName.trim(),
          email: editEmail.trim(),
          role: editRole,
        }),
      });
      const updatedUser = editTarget.username;
      setEditTarget(null);
      await loadOverview();
      setFeedback({ type: 'ok', text: `Updated account details for @${updatedUser}.` });
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : 'Failed to update account.');
    } finally {
      setEditBusy(false);
    }
  };

  const openResetModal = (target: OrgUserMonitorRow) => {
    setResetTarget(target);
    setResetAutoTemp(true);
    setResetCustomPwd('');
    setResetErr(null);
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetErr(null);
    setResetBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; temporaryPassword?: string }>(
        `/platform/users/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({
            generateTemporaryPassword: resetAutoTemp,
            newPassword: resetAutoTemp ? undefined : resetCustomPwd,
          }),
        }
      );
      const targetUsername = resetTarget.username;
      const targetRole = resetTarget.role;
      setResetTarget(null);
      if (res.temporaryPassword) {
        setIssuedCreds({
          username: targetUsername,
          role: targetRole,
          temporaryPassword: res.temporaryPassword,
          action: 'Password Reset',
        });
      }
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `Password reset for @${targetUsername}. Active sessions were closed and the user has been notified.`,
      });
    } catch (err) {
      setResetErr(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetBusy(false);
    }
  };

  const openSuspendModal = (target: OrgUserMonitorRow) => {
    setSuspendTarget(target);
    setSuspendMode('preset');
    setSuspendHours('24');
    setSuspendUntilDate('');
    setSuspendReason('');
    setSuspendErr(null);
  };

  const handleSuspendUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    setSuspendErr(null);
    setSuspendBusy(true);
    try {
      await apiRequest(`/platform/users/${suspendTarget.id}/suspend`, {
        method: 'POST',
        body: JSON.stringify(
          suspendMode === 'custom'
            ? { suspendedUntil: suspendUntilDate, reason: suspendReason }
            : { durationHours: Number(suspendHours), reason: suspendReason }
        ),
      });
      const username = suspendTarget.username;
      setSuspendTarget(null);
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `@${username} is temporarily suspended. All active sessions have been terminated and the user was notified.`,
      });
    } catch (err) {
      setSuspendErr(err instanceof Error ? err.message : 'Unable to suspend user.');
    } finally {
      setSuspendBusy(false);
    }
  };

  const handleUnsuspendOrReactivate = async (target: OrgUserMonitorRow) => {
    setFeedback(null);
    try {
      if (target.suspended_until && target.is_active === 1) {
        await apiRequest(`/platform/users/${target.id}/unsuspend`, { method: 'POST' });
      } else {
        await apiRequest(`/platform/users/${target.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: true, reason: 'Reactivated by Super Admin' }),
        });
      }
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `Access restored for @${target.username}. The user has been notified.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to reactivate account.',
      });
    }
  };

  const handleConfirmDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disableTarget) return;
    setDisableBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/platform/users/${disableTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          isActive: false,
          reason: disableReason.trim() || 'Disabled by Super Admin',
        }),
      });
      const username = disableTarget.username;
      setDisableTarget(null);
      setDisableReason('');
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `Account @${username} has been disabled and all active sessions were revoked.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to disable account.',
      });
    } finally {
      setDisableBusy(false);
    }
  };

  const handleConfirmForceLogout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forceLogoutTarget) return;
    setForceLogoutBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/platform/users/${forceLogoutTarget.id}/revoke-sessions`, {
        method: 'POST',
        body: JSON.stringify({
          reason: forceLogoutReason.trim() || `Forced logout for @${forceLogoutTarget.username}`,
        }),
      });
      const username = forceLogoutTarget.username;
      setForceLogoutTarget(null);
      setForceLogoutReason('');
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `All active sessions across all devices for @${username} have been terminated immediately.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to terminate user sessions.',
      });
    } finally {
      setForceLogoutBusy(false);
    }
  };

  const handleConfirmGlobalLogout = async (e: React.FormEvent) => {
    e.preventDefault();
    setGlobalLogoutErr(null);
    if (!globalLogoutAck) {
      setGlobalLogoutErr('Please check the confirmation box to proceed with Global Logout.');
      return;
    }
    setGlobalLogoutBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; affectedUsers: number; revokedSessions: number }>(
        '/platform/sessions/revoke-all',
        {
          method: 'POST',
          body: JSON.stringify({
            confirmGlobalLogout: true,
            reason: globalLogoutReason.trim(),
          }),
        }
      );
      setGlobalLogoutOpen(false);
      setGlobalLogoutReason('');
      setGlobalLogoutAck(false);
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `Global Logout complete: signed out ${res.affectedUsers} Admin/Employee accounts (${res.revokedSessions} active sessions invalidated). Your Super Admin session remains active.`,
      });
    } catch (err) {
      setGlobalLogoutErr(err instanceof Error ? err.message : 'Global Logout failed.');
    } finally {
      setGlobalLogoutBusy(false);
    }
  };

  const handleStartSupportSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setStartingSupport(true);
    try {
      await apiRequest('/platform/support-access', {
        method: 'POST',
        body: JSON.stringify({
          mode: supportMode,
          reason: supportReason,
          ticketRef: supportTicketRef,
          durationMinutes: supportMinutes,
        }),
      });
      setSupportReason('');
      setSupportTicketRef('');
      await Promise.all([loadOverview(), onRefreshSession()]);
      setFeedback({
        type: 'ok',
        text: `Time-limited ${humanizeCode(supportMode)} support session activated and recorded in the audit trail.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to activate support session.',
      });
    } finally {
      setStartingSupport(false);
    }
  };

  const handleRevokeSupportSession = async () => {
    setFeedback(null);
    try {
      await apiRequest('/platform/support-access/revoke', { method: 'POST' });
      await Promise.all([loadOverview(), onRefreshSession()]);
      setFeedback({ type: 'ok', text: 'Support session revoked. Confidential operational views are locked again.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to revoke support session.',
      });
    }
  };

  const submitOrgAccessUpdate = async (confirmSuspension: boolean) => {
    setFeedback(null);
    setSavingOrgAccess(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        orgAccess: OrgAccessFullRow;
        publicOrgAccess: OrgAccessPublicInfo;
      }>('/platform/organisation-access', {
        method: 'PATCH',
        body: JSON.stringify({
          accessStatus,
          reason: statusChangeReason,
          agreedAmountKsh: agreedAmountKsh.trim() ? Number(agreedAmountKsh) : null,
          paymentDueDate: paymentDueDate.trim() || null,
          gracePeriodDays: Number(gracePeriodDays || 7),
          gracePeriodEndsAt: gracePeriodEndsAt.trim() || null,
          paymentReference: paymentReference.trim() || null,
          billingStatusNote: billingStatusNote.trim() || null,
          paymentPolicySummary: paymentPolicySummary.trim() || null,
          supportContactEmail: supportContactEmail.trim() || null,
          supportContactPhone: supportContactPhone.trim() || null,
          noticeConfirmed,
          confirmSuspension,
        }),
      });
      setStatusChangeReason('');
      setSuspendOrgModalOpen(false);
      setNoticeConfirmed(false);
      onOrgAccessUpdated(res.publicOrgAccess);
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `Dragonkite Kenya Ltd organisation access updated to ${humanizeCode(res.orgAccess.access_status)}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update organisation access control.',
      });
    } finally {
      setSavingOrgAccess(false);
    }
  };

  const handleOrgAccessFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const becomingSuspended =
      (accessStatus === 'SUSPENDED' || accessStatus === 'DEACTIVATED') &&
      accessStatus !== data.orgAccess.access_status;

    if (becomingSuspended) {
      setSuspendOrgModalOpen(true);
      return;
    }
    void submitOrgAccessUpdate(false);
  };

  const handleSetupMfa = async () => {
    setFeedback(null);
    setMfaBusy(true);
    try {
      const res = await apiRequest<{ secret: string; otpAuthUri: string }>('/platform/mfa/setup', {
        method: 'POST',
      });
      setMfaSecretInfo(res);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to generate TOTP MFA secret.',
      });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setMfaBusy(true);
    try {
      await apiRequest('/platform/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaVerifyCode }),
      });
      setMfaSecretInfo(null);
      setMfaVerifyCode('');
      await Promise.all([loadOverview(), onRefreshSession()]);
      setFeedback({ type: 'ok', text: 'Two-factor TOTP authentication is now active on SteveDev.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to enable TOTP MFA.',
      });
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setMfaBusy(true);
    try {
      await apiRequest('/platform/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: mfaDisablePassword, code: mfaDisableCode }),
      });
      setMfaDisablePassword('');
      setMfaDisableCode('');
      await Promise.all([loadOverview(), onRefreshSession()]);
      setFeedback({ type: 'ok', text: 'Two-factor TOTP authentication has been disabled.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to disable TOTP MFA.',
      });
    } finally {
      setMfaBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E3E1DC] rounded-lg p-6 text-sm text-[#52555E]">
        Loading Management System console...
      </div>
    );
  }

  const org = data?.orgAccess;
  const activeSupport = data?.activeSupportSession || user.supportSession;
  const filteredUsers = (data?.orgUsers || []).filter((u) => {
    if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
    const q = accountSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      u.full_name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q)
    );
  });
  const activeSessions = data?.activeSessions || [];

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-[#111214] text-white rounded-xl p-4 sm:p-5 border border-[#F59E0B]/30 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[#F59E0B] text-xs font-semibold uppercase tracking-wider">
            <Terminal className="w-4 h-4 shrink-0" />
            <span>Super Admin Management System — {user.username}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-display font-bold mt-1">
            Admin Accounts, Global Access Control &amp; Security Governance
          </h2>
          <p className="text-xs text-white/70 mt-0.5 max-w-2xl">
            Full protected authority for Dragonkite Kenya Ltd. Create and manage Admin and Employee credentials, enforce suspensions or global sign-outs, and monitor live sessions across devices.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreateErr(null);
              setCreateOpen(true);
            }}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>Create Admin / Employee</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGlobalLogoutErr(null);
              setGlobalLogoutAck(false);
              setGlobalLogoutOpen(true);
            }}
            className="min-h-[38px] px-3.5 rounded-lg bg-red-600/90 hover:bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>Global Logout</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`p-3 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* One-time Copyable Temporary Password Banner */}
      {issuedCreds && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-950 font-semibold text-sm">
              <KeyRound className="w-4 h-4 text-[#D97706] shrink-0" />
              <span>
                One-Time Temporary Credentials ({issuedCreds.action}) — Share Securely
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIssuedCreds(null)}
              className="text-xs font-medium text-amber-900 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-amber-900">
            This temporary password is shown only once and is never stored in plain text. The user will be forced to set a personal password on first sign-in.
          </p>
          <div className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs font-mono-num text-[#111214] break-all">
              <div>
                <span className="text-[#6C707A]">Username:</span> <strong>{issuedCreds.username}</strong> ({issuedCreds.role})
              </div>
              <div>
                <span className="text-[#6C707A]">Temporary Password:</span>{' '}
                <strong className="text-[#B45309] select-all">{issuedCreds.temporaryPassword}</strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCreds()}
              className="min-h-[38px] px-3 rounded-md bg-[#111214] hover:bg-[#23262B] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              {copiedCreds ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCreds ? 'Copied' : 'Copy Credentials'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Diagnostics KPI Strip */}
      {data?.diagnostics && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Active Admins</div>
            <div className="text-lg font-mono-num font-bold text-[#111214] mt-0.5">
              {data.diagnostics.counts.activeAdmins ?? 0}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Active Employees</div>
            <div className="text-lg font-mono-num font-bold text-[#111214] mt-0.5">
              {data.diagnostics.counts.activeEmployees ?? 0}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Live Sessions</div>
            <div className="text-lg font-mono-num font-bold text-emerald-700 mt-0.5">
              {data.diagnostics.counts.activeSessions ?? 0}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Database Engine</div>
            <div className="text-sm font-semibold text-[#111214] mt-1 uppercase">
              {data.diagnostics.databaseEngine}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">RLS Protected</div>
            <div className="text-sm font-mono-num font-bold text-[#111214] mt-1">
              {data.diagnostics.rlsTablesConfigured} Tables
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Developer MFA</div>
            <div
              className={`text-sm font-semibold mt-1 ${
                data.diagnostics.mfaEnabled ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {data.diagnostics.mfaEnabled ? 'TOTP Active' : 'Not Enrolled'}
            </div>
          </div>
        </div>
      )}

      {/* Primary Section: Admin & Employee Account Management */}
      <div className="bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-2 border-b border-[#E3E1DC]">
          <div className="flex items-start gap-2 min-w-0">
            <Users className="w-4 h-4 text-[#D97706] shrink-0 mt-1" />
            <div className="min-w-0">
              <h3 className="text-base font-display font-bold text-[#111214]">
                Admin &amp; Employee Account Control ({filteredUsers.length})
              </h3>
              <p className="text-xs text-[#6C707A]">
                Protected Super Admin account (@{user.username}) is independent and cannot be modified, suspended, or disabled by ordinary Admins.
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <input
              type="search"
              value={accountSearch}
              onChange={(e) => setAccountSearch(e.target.value)}
              placeholder="Search user or email..."
              className="h-9 px-3 border border-[#E3E1DC] rounded-md text-xs bg-[#F4F3F0] focus:bg-white focus:border-[#D97706] focus:outline-none sm:w-48"
            />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'ADMIN' | 'EMPLOYEE')}
              className="h-9 px-2.5 border border-[#E3E1DC] rounded-md text-xs bg-white font-medium"
            >
              <option value="ALL">All Roles</option>
              <option value="ADMIN">Admins Only</option>
              <option value="EMPLOYEE">Employees Only</option>
            </select>
          </div>
        </div>

        {filteredUsers.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#6C707A]">
            No matching Admin or Employee accounts found.
          </div>
        ) : (
          <>
            {/* Mobile / Tablet Cards */}
            <div className="xl:hidden space-y-2.5">
              {filteredUsers.map((u) => {
                const badge = getUserStatusBadge(u);
                const isSuspended = Boolean(
                  u.suspended_until && new Date(u.suspended_until).getTime() > Date.now()
                );
                return (
                  <div
                    key={`card-${u.id}`}
                    className="border border-[#E3E1DC] rounded-lg p-3 space-y-2.5 bg-[#FCFBFA]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#111214] break-words">
                          {u.full_name}
                        </div>
                        <div className="text-xs text-[#52555E] font-mono-num break-all">
                          @{u.username} &bull; {u.email}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#52555E]">
                      <span className="font-semibold text-[#111214]">{humanizeCode(u.role)}</span>
                      <span>Sessions: {u.active_session_count}</span>
                      <span>Last login: {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never'}</span>
                      {u.must_change_password === 1 && (
                        <span className="text-amber-700 font-semibold">Temp Password Pending</span>
                      )}
                    </div>

                    {(isSuspended || u.is_active === 0) && u.suspension_reason && (
                      <div className="text-[11px] text-red-700 bg-red-50/70 border border-red-200 rounded px-2 py-1 break-words">
                        <strong>Reason:</strong> {u.suspension_reason}
                        {isSuspended && u.suspended_until && (
                          <span className="ml-1">(until {formatDateTime(u.suspended_until)})</span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="min-h-[34px] px-2.5 rounded border border-[#E3E1DC] bg-white hover:bg-[#F4F3F0] text-[11px] font-medium text-[#111214] inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => openResetModal(u)}
                        className="min-h-[34px] px-2.5 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-[11px] font-medium text-amber-900 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> Reset Password
                      </button>
                      {u.is_active === 1 && !isSuspended ? (
                        <button
                          type="button"
                          onClick={() => openSuspendModal(u)}
                          className="min-h-[34px] px-2.5 rounded border border-orange-200 bg-orange-50 hover:bg-orange-100 text-[11px] font-medium text-orange-900 inline-flex items-center gap-1"
                        >
                          <Clock className="w-3 h-3" /> Suspend
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleUnsuspendOrReactivate(u)}
                          className="min-h-[34px] px-2.5 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-medium text-emerald-800 inline-flex items-center gap-1"
                        >
                          <UserCheck className="w-3 h-3" /> {isSuspended ? 'Unsuspend' : 'Reactivate'}
                        </button>
                      )}
                      {u.is_active === 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDisableReason('');
                            setDisableTarget(u);
                          }}
                          className="min-h-[34px] px-2.5 rounded border border-red-200 bg-white hover:bg-red-50 text-[11px] font-medium text-red-700 inline-flex items-center gap-1"
                        >
                          <Ban className="w-3 h-3" /> Disable
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setForceLogoutReason('');
                          setForceLogoutTarget(u);
                        }}
                        className="min-h-[34px] px-2.5 rounded border border-red-200 bg-white hover:bg-red-50 text-[11px] font-medium text-red-700 inline-flex items-center gap-1"
                      >
                        <UserX className="w-3 h-3" /> Force Logout
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden xl:block overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-xs">
                <thead className="border-b border-[#E3E1DC] text-[#6C707A]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 pr-3 font-medium">Role</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Sessions</th>
                    <th className="py-2 pr-3 font-medium">Last Login</th>
                    <th className="py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3E1DC]">
                  {filteredUsers.map((u) => {
                    const badge = getUserStatusBadge(u);
                    const isSuspended = Boolean(
                      u.suspended_until && new Date(u.suspended_until).getTime() > Date.now()
                    );
                    return (
                      <tr key={u.id} className="hover:bg-[#FCFBFA]">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#111214]">{u.full_name}</div>
                          <div className="text-[11px] text-[#6C707A] font-mono-num">
                            @{u.username} &bull; {u.email}
                          </div>
                          {u.must_change_password === 1 && (
                            <span className="inline-block mt-0.5 text-[10px] font-semibold text-amber-700">
                              Temp password rotation pending
                            </span>
                          )}
                          {(isSuspended || u.is_active === 0) && u.suspension_reason && (
                            <div className="text-[10px] text-red-700 mt-0.5 max-w-xs truncate">
                              Reason: {u.suspension_reason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              u.role === 'ADMIN'
                                ? 'bg-[#111214] text-[#F59E0B] border-[#111214]'
                                : 'bg-[#F4F3F0] text-[#18191D] border-[#E3E1DC]'
                            }`}
                          >
                            {humanizeCode(u.role)}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {isSuspended && u.suspended_until && (
                            <div className="text-[10px] text-orange-800 mt-0.5">
                              Until {formatDateTime(u.suspended_until)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap font-mono-num">
                          <span className={u.active_session_count > 0 ? 'font-bold text-emerald-700' : 'text-[#6C707A]'}>
                            {u.active_session_count} active
                          </span>
                          <span className="text-[#6C707A] ml-1">(v{u.session_version})</span>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-[#52555E]">
                          {u.last_login_at ? formatDateTime(u.last_login_at) : 'Never'}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              className="h-7 px-2 rounded border border-[#E3E1DC] hover:bg-[#F4F3F0] text-[#111214] font-medium"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => openResetModal(u)}
                              className="h-7 px-2 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 font-medium"
                            >
                              Reset Pwd
                            </button>
                            {u.is_active === 1 && !isSuspended ? (
                              <button
                                type="button"
                                onClick={() => openSuspendModal(u)}
                                className="h-7 px-2 rounded border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-900 font-medium"
                              >
                                Suspend
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleUnsuspendOrReactivate(u)}
                                className="h-7 px-2 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
                              >
                                {isSuspended ? 'Unsuspend' : 'Reactivate'}
                              </button>
                            )}
                            {u.is_active === 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDisableReason('');
                                  setDisableTarget(u);
                                }}
                                className="h-7 px-2 rounded border border-red-200 hover:bg-red-50 text-red-700 font-medium"
                              >
                                Disable
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setForceLogoutReason('');
                                setForceLogoutTarget(u);
                              }}
                              className="h-7 px-2 rounded border border-red-200 hover:bg-red-50 text-red-700 font-medium inline-flex items-center gap-1"
                            >
                              <UserX className="w-3 h-3" />
                              Logout
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Row: Active Sessions Monitor + Login/Activity Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-5 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#E3E1DC]">
            <div className="flex items-center gap-2 min-w-0">
              <MonitorSmartphone className="w-4 h-4 text-[#D97706] shrink-0" />
              <h3 className="text-sm font-display font-bold text-[#111214]">
                Active Sessions Across Devices ({activeSessions.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setGlobalLogoutErr(null);
                setGlobalLogoutAck(false);
                setGlobalLogoutOpen(true);
              }}
              className="text-[11px] font-semibold text-red-700 hover:underline whitespace-nowrap"
            >
              Sign Out All Staff
            </button>
          </div>

          <div className="divide-y divide-[#E3E1DC] max-h-80 overflow-y-auto">
            {activeSessions.length === 0 ? (
              <div className="py-5 text-xs text-[#6C707A]">No live sessions tracked yet.</div>
            ) : (
              activeSessions.map((s) => (
                <div key={s.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-[#111214] break-words">
                      {s.full_name}{' '}
                      <span className="font-mono-num text-[#6C707A]">@{s.username}</span>{' '}
                      <span className="text-[10px] font-medium text-[#D97706]">({humanizeCode(s.role)})</span>
                    </div>
                    <div className="text-[11px] text-[#52555E]">
                      {summarizeDevice(s.user_agent)} &bull; IP: {s.ip_address || 'Unknown'}
                    </div>
                    <div className="text-[10px] text-[#6C707A]">
                      Active {formatDateTime(s.last_seen_at)} &bull; Expires {formatDateTime(s.expires_at)}
                    </div>
                  </div>
                  {s.role !== 'PLATFORM_DEVELOPER' ? (
                    <button
                      type="button"
                      onClick={() => {
                        const target = (data?.orgUsers || []).find((u) => u.id === s.user_id);
                        if (target) {
                          setForceLogoutReason('');
                          setForceLogoutTarget(target);
                        }
                      }}
                      className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[10px] font-semibold shrink-0"
                    >
                      Revoke
                    </button>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700 shrink-0">Protected</span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1.5 border-b border-[#E3E1DC]">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#D97706] shrink-0" />
              <h3 className="text-sm font-display font-bold text-[#111214]">
                Login History &amp; Account Activity
              </h3>
            </div>
            <div className="inline-flex p-0.5 rounded-md bg-[#F4F3F0] border border-[#E3E1DC] self-start sm:self-auto">
              {(
                [
                  { id: 'logins', label: 'Login History' },
                  { id: 'accounts', label: 'Account Activity' },
                  { id: 'org', label: 'Org Access' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActivityTab(t.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    activityTab === t.id
                      ? 'bg-white text-[#111214] shadow-sm'
                      : 'text-[#52555E] hover:text-[#111214]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {activityTab === 'org' ? (
            (data?.accessHistory || []).length === 0 ? (
              <div className="py-4 text-xs text-[#6C707A]">No access state transitions recorded yet.</div>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-[#E3E1DC] text-xs">
                {data!.accessHistory.map((h) => (
                  <div key={h.id} className="py-2 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-[#111214]">
                        {h.previous_status ? `${h.previous_status} → ` : ''}
                        {h.new_status}
                      </span>
                      <span className="font-mono-num text-[11px] text-[#52555E]">
                        {formatDateTime(h.created_at)}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#52555E]">
                      @{h.changed_by_username} ({h.changed_by_role}) &bull; {h.reason}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            (() => {
              const rows =
                activityTab === 'logins' ? data?.loginHistory || [] : data?.accountActivity || [];
              if (rows.length === 0) {
                return (
                  <div className="py-4 text-xs text-[#6C707A]">No recorded events in this category yet.</div>
                );
              }
              return (
                <div className="max-h-80 overflow-y-auto divide-y divide-[#E3E1DC] text-xs">
                  {rows.map((row) => (
                    <div key={row.id} className="py-2 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-[#111214]">{humanizeCode(row.action)}</span>
                        <span className="font-mono-num text-[10px] text-[#6C707A]">
                          {formatDateTime(row.created_at)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#52555E] break-words">
                        <strong className="text-[#18191D]">@{row.username_snapshot || 'system'}</strong>
                        {row.ip_address ? ` (${row.ip_address})` : ''}: {row.context_note || 'Action recorded.'}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()
          )}
        </div>
      </div>

      {/* Row: Support Session Gate + MFA Security */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {activeSupport ? (
                <Unlock className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
              )}
              <h3 className="text-base font-display font-bold text-[#111214] break-words">
                Audited Support Access Session
              </h3>
            </div>
            {activeSupport && (
              <button
                type="button"
                onClick={handleRevokeSupportSession}
                className="min-h-[38px] sm:h-8 px-3 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Revoke Session Now
              </button>
            )}
          </div>

          {activeSupport && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1 break-words">
              <div className="font-semibold flex items-start sm:items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5 sm:mt-0" />
                <span>
                  Active {humanizeCode(activeSupport.mode)} Session (Expires{' '}
                  {formatDateTime(activeSupport.expiresAt)})
                </span>
              </div>
              <div>
                <span className="font-medium">Audit Reason:</span> {activeSupport.reason}
                {activeSupport.ticketRef && (
                  <span className="ml-2 font-mono-num text-emerald-800">
                    [{activeSupport.ticketRef}]
                  </span>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleStartSupportSession} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-[#18191D] mb-1">Access Mode</label>
                <select
                  value={supportMode}
                  onChange={(e) => setSupportMode(e.target.value as SupportAccessMode)}
                  className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="READ_ONLY">Read-Only Inspection</option>
                  <option value="FULL_TROUBLESHOOTING">Full Troubleshooting (Read + Write)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#18191D] mb-1">Ticket Reference</label>
                <input
                  type="text"
                  value={supportTicketRef}
                  onChange={(e) => setSupportTicketRef(e.target.value)}
                  placeholder="e.g. SUP-2026-014"
                  className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#18191D] mb-1">Duration (15–240 min)</label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  value={supportMinutes}
                  onChange={(e) => setSupportMinutes(Number(e.target.value))}
                  className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Mandatory Audit Reason (min 10 characters) *
              </label>
              <input
                type="text"
                required
                minLength={10}
                value={supportReason}
                onChange={(e) => setSupportReason(e.target.value)}
                placeholder="e.g. Investigating M-Pesa reconciliation discrepancy reported by Dragonkite Admin"
                className="w-full min-h-[42px] sm:h-9 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={startingSupport}
              className="w-full sm:w-auto min-h-[42px] sm:h-9 px-4 rounded-md bg-[#111214] hover:bg-[#23262B] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              {startingSupport
                ? 'Starting Support Session...'
                : activeSupport
                ? 'Replace Active Support Session'
                : 'Start Audited Support Session'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#D97706] shrink-0" />
              <h3 className="text-base font-display font-bold text-[#111214]">
                Super Admin MFA (TOTP)
              </h3>
            </div>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap shrink-0 ${
                data?.diagnostics.mfaEnabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {data?.diagnostics.mfaEnabled ? 'ENABLED' : 'OPTIONAL / OFF'}
            </span>
          </div>

          {!data?.diagnostics.mfaEnabled ? (
            <div className="space-y-3 text-xs text-[#52555E]">
              <p>
                Add an Authenticator app (RFC-6238 TOTP) for extra protection on every <span className="font-mono-num">SteveDev</span> login.
              </p>
              {!mfaSecretInfo ? (
                <button
                  type="button"
                  disabled={mfaBusy}
                  onClick={handleSetupMfa}
                  className="w-full sm:w-auto min-h-[42px] sm:h-9 px-3.5 rounded-md bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold transition-colors"
                >
                  {mfaBusy ? 'Generating Secret...' : 'Generate MFA Setup Key'}
                </button>
              ) : (
                <form onSubmit={handleEnableMfa} className="space-y-2.5 p-3 rounded-lg bg-[#F4F3F0] border border-[#E3E1DC]">
                  <div>
                    <div className="text-[11px] font-semibold text-[#111214]">Base32 Secret Key:</div>
                    <code className="block mt-1 p-2 rounded bg-white border border-[#E3E1DC] font-mono-num text-xs break-all select-all text-[#111214]">
                      {mfaSecretInfo.secret}
                    </code>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#111214]">OTPAuth URI:</div>
                    <code className="block mt-1 p-1.5 rounded bg-white border border-[#E3E1DC] font-mono-num text-[10px] break-all select-all text-[#52555E]">
                      {mfaSecretInfo.otpAuthUri}
                    </code>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      maxLength={6}
                      value={mfaVerifyCode}
                      onChange={(e) => setMfaVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6-digit code"
                      className="flex-1 min-h-[42px] sm:h-9 px-2.5 bg-white border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
                    />
                    <button
                      type="submit"
                      disabled={mfaBusy}
                      className="min-h-[42px] sm:h-9 px-3 rounded-md bg-[#111214] text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Verify &amp; Enable
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleDisableMfa} className="space-y-2.5 text-xs">
              <p className="text-[#52555E]">
                TOTP 6-digit verification is enforced on every <span className="font-mono-num">SteveDev</span> login.
              </p>
              <input
                type="password"
                required
                value={mfaDisablePassword}
                onChange={(e) => setMfaDisablePassword(e.target.value)}
                placeholder="Current password to disable MFA"
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-xs"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaDisableCode}
                  onChange={(e) => setMfaDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit code"
                  className="flex-1 min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-xs font-mono-num"
                />
                <button
                  type="submit"
                  disabled={mfaBusy}
                  className="min-h-[42px] sm:h-9 px-3 rounded-md border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold whitespace-nowrap"
                >
                  Disable MFA
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Organisation Billing & Access Lifecycle Control */}
      <div className="bg-white border border-[#E3E1DC] rounded-lg p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[#E3E1DC]">
          <div className="flex items-center gap-2">
            <Power className="w-4 h-4 text-[#D97706]" />
            <div>
              <h3 className="text-base font-display font-bold text-[#111214]">
                Dragonkite Kenya Ltd — Billing &amp; Organisation Access Governance
              </h3>
              <p className="text-xs text-[#6C707A]">
                All status transitions are logged immutably. Suspending immediately revokes staff sessions while preserving all fleet and accounting records.
              </p>
            </div>
          </div>
          {org && (
            <span className={`px-2.5 py-1 rounded text-xs font-semibold border ${getStatusStyle(org.access_status)}`}>
              {humanizeCode(org.access_status)}
            </span>
          )}
        </div>

        <form onSubmit={handleOrgAccessFormSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Organisation Access State
              </label>
              <select
                value={accessStatus}
                onChange={(e) => setAccessStatus(e.target.value as OrganisationAccessStatus)}
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm bg-white font-medium"
              >
                <option value="ACTIVE">ACTIVE (Full Company Access)</option>
                <option value="PAYMENT_PENDING">PAYMENT PENDING (Grace Reminder Banner)</option>
                <option value="SUSPENDED">SUSPENDED (Lock Org Access Pending Payment)</option>
                <option value="REACTIVATION_PENDING">REACTIVATION PENDING (Payment Submitted)</option>
                <option value="DEACTIVATED">DEACTIVATED (Contract Terminated)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Agreed Amount (KSh)</label>
              <input
                type="number"
                min={0}
                value={agreedAmountKsh}
                onChange={(e) => setAgreedAmountKsh(e.target.value)}
                placeholder="e.g. 50000"
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Payment Due Date</label>
              <input
                type="date"
                value={paymentDueDate}
                onChange={(e) => setPaymentDueDate(e.target.value)}
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Grace Period (Days) &amp; Reference
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={gracePeriodDays}
                  onChange={(e) => setGracePeriodDays(e.target.value)}
                  className="min-h-[42px] sm:h-9 px-2 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num min-w-0"
                />
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="Ref #"
                  className="min-h-[42px] sm:h-9 px-2 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num min-w-0"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Client-Facing Notice / Billing Message
              </label>
              <input
                type="text"
                value={billingStatusNote}
                onChange={(e) => setBillingStatusNote(e.target.value)}
                placeholder="Displayed to Dragonkite staff during reminder or suspension"
                className="w-full min-h-[42px] sm:h-9 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Agreed Payment Terms Policy Summary
              </label>
              <input
                type="text"
                value={paymentPolicySummary}
                onChange={(e) => setPaymentPolicySummary(e.target.value)}
                className="w-full min-h-[42px] sm:h-9 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Support Contact Email</label>
              <input
                type="email"
                value={supportContactEmail}
                onChange={(e) => setSupportContactEmail(e.target.value)}
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Support Contact Phone</label>
              <input
                type="text"
                value={supportContactPhone}
                onChange={(e) => setSupportContactPhone(e.target.value)}
                placeholder="+254..."
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Audit Reason {org && accessStatus !== org.access_status ? '(min 10 chars) *' : ''}
              </label>
              <input
                type="text"
                value={statusChangeReason}
                onChange={(e) => setStatusChangeReason(e.target.value)}
                placeholder="Required when changing status"
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <label className="inline-flex items-start sm:items-center gap-2 text-xs text-[#52555E]">
              <input
                type="checkbox"
                checked={noticeConfirmed}
                onChange={(e) => setNoticeConfirmed(e.target.checked)}
                className="rounded border-[#E3E1DC] mt-0.5 sm:mt-0 w-4 h-4 shrink-0"
              />
              <span>Confirm written billing notice / grace-period communication has been issued</span>
            </label>
            <button
              type="submit"
              disabled={savingOrgAccess}
              className="w-full sm:w-auto min-h-[42px] sm:h-9 px-4 rounded-md bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
            >
              {savingOrgAccess ? 'Saving Governance State...' : 'Apply Access & Billing Policy'}
            </button>
          </div>
        </form>
      </div>

      {/* Create Admin / Employee Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Admin or Employee Account"
        subtitle="New accounts always require a personal password change on their first sign-in."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateAccount} className="space-y-3">
          {createErr && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800">
              {createErr}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Username *</label>
              <input
                type="text"
                required
                value={createUsername}
                onChange={(e) => setCreateUsername(e.target.value)}
                placeholder="e.g. jane_admin"
                className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Account Role *</label>
              <select
                value={createRole}
                onChange={(e) => setCreateRole(e.target.value as 'ADMIN' | 'EMPLOYEE')}
                className="w-full h-10 px-2.5 border border-[#E3E1DC] rounded-md text-sm bg-white font-medium"
              >
                <option value="ADMIN">Administrator (ADMIN)</option>
                <option value="EMPLOYEE">Employee (EMPLOYEE)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Full Name *</label>
            <input
              type="text"
              required
              minLength={2}
              value={createFullName}
              onChange={(e) => setCreateFullName(e.target.value)}
              placeholder="e.g. Jane Wanjiku"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Email Address *</label>
            <input
              type="email"
              required
              value={createEmail}
              onChange={(e) => setCreateEmail(e.target.value)}
              placeholder="jane@dragonkite.co.ke"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#18191D] pt-1">
            <input
              type="checkbox"
              checked={createAutoTemp}
              onChange={(e) => setCreateAutoTemp(e.target.checked)}
              className="rounded border-[#E3E1DC] w-4 h-4"
            />
            <span>Auto-generate strong temporary password (recommended)</span>
          </label>
          {!createAutoTemp && (
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Temporary Password *
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={createCustomPwd}
                onChange={(e) => setCreateCustomPwd(e.target.value)}
                placeholder="Min 10 chars, upper, lower, digit & symbol"
                className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
              />
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createBusy}
              className="h-10 px-4 bg-[#111214] hover:bg-[#23262B] text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {createBusy ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Account Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit @${editTarget.username}` : 'Edit Account'}
        subtitle="Changing role immediately invalidates the user's active sessions."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleEditAccount} className="space-y-3">
          {editErr && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800">{editErr}</div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Full Name *</label>
            <input
              type="text"
              required
              minLength={2}
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Email Address *</label>
            <input
              type="email"
              required
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Role *</label>
            <select
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as 'ADMIN' | 'EMPLOYEE')}
              className="w-full h-10 px-2.5 border border-[#E3E1DC] rounded-md text-sm bg-white"
            >
              <option value="ADMIN">Administrator (ADMIN)</option>
              <option value="EMPLOYEE">Employee (EMPLOYEE)</option>
            </select>
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditTarget(null)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={editBusy}
              className="h-10 px-4 bg-[#111214] text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {editBusy ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Reset Password for @${resetTarget.username}` : 'Reset Password'}
        subtitle="Closes all active sessions, unlocks brute-force lockouts, and forces password rotation on next login."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleResetPassword} className="space-y-3">
          {resetErr && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800">{resetErr}</div>
          )}
          <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Resetting this account&apos;s password will never affect your Super Admin (<strong>@{user.username}</strong>) login.
          </div>
          <label className="flex items-center gap-2 text-xs text-[#18191D]">
            <input
              type="checkbox"
              checked={resetAutoTemp}
              onChange={(e) => setResetAutoTemp(e.target.checked)}
              className="rounded border-[#E3E1DC] w-4 h-4"
            />
            <span>Auto-generate strong temporary password</span>
          </label>
          {!resetAutoTemp && (
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Custom Temporary Password *
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={resetCustomPwd}
                onChange={(e) => setResetCustomPwd(e.target.value)}
                placeholder="Min 10 chars, upper, lower, digit & symbol"
                className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
              />
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resetBusy}
              className="h-10 px-4 bg-[#D97706] hover:bg-[#B45309] text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {resetBusy ? 'Resetting...' : 'Confirm Password Reset'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Suspend User Modal */}
      <Modal
        open={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title={suspendTarget ? `Temporarily Suspend @${suspendTarget.username}` : 'Suspend User'}
        subtitle="Immediately terminates all active sessions and prevents login until the suspension expires or is lifted."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSuspendUser} className="space-y-3">
          {suspendErr && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800">{suspendErr}</div>
          )}
          <div className="inline-flex w-full p-0.5 rounded-md bg-[#F4F3F0] border border-[#E3E1DC]">
            <button
              type="button"
              onClick={() => setSuspendMode('preset')}
              className={`flex-1 h-8 rounded text-xs font-semibold ${
                suspendMode === 'preset' ? 'bg-white text-[#111214] shadow-sm' : 'text-[#52555E]'
              }`}
            >
              Duration Preset
            </button>
            <button
              type="button"
              onClick={() => setSuspendMode('custom')}
              className={`flex-1 h-8 rounded text-xs font-semibold ${
                suspendMode === 'custom' ? 'bg-white text-[#111214] shadow-sm' : 'text-[#52555E]'
              }`}
            >
              Custom Date/Time
            </button>
          </div>
          {suspendMode === 'preset' ? (
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Suspend For</label>
              <select
                value={suspendHours}
                onChange={(e) => setSuspendHours(e.target.value)}
                className="w-full h-10 px-2.5 border border-[#E3E1DC] rounded-md text-sm bg-white"
              >
                <option value="1">1 Hour</option>
                <option value="6">6 Hours</option>
                <option value="24">24 Hours (1 Day)</option>
                <option value="72">3 Days</option>
                <option value="168">7 Days</option>
                <option value="720">30 Days</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">Suspend Until *</label>
              <input
                type="datetime-local"
                required
                value={suspendUntilDate}
                onChange={(e) => setSuspendUntilDate(e.target.value)}
                className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">
              Reason (min 5 characters, shown in user notice &amp; audit log) *
            </label>
            <input
              type="text"
              required
              minLength={5}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="e.g. Pending account security verification"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSuspendTarget(null)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={suspendBusy}
              className="h-10 px-4 bg-orange-600 hover:bg-orange-700 text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {suspendBusy ? 'Suspending...' : 'Confirm Suspension'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Disable Confirmation Modal */}
      <Modal
        open={Boolean(disableTarget)}
        onClose={() => setDisableTarget(null)}
        title={disableTarget ? `Disable @${disableTarget.username}?` : 'Disable Account'}
        subtitle="Blocks sign-in across the entire system and terminates all active sessions immediately. Historical records are preserved."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmDisable} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">Audit Reason (optional)</label>
            <input
              type="text"
              value={disableReason}
              onChange={(e) => setDisableReason(e.target.value)}
              placeholder="e.g. Staff departure or access review"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDisableTarget(null)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={disableBusy}
              className="h-10 px-4 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {disableBusy ? 'Disabling...' : 'Confirm Disable'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Force Logout Confirmation Modal */}
      <Modal
        open={Boolean(forceLogoutTarget)}
        onClose={() => setForceLogoutTarget(null)}
        title={forceLogoutTarget ? `Force Logout @${forceLogoutTarget.username}?` : 'Force Logout'}
        subtitle="Immediately invalidates all active sessions across every device for this user."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmForceLogout} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">
              Security Reason (min 5 characters) *
            </label>
            <input
              type="text"
              required
              minLength={5}
              value={forceLogoutReason}
              onChange={(e) => setForceLogoutReason(e.target.value)}
              placeholder="e.g. Lost laptop or suspicious sign-in activity"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setForceLogoutTarget(null)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={forceLogoutBusy}
              className="h-10 px-4 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold disabled:opacity-60"
            >
              {forceLogoutBusy ? 'Terminating...' : 'Terminate All Sessions'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Global Logout Confirmation Modal */}
      <Modal
        open={globalLogoutOpen}
        onClose={() => setGlobalLogoutOpen(false)}
        title="Confirm Global Logout"
        subtitle="Immediately invalidates all active sessions and tokens for every Admin and Employee across all devices."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmGlobalLogout} className="space-y-3">
          {globalLogoutErr && (
            <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-800">
              {globalLogoutErr}
            </div>
          )}
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>
              All Administrators and Employees will be signed out immediately and notified. Your Super Admin session (<strong>@{user.username}</strong>) remains active and unaffected.
            </span>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#18191D] mb-1">
              Mandatory Reason (min 5 characters) *
            </label>
            <input
              type="text"
              required
              minLength={5}
              value={globalLogoutReason}
              onChange={(e) => setGlobalLogoutReason(e.target.value)}
              placeholder="e.g. Scheduled security maintenance or emergency reset"
              className="w-full h-10 px-3 border border-[#E3E1DC] rounded-md text-sm"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-[#18191D]">
            <input
              type="checkbox"
              checked={globalLogoutAck}
              onChange={(e) => setGlobalLogoutAck(e.target.checked)}
              className="rounded border-[#E3E1DC] mt-0.5 w-4 h-4 shrink-0"
            />
            <span>I confirm I want to immediately sign out all Admin and Employee accounts.</span>
          </label>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setGlobalLogoutOpen(false)}
              className="h-10 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={globalLogoutBusy}
              className="h-10 px-4 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{globalLogoutBusy ? 'Signing Everyone Out...' : 'Execute Global Logout'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Explicit Organisation Suspension Confirmation Modal */}
      <Modal
        open={suspendOrgModalOpen}
        onClose={() => setSuspendOrgModalOpen(false)}
        title={`Confirm Organisation ${humanizeCode(accessStatus)}`}
        subtitle="Suspending Dragonkite Kenya Ltd immediately invalidates all staff sessions and locks operational sign-in."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3 text-sm text-[#18191D]">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
            <Activity className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              All fleet, client, booking, lease, and accounting data remain intact and untouched. Company Administrators can still submit a payment reference from the lock screen.
            </div>
          </div>
          <div className="text-xs text-[#52555E] break-words">
            <strong>Reason:</strong> {statusChangeReason || '(Please enter an audit reason >= 10 characters)'}
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSuspendOrgModalOpen(false)}
              className="h-11 sm:h-9 px-4 border border-[#E3E1DC] rounded-md text-xs font-medium text-[#52555E]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingOrgAccess}
              onClick={() => submitOrgAccessUpdate(true)}
              className="h-11 sm:h-9 px-4 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{savingOrgAccess ? 'Applying...' : `Confirm ${humanizeCode(accessStatus)}`}</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
