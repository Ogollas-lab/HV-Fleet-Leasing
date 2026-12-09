import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  Power,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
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
  last_login_at: string | null;
}

interface PlatformOverviewResponse {
  orgAccess: OrgAccessFullRow;
  publicOrgAccess: OrgAccessPublicInfo;
  accessHistory: OrgAccessHistoryRow[];
  activeSupportSession: SupportSessionInfo | null;
  supportSessionHistory: SupportSessionHistoryRow[];
  orgUsers: OrgUserMonitorRow[];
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

export function PlatformControlPage({
  user,
  onRefreshSession,
  onOrgAccessUpdated,
}: PlatformControlPageProps) {
  const [data, setData] = useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
  const [suspendModalOpen, setSuspendModalOpen] = useState(false);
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
      setSuspendModalOpen(false);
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
      setSuspendModalOpen(true);
      return;
    }
    void submitOrgAccessUpdate(false);
  };

  const handleRevokeOrgUserSessions = async (target: OrgUserMonitorRow) => {
    setFeedback(null);
    try {
      await apiRequest(`/platform/users/${target.id}/revoke-sessions`, {
        method: 'POST',
        body: JSON.stringify({ reason: `Platform emergency session revocation for @${target.username}` }),
      });
      await loadOverview();
      setFeedback({
        type: 'ok',
        text: `All active sessions for @${target.username} have been invalidated immediately.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to revoke staff sessions.',
      });
    }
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
        Loading Platform Developer Control Console...
      </div>
    );
  }

  const org = data?.orgAccess;
  const activeSupport = data?.activeSupportSession || user.supportSession;

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-[#111214] text-white rounded-xl p-4 sm:p-5 border border-[#F59E0B]/30 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[#F59E0B] text-xs font-semibold uppercase tracking-wider">
            <Terminal className="w-4 h-4" />
            <span>Platform Developer Super Access — {user.username}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-display font-bold mt-1">
            Support Session, Organisation Access &amp; Security Governance
          </h2>
          <p className="text-xs text-white/70 mt-0.5 max-w-2xl">
            Non-impersonating engineering authority for Dragonkite Kenya Ltd. Confidential client, lease, and owner accounting views remain locked until an audited support session is started.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
              activeSupport
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-white/10 text-white/80 border-white/20'
            }`}
          >
            {activeSupport
              ? `Support Active: ${humanizeCode(activeSupport.mode)}`
              : 'Support Mode: Locked (Zero-Trust)'}
          </span>
          {org && (
            <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40">
              Org State: {humanizeCode(org.access_status)}
            </span>
          )}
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

      {/* Diagnostics KPI Row */}
      {data?.diagnostics && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Database Engine</div>
            <div className="text-sm font-semibold text-[#111214] mt-0.5 uppercase">
              {data.diagnostics.databaseEngine}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">RLS Protected Tables</div>
            <div className="text-sm font-mono-num font-bold text-[#111214] mt-0.5">
              {data.diagnostics.rlsTablesConfigured} Tables
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Vehicles / Leases</div>
            <div className="text-sm font-mono-num font-bold text-[#111214] mt-0.5">
              {data.diagnostics.counts.vehicles ?? 0} / {data.diagnostics.counts.leases ?? 0}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Payments / Audit Logs</div>
            <div className="text-sm font-mono-num font-bold text-[#111214] mt-0.5">
              {data.diagnostics.counts.payments ?? 0} / {data.diagnostics.counts.auditLogs ?? 0}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Session Secret</div>
            <div className="text-sm font-semibold text-emerald-700 mt-0.5">
              {data.diagnostics.sessionSecretConfigured ? 'Configured' : 'Dev Ephemeral'}
            </div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-lg p-3">
            <div className="text-[11px] text-[#6C707A]">Developer MFA</div>
            <div
              className={`text-sm font-semibold mt-0.5 ${
                data.diagnostics.mfaEnabled ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {data.diagnostics.mfaEnabled ? 'TOTP Active' : 'Not Enrolled'}
            </div>
          </div>
        </div>
      )}

      {/* Row 1: Support Session Gate + MFA Security */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Audited Support Session Control */}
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
                <label className="block text-xs font-medium text-[#18191D] mb-1">
                  Access Mode
                </label>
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
                <label className="block text-xs font-medium text-[#18191D] mb-1">
                  Ticket Reference
                </label>
                <input
                  type="text"
                  value={supportTicketRef}
                  onChange={(e) => setSupportTicketRef(e.target.value)}
                  placeholder="e.g. SUP-2026-014"
                  className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#18191D] mb-1">
                  Duration (15–240 min)
                </label>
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

        {/* SteveDev TOTP MFA Security Card */}
        <div className="lg:col-span-5 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-[#D97706] shrink-0" />
              <h3 className="text-base font-display font-bold text-[#111214]">
                Developer MFA (TOTP)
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
                Protect unlisted <code className="font-mono-num">/developer-access</code> sign-ins with an Authenticator app (RFC-6238 TOTP).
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

      {/* Row 2: Organisation Billing & Access Lifecycle Control */}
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
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Agreed Amount (KSh)
              </label>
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
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Payment Due Date
              </label>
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
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Support Contact Email
              </label>
              <input
                type="email"
                value={supportContactEmail}
                onChange={(e) => setSupportContactEmail(e.target.value)}
                className="w-full min-h-[42px] sm:h-9 px-2.5 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18191D] mb-1">
                Support Contact Phone
              </label>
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
                Audit Reason for Change {org && accessStatus !== org.access_status ? '(min 10 chars) *' : ''}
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

      {/* Row 3: Staff Session Monitor & Immutable History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-5 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#D97706] shrink-0" />
            <h3 className="text-sm font-display font-bold text-[#111214]">
              Company Staff Session Monitor ({data?.orgUsers.length ?? 0})
            </h3>
          </div>
          <div className="divide-y divide-[#E3E1DC] max-h-80 overflow-y-auto">
            {(data?.orgUsers || []).length === 0 ? (
              <div className="py-4 text-xs text-[#6C707A]">
                No Dragonkite Kenya Ltd staff accounts have been onboarded yet.
              </div>
            ) : (
              data!.orgUsers.map((u) => (
                <div key={u.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#111214] break-words">
                      {u.full_name}{' '}
                      <span className="text-xs font-mono-num text-[#6C707A]">@{u.username}</span>
                    </div>
                    <div className="text-[11px] text-[#6C707A] flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span>{humanizeCode(u.role)}</span>
                      <span>&bull; v{u.session_version}</span>
                      {u.must_change_password === 1 && (
                        <span className="text-amber-700 font-medium">&bull; Temp Password Pending</span>
                      )}
                      {u.is_active === 0 && <span className="text-red-700 font-medium">&bull; Disabled</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeOrgUserSessions(u)}
                    className="min-h-[38px] sm:h-8 px-2.5 rounded border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 self-start sm:self-center"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Revoke</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E3E1DC] rounded-lg p-3.5 sm:p-4 space-y-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#D97706] shrink-0" />
            <h3 className="text-sm font-display font-bold text-[#111214]">
              Organisation Access &amp; Support Session History
            </h3>
          </div>
          {(data?.accessHistory || []).length === 0 ? (
            <div className="py-4 text-xs text-[#6C707A]">
              No access state transitions recorded yet.
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E3E1DC] max-h-80 overflow-y-auto text-xs">
                {data!.accessHistory.map((h) => (
                  <div key={h.id} className="py-2.5 space-y-1">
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
                      @{h.changed_by_username} ({h.changed_by_role})
                    </div>
                    <div className="text-[#18191D] break-words">
                      {h.reason}
                      {h.payment_reference && (
                        <span className="ml-1.5 font-mono-num text-emerald-700">
                          [{h.payment_reference}]
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="border-b border-[#E3E1DC] text-[#6C707A]">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Timestamp</th>
                      <th className="py-2 pr-3 font-medium">Transition</th>
                      <th className="py-2 pr-3 font-medium">Actor</th>
                      <th className="py-2 font-medium">Reason / Ref</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3E1DC]">
                    {data!.accessHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3 whitespace-nowrap text-[#52555E]">
                          {formatDateTime(h.created_at)}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap font-semibold text-[#111214]">
                          {h.previous_status ? `${h.previous_status} → ` : ''}
                          {h.new_status}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap text-[#52555E]">
                          @{h.changed_by_username} ({h.changed_by_role})
                        </td>
                        <td className="py-2 text-[#18191D]">
                          {h.reason}
                          {h.payment_reference && (
                            <span className="ml-1.5 font-mono-num text-emerald-700">
                              [{h.payment_reference}]
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Explicit Suspension Confirmation Modal */}
      <Modal
        open={suspendModalOpen}
        onClose={() => setSuspendModalOpen(false)}
        title={`Confirm Organisation ${humanizeCode(accessStatus)}`}
        subtitle="Suspending Dragonkite Kenya Ltd immediately invalidates all staff sessions and locks operational sign-in."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3 text-sm text-[#18191D]">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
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
              onClick={() => setSuspendModalOpen(false)}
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
