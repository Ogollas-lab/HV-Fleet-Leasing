import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  KeyRound,
  Lock,
  Receipt,
  Shield,
  ShieldAlert,
  Terminal,
  User,
  UserCheck,
} from 'lucide-react';
import { ApiError, apiRequest, setSessionToken } from '../api/client';
import type { AuthUser, OrgAccessPublicInfo } from '../types';

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser, orgAccess?: OrgAccessPublicInfo) => void;
  setupRequired?: boolean;
  requiresSetupToken?: boolean;
  orgAccess?: OrgAccessPublicInfo | null;
  onOrgAccessUpdate?: (orgAccess: OrgAccessPublicInfo) => void;
}

type SelectedPortal = 'EMPLOYEE' | 'ADMIN' | null;

export function LoginPage({
  onLoginSuccess,
  setupRequired = false,
  requiresSetupToken = false,
  orgAccess = null,
  onOrgAccessUpdate,
}: LoginPageProps) {
  const isDeveloperRoute =
    typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === '/developer-access';

  const [selectedPortal, setSelectedPortal] = useState<SelectedPortal>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaStepRequired, setMfaStepRequired] = useState(false);

  // First-time initial administrator onboarding state (active only when zero company users exist)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');

  // Suspension payment notice state
  const [localOrgAccess, setLocalOrgAccess] = useState<OrgAccessPublicInfo | null>(orgAccess);
  const [noticeUsername, setNoticeUsername] = useState('');
  const [noticePassword, setNoticePassword] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [noticeFeedback, setNoticeFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [noticeSubmitting, setNoticeSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [bypassSetupSignIn, setBypassSetupSignIn] = useState(false);

  useEffect(() => {
    setLocalOrgAccess(orgAccess);
  }, [orgAccess]);

  const effectiveOrgAccess = localOrgAccess || orgAccess;
  const isSuspendedGate =
    !isDeveloperRoute &&
    Boolean(effectiveOrgAccess && ['SUSPENDED', 'REACTIVATION_PENDING', 'DEACTIVATED'].includes(effectiveOrgAccess.status));

  const handlePortalSelect = (portal: 'EMPLOYEE' | 'ADMIN') => {
    setSelectedPortal(portal);
    setError(null);
    setUsername('');
    setPassword('');
    setConfirmPassword('');
    setMfaCode('');
    setMfaStepRequired(false);
    setBypassSetupSignIn(false);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const portal = isDeveloperRoute ? 'PLATFORM_DEVELOPER' : selectedPortal;
    if (!portal) {
      setError('Please select a login type first.');
      setSubmitting(false);
      return;
    }

    try {
      const res = await apiRequest<{
        user: AuthUser;
        orgAccess?: OrgAccessPublicInfo;
        sessionToken?: string;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          portal,
          ...(mfaCode.trim() ? { mfaCode: mfaCode.trim() } : {}),
        }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      if (res.orgAccess) {
        setLocalOrgAccess(res.orgAccess);
        onOrgAccessUpdate?.(res.orgAccess);
      }
      onLoginSuccess(res.user, res.orgAccess);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.mfaRequired) {
          setMfaStepRequired(true);
        }
        if (err.orgAccess) {
          setLocalOrgAccess(err.orgAccess);
          onOrgAccessUpdate?.(err.orgAccess);
        }
      }
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        user: AuthUser;
        orgAccess?: OrgAccessPublicInfo;
        sessionToken?: string;
      }>('/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          username,
          email,
          password,
          ...(requiresSetupToken ? { setupToken } : {}),
        }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      if (res.orgAccess) {
        setLocalOrgAccess(res.orgAccess);
        onOrgAccessUpdate?.(res.orgAccess);
      }
      onLoginSuccess(res.user, res.orgAccess);
    } catch (err) {
      if (err instanceof ApiError && err.orgAccess) {
        setLocalOrgAccess(err.orgAccess);
        onOrgAccessUpdate?.(err.orgAccess);
      }
      setError(err instanceof Error ? err.message : 'Unable to complete administrator setup.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitPaymentNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setNoticeFeedback(null);
    setNoticeSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; orgAccess: OrgAccessPublicInfo }>(
        '/organisation/submit-payment-notice',
        {
          method: 'POST',
          body: JSON.stringify({
            username: noticeUsername,
            password: noticePassword,
            paymentReference: paymentRef,
            note: paymentNote,
          }),
        }
      );
      setLocalOrgAccess(res.orgAccess);
      onOrgAccessUpdate?.(res.orgAccess);
      setNoticePassword('');
      setNoticeFeedback({
        type: 'ok',
        text: `Payment confirmation reference ${res.orgAccess.paymentReference || paymentRef} recorded. Account status is now REACTIVATION PENDING for verification.`,
      });
    } catch (err) {
      setNoticeFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to submit payment confirmation.',
      });
    } finally {
      setNoticeSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-clip overflow-y-auto bg-[#111214] text-white flex flex-col items-center justify-center px-3 sm:px-4 py-5 sm:py-8">
      {/* Subtle Dragonkite Charcoal & Gold Geometric Waves */}
      <svg
        className="pointer-events-none fixed inset-0 w-full h-full opacity-45"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="dk-gold-line" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#92400E" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#F59E0B" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#D97706" stopOpacity="0.15" />
          </linearGradient>
        </defs>
        <path d="M-80,120 Q420,20 1520,210" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1.5" />
        <path d="M-80,680 Q440,560 920,660 T1520,560" fill="none" stroke="url(#dk-gold-line)" strokeWidth="2" />
        <path d="M-80,760 Q500,650 960,740 T1520,640" fill="none" stroke="rgba(245,158,11,0.22)" strokeWidth="1.2" />
        <path d="M-80,835 Q540,730 1000,820 T1520,730" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
      </svg>

      <div className="relative z-10 w-full max-w-2xl flex flex-col items-center min-w-0">
        {/* Company Emblem / Logo */}
        <div className="mb-3.5 sm:mb-5 flex flex-col items-center text-center max-w-full">
          <div className="rounded-xl overflow-hidden bg-black border border-[#F59E0B]/25 shadow-2xl max-w-full">
            <img
              src="/assets/aistudio/company_log_725027e0.jpeg"
              alt="Dragonkite Kenya Ltd — Car Hire & Chauffeur Services"
              className="h-24 sm:h-36 md:h-44 w-auto max-w-full object-contain select-none"
            />
          </div>
        </div>

        {/* SUSPENDED / BILLING RECONCILIATION NOTICE */}
        {isSuspendedGate && effectiveOrgAccess ? (
          <div className="w-full max-w-xl bg-[#181A1F]/95 border border-amber-500/35 rounded-2xl p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg font-display font-bold text-white">
                    Dragonkite Kenya Ltd — Platform Access Notice
                  </h1>
                  <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    {effectiveOrgAccess.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-white/75 mt-1 leading-relaxed">
                  {effectiveOrgAccess.notice ||
                    'Organisation sign-in is temporarily restricted pending service payment reconciliation. All fleet, client, lease, and financial records remain safely preserved.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-black/35 border border-white/10 text-xs">
              {effectiveOrgAccess.agreedAmountKsh !== null && (
                <div>
                  <span className="text-white/50 block">Agreed Service Fee</span>
                  <span className="font-mono-num font-semibold text-amber-300 text-sm">
                    KSh {Number(effectiveOrgAccess.agreedAmountKsh).toLocaleString('en-KE')}
                  </span>
                </div>
              )}
              {effectiveOrgAccess.paymentDueDate && (
                <div>
                  <span className="text-white/50 block">Billing Due Date</span>
                  <span className="font-medium text-white">{effectiveOrgAccess.paymentDueDate}</span>
                </div>
              )}
              <div>
                <span className="text-white/50 block">Grace Period</span>
                <span className="font-medium text-white">
                  {effectiveOrgAccess.gracePeriodDays} days
                  {effectiveOrgAccess.gracePeriodEndsAt ? ` (ended ${effectiveOrgAccess.gracePeriodEndsAt})` : ''}
                </span>
              </div>
              {effectiveOrgAccess.paymentReference && (
                <div>
                  <span className="text-white/50 block">Latest Submitted Reference</span>
                  <span className="font-mono-num font-semibold text-emerald-300">
                    {effectiveOrgAccess.paymentReference}
                  </span>
                </div>
              )}
            </div>

            {effectiveOrgAccess.paymentPolicySummary && (
              <div className="text-xs text-white/70 bg-white/5 border border-white/10 rounded-lg p-3 leading-relaxed">
                <span className="font-semibold text-white">Billing Policy: </span>
                {effectiveOrgAccess.paymentPolicySummary}
              </div>
            )}

            {(effectiveOrgAccess.supportContactEmail || effectiveOrgAccess.supportContactPhone) && (
              <div className="text-xs text-white/65 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  <strong className="text-white/85">Support Desk:</strong>{' '}
                  {effectiveOrgAccess.supportContactEmail || 'support@dragonkite.platform'}
                </span>
                {effectiveOrgAccess.supportContactPhone && <span>{effectiveOrgAccess.supportContactPhone}</span>}
              </div>
            )}

            {effectiveOrgAccess.status !== 'DEACTIVATED' && (
              <form
                onSubmit={handleSubmitPaymentNotice}
                className="pt-3 border-t border-white/10 space-y-3"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 uppercase tracking-wide">
                  <Receipt className="w-4 h-4" />
                  <span>Submit Payment Confirmation Reference (Administrator)</span>
                </div>

                {noticeFeedback && (
                  <div
                    role="alert"
                    className={`p-2.5 rounded-lg text-xs border ${
                      noticeFeedback.type === 'ok'
                        ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                        : 'bg-red-950/70 border-red-500/40 text-red-200'
                    }`}
                  >
                    {noticeFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={noticeUsername}
                    onChange={(e) => setNoticeUsername(e.target.value)}
                    placeholder="Admin Username"
                    aria-label="Administrator Username"
                    className="h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="password"
                    required
                    value={noticePassword}
                    onChange={(e) => setNoticePassword(e.target.value)}
                    placeholder="Admin Password"
                    aria-label="Administrator Password"
                    className="h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    minLength={4}
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="M-Pesa / Bank Reference (e.g. QWE8492KL)"
                    aria-label="Payment Reference"
                    className="h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm font-mono-num text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                    placeholder="Optional payment note"
                    aria-label="Optional payment note"
                    className="h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={noticeSubmitting}
                  className="w-full h-11 sm:h-10 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{noticeSubmitting ? 'Submitting Payment Reference...' : 'Submit Payment Confirmation'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </form>
            )}
          </div>
        ) : isDeveloperRoute ? (
          /* UNLISTED PLATFORM DEVELOPER ACCESS PORTAL (/developer-access) */
          <div className="w-full max-w-md bg-[#181A1F]/95 border border-[#F59E0B]/30 rounded-2xl p-4 sm:p-6 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-[#F59E0B]">
                <Terminal className="w-4 h-4 shrink-0" />
                <span className="text-xs font-semibold uppercase tracking-wider">Platform Super Access</span>
              </div>
              <a
                href="/"
                className="text-xs text-white/60 hover:text-white transition-colors min-h-[32px] inline-flex items-center"
              >
                Company Portal &rarr;
              </a>
            </div>
            <h1 className="text-lg sm:text-xl font-display font-bold text-white">
              Developer Maintenance &amp; Governance
            </h1>
            <p className="text-xs text-white/65 mt-1">
              Restricted portal for platform developer support, diagnostics, and organisation access governance.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-2.5 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSignIn} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="dev-username" className="block text-xs font-medium text-white/80 mb-1">
                  Developer Username
                </label>
                <input
                  id="dev-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter developer username"
                  className="w-full h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="dev-password" className="block text-xs font-medium text-white/80 mb-1">
                  Password
                </label>
                <input
                  id="dev-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              {mfaStepRequired && (
                <div>
                  <label htmlFor="dev-mfa" className="block text-xs font-medium text-amber-300 mb-1">
                    Authenticator 6-Digit MFA Code *
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-amber-400 absolute left-3 top-3.5 sm:top-3" />
                    <input
                      id="dev-mfa"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      autoFocus
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg bg-[#111214] border border-amber-500/45 text-base sm:text-sm font-mono-num tracking-widest text-white placeholder:text-white/30 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 sm:h-10 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <span>{submitting ? 'Verifying Super Access...' : 'Sign In to Platform Console'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </form>
          </div>
        ) : (
          /* PUBLIC DRAGONKITE KENYA LTD LOGIN PORTAL */
          <>
            {effectiveOrgAccess?.status === 'PAYMENT_PENDING' && (
              <div className="w-full max-w-2xl mb-4 p-3 rounded-xl bg-amber-950/70 border border-amber-500/40 flex items-start gap-2.5 text-xs text-amber-100">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-amber-300">Billing Reminder: </span>
                  {effectiveOrgAccess.notice || 'Service payment is pending reconciliation.'}
                  {effectiveOrgAccess.gracePeriodEndsAt && (
                    <span className="ml-1 text-amber-200/90">
                      (Grace period ends {effectiveOrgAccess.gracePeriodEndsAt})
                    </span>
                  )}
                </div>
              </div>
            )}

            {selectedPortal === null ? (
              <div className="w-full flex flex-col items-center">
                <h1 className="text-lg sm:text-2xl font-display font-bold text-white text-center px-2">
                  Welcome to the Dragon Kite Management System
                </h1>
                <p className="text-xs sm:text-sm text-white/65 mt-1 text-center">
                  Select your login type to continue
                </p>

                <div className="mt-4 sm:mt-6 w-full max-w-2xl grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-5">
                  <button
                    type="button"
                    onClick={() => handlePortalSelect('EMPLOYEE')}
                    className="group bg-[#181A1F]/95 hover:bg-[#1E2128] border border-white/10 hover:border-[#F59E0B]/50 rounded-2xl p-5 sm:p-7 flex flex-col items-center text-center transition-all shadow-xl"
                  >
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/10 border border-white/10 flex items-center justify-center mb-3 sm:mb-4 group-hover:border-[#F59E0B]/40 transition-colors">
                      <User className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                    </div>
                    <div className="text-base sm:text-lg font-display font-bold text-white">Employee</div>
                    <div className="text-xs sm:text-sm text-white/60 mt-1">Daily operations</div>
                    <div className="mt-4 sm:mt-5 w-10 h-10 rounded-full bg-[#F59E0B] group-hover:bg-[#FBBF24] text-[#111214] flex items-center justify-center transition-transform group-hover:scale-105 shadow-md">
                      <ChevronRight className="w-5 h-5 stroke-[2.5]" />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePortalSelect('ADMIN')}
                    className="group bg-[#181A1F]/95 hover:bg-[#1E2128] border border-white/10 hover:border-[#F59E0B]/50 rounded-2xl p-5 sm:p-7 flex flex-col items-center text-center transition-all shadow-xl"
                  >
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/10 border border-white/10 flex items-center justify-center mb-3 sm:mb-4 group-hover:border-[#F59E0B]/40 transition-colors">
                      <Shield className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                    </div>
                    <div className="text-base sm:text-lg font-display font-bold text-white">Administrator</div>
                    <div className="text-xs sm:text-sm text-white/60 mt-1">Full access</div>
                    <div className="mt-4 sm:mt-5 w-10 h-10 rounded-full bg-[#F59E0B] group-hover:bg-[#FBBF24] text-[#111214] flex items-center justify-center transition-transform group-hover:scale-105 shadow-md">
                      <ChevronRight className="w-5 h-5 stroke-[2.5]" />
                    </div>
                  </button>
                </div>
              </div>
            ) : selectedPortal === 'ADMIN' && setupRequired && !bypassSetupSignIn ? (
              <div className="w-full max-w-lg bg-[#181A1F]/95 border border-white/10 rounded-2xl p-4 sm:p-6 shadow-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setSelectedPortal(null)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to login types</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBypassSetupSignIn(true);
                      setError(null);
                    }}
                    className="inline-flex items-center min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors"
                  >
                    Sign in to existing account &rarr;
                  </button>
                </div>

                <div className="flex items-center gap-2 text-white">
                  <UserCheck className="w-5 h-5 text-[#F59E0B] shrink-0" />
                  <h2 className="text-lg sm:text-xl font-display font-bold">Initial Administrator Setup</h2>
                </div>
                <p className="text-xs sm:text-sm text-white/65 mt-1">
                  Create the primary Dragonkite Kenya Ltd Administrator account to initialize the workspace. This one-time setup closes permanently once completed.
                </p>

                {error && (
                  <div
                    role="alert"
                    className="mt-3 p-2.5 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
                  >
                    {error}
                  </div>
                )}

                <form onSubmit={handleSetupAdmin} className="mt-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="setup-fullname" className="block text-xs font-medium text-white/80 mb-1">
                        Full Name *
                      </label>
                      <input
                        id="setup-fullname"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Full legal name"
                        className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="setup-username" className="block text-xs font-medium text-white/80 mb-1">
                        Username *
                      </label>
                      <input
                        id="setup-username"
                        type="text"
                        required
                        minLength={3}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="e.g. director"
                        className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm font-mono-num text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="setup-email" className="block text-xs font-medium text-white/80 mb-1">
                      Work Email *
                    </label>
                    <input
                      id="setup-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@dragonkite.co.ke"
                      className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="setup-password" className="block text-xs font-medium text-white/80 mb-1">
                        Password *
                      </label>
                      <input
                        id="setup-password"
                        type="password"
                        required
                        minLength={10}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 10 chars, mixed + symbol"
                        className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="setup-confirm" className="block text-xs font-medium text-white/80 mb-1">
                        Confirm Password *
                      </label>
                      <input
                        id="setup-confirm"
                        type="password"
                        required
                        minLength={10}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                  </div>

                  {requiresSetupToken && (
                    <div>
                      <label htmlFor="setup-token" className="block text-xs font-medium text-white/80 mb-1">
                        Initial Setup Authorisation Token *
                      </label>
                      <input
                        id="setup-token"
                        type="password"
                        required
                        value={setupToken}
                        onChange={(e) => setSetupToken(e.target.value)}
                        placeholder="Enter initial administrator setup token"
                        className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm font-mono-num text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                  )}

                  <p className="text-[11px] text-white/55">
                    Password policy: minimum 10 characters including uppercase, lowercase, a digit, and a symbol.
                  </p>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 sm:h-10 px-4 bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{submitting ? 'Creating Administrator...' : 'Create Administrator & Enter Workspace'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </form>
              </div>
            ) : (
              <div className="w-full max-w-md bg-[#181A1F]/95 border border-white/10 rounded-2xl p-4 sm:p-6 shadow-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <button
                    type="button"
                    onClick={() => setSelectedPortal(null)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to login types</span>
                  </button>
                  <span className="px-2.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/35 text-[11px] font-semibold">
                    {selectedPortal === 'ADMIN' ? 'Administrator Portal' : 'Employee Portal'}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-white">
                  <Lock className="w-4 h-4 text-[#F59E0B] shrink-0" />
                  <h2 className="text-lg sm:text-xl font-display font-bold">
                    {selectedPortal === 'ADMIN' ? 'Administrator Sign In' : 'Employee Sign In'}
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-white/65 mt-1">
                  {selectedPortal === 'ADMIN'
                    ? 'Enter your Administrator credentials for full operational, financial, and staff control.'
                    : 'Enter your assigned staff credentials for daily fleet operations.'}
                </p>

                {selectedPortal === 'EMPLOYEE' && setupRequired && (
                  <div className="mt-3 p-2.5 rounded-lg bg-amber-950/70 border border-amber-500/35 text-xs text-amber-200">
                    The primary Administrator account has not been created yet. Select Administrator to complete initial setup first.
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="mt-3 p-2.5 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
                  >
                    {error}
                  </div>
                )}

                <form onSubmit={handleSignIn} className="mt-4 space-y-3.5">
                  <div>
                    <label htmlFor="login-username" className="block text-xs font-medium text-white/80 mb-1">
                      Username
                    </label>
                    <input
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      required
                      autoFocus
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Enter username"
                      className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="login-password" className="block text-xs font-medium text-white/80 mb-1">
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full h-11 sm:h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  {mfaStepRequired && (
                    <div>
                      <label htmlFor="login-mfa" className="block text-xs font-medium text-amber-300 mb-1">
                        Authenticator 6-Digit MFA Code *
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-amber-400 absolute left-3 top-3.5 sm:top-3" />
                        <input
                          id="login-mfa"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          required
                          autoFocus
                          value={mfaCode}
                          onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="123456"
                          className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg bg-[#111214] border border-amber-500/45 text-base sm:text-sm font-mono-num tracking-widest text-white placeholder:text-white/30 focus:border-[#F59E0B] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 sm:h-10 px-4 bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{submitting ? 'Verifying Credentials...' : 'Sign In'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </form>

                {selectedPortal === 'ADMIN' && setupRequired && bypassSetupSignIn ? (
                  <p className="mt-4 pt-3 border-t border-white/10 text-xs text-white/55 flex items-center justify-between gap-2">
                    <span>Need to initialize the company Administrator?</span>
                    <button
                      type="button"
                      onClick={() => setBypassSetupSignIn(false)}
                      className="text-[#F59E0B] hover:underline font-medium"
                    >
                      Open Initial Setup
                    </button>
                  </p>
                ) : (
                  <p className="mt-4 pt-3 border-t border-white/10 text-xs text-white/55">
                    Staff accounts are provisioned and managed by your Dragonkite Kenya Ltd Administrator.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        <footer className="mt-6 sm:mt-8 text-xs text-white/50 text-center">
          Dragon Kite Car Hire &copy; 2026
        </footer>
      </div>
    </div>
  );
}
