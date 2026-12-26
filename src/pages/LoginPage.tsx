import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Receipt,
  Shield,
  ShieldAlert,
  Terminal,
  User,
  UserCheck,
} from 'lucide-react';
import { ApiError, apiRequest, setSessionToken } from '../api/client';
import type { AuthUser, OrgAccessPublicInfo, UserRole } from '../types';

interface LoginPageProps {
  onLoginSuccess: (
    user: AuthUser,
    orgAccess?: OrgAccessPublicInfo,
    loginPortal?: UserRole
  ) => void;
  setupRequired?: boolean;
  requiresSetupToken?: boolean;
  managementSetupAvailable?: boolean;
  managementSetupRequiresToken?: boolean;
  orgAccess?: OrgAccessPublicInfo | null;
  onOrgAccessUpdate?: (orgAccess: OrgAccessPublicInfo) => void;
}

type PortalRoute = 'CHOOSER' | 'EMPLOYEE' | 'ADMIN' | 'MANAGEMENT';
type RecoveryMode = 'NONE' | 'FORGOT_REQUEST' | 'FORGOT_RESET' | 'SETUP_ADMIN' | 'SETUP_SUPER_ADMIN';

function detectPortalFromPath(pathname: string): PortalRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/system-management' || clean === '/developer-access') return 'MANAGEMENT';
  if (clean === '/admin-login') return 'ADMIN';
  if (clean === '/employee-login') return 'EMPLOYEE';
  return 'CHOOSER';
}

function pathForPortal(portal: PortalRoute): string {
  switch (portal) {
    case 'EMPLOYEE':
      return '/employee-login';
    case 'ADMIN':
      return '/admin-login';
    case 'MANAGEMENT':
      return '/system-management';
    default:
      return '/';
  }
}

function PasswordRulesHint({ password }: { password: string }) {
  const rules = [
    { label: '10+ characters', ok: password.length >= 10 },
    { label: 'Upper & lowercase', ok: /[A-Z]/.test(password) && /[a-z]/.test(password) },
    { label: 'Number (0-9)', ok: /[0-9]/.test(password) },
    { label: 'Symbol (!@#$...)', ok: /[^A-Za-z0-9]/.test(password) },
  ];
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 text-[11px]">
      {rules.map((rule) => (
        <div
          key={rule.label}
          className={`flex items-center gap-1.5 ${rule.ok ? 'text-emerald-400' : 'text-white/45'}`}
        >
          <Check className={`w-3 h-3 shrink-0 ${rule.ok ? 'opacity-100' : 'opacity-30'}`} />
          <span>{rule.label}</span>
        </div>
      ))}
    </div>
  );
}

export function LoginPage({
  onLoginSuccess,
  setupRequired = false,
  requiresSetupToken = false,
  managementSetupAvailable = false,
  managementSetupRequiresToken = false,
  orgAccess = null,
  onOrgAccessUpdate,
}: LoginPageProps) {
  const initialResetToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('resetToken')?.trim() || ''
      : '';

  const [portal, setPortal] = useState<PortalRoute>(() =>
    typeof window !== 'undefined' ? detectPortalFromPath(window.location.pathname) : 'CHOOSER'
  );
  const [recoveryMode, setRecoveryMode] = useState<RecoveryMode>(
    initialResetToken ? 'FORGOT_RESET' : 'NONE'
  );

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaStepRequired, setMfaStepRequired] = useState(false);

  // First-time initial administrator onboarding state (active only when zero company users exist)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');

  // Password recovery state
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Suspension payment notice state
  const [localOrgAccess, setLocalOrgAccess] = useState<OrgAccessPublicInfo | null>(orgAccess);
  const [noticeUsername, setNoticeUsername] = useState('');
  const [noticePassword, setNoticePassword] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [noticeFeedback, setNoticeFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [noticeSubmitting, setNoticeSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLocalOrgAccess(orgAccess);
  }, [orgAccess]);

  useEffect(() => {
    const onPopState = () => {
      setPortal(detectPortalFromPath(window.location.pathname));
      setRecoveryMode('NONE');
      setError(null);
      setMfaCode('');
      setMfaStepRequired(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePortal = (next: PortalRoute) => {
    const targetPath = pathForPortal(next);
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setPortal(next);
    setRecoveryMode('NONE');
    setError(null);
    setStatusMessage(null);
    setPassword('');
    setConfirmPassword('');
    setMfaCode('');
    setMfaStepRequired(false);
    setShowPassword(false);
  };

  const switchRecoveryMode = (next: RecoveryMode) => {
    setRecoveryMode(next);
    setError(null);
    if (next !== 'NONE') setStatusMessage(null);
    if (next !== 'FORGOT_REQUEST') setRecoveryNotice(null);
  };

  const isManagementRoute = portal === 'MANAGEMENT';
  const effectiveOrgAccess = localOrgAccess || orgAccess;
  const isSuspendedGate =
    !isManagementRoute &&
    Boolean(
      effectiveOrgAccess &&
        ['SUSPENDED', 'REACTIVATION_PENDING', 'DEACTIVATED'].includes(effectiveOrgAccess.status)
    );

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (portal === 'CHOOSER') return;
    setError(null);
    setStatusMessage(null);
    setSubmitting(true);

    const apiPortal: UserRole =
      portal === 'MANAGEMENT' ? 'PLATFORM_DEVELOPER' : portal === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';

    try {
      const res = await apiRequest<{
        user: AuthUser;
        loginPortal?: UserRole;
        orgAccess?: OrgAccessPublicInfo;
        sessionToken?: string;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          portal: apiPortal,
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
      onLoginSuccess(res.user, res.orgAccess, res.loginPortal || apiPortal);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.mfaRequired) setMfaStepRequired(true);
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

  const handleSetupSuperAdmin = async (e: React.FormEvent) => {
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
        loginPortal?: UserRole;
        orgAccess?: OrgAccessPublicInfo;
        sessionToken?: string;
      }>('/platform/first-run-setup', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          password,
          ...(managementSetupRequiresToken ? { provisionToken: setupToken } : {}),
        }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      if (res.orgAccess) {
        setLocalOrgAccess(res.orgAccess);
        onOrgAccessUpdate?.(res.orgAccess);
      }
      onLoginSuccess(res.user, res.orgAccess, 'PLATFORM_DEVELOPER');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize Super Admin account.');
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
      onLoginSuccess(res.user, res.orgAccess, 'ADMIN');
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

  const handleRequestRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRecoveryNotice(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: recoveryIdentifier.trim() }),
      });
      setRecoveryNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process recovery request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (resetNewPassword !== resetConfirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: resetToken.trim(),
          newPassword: resetNewPassword,
        }),
      });
      if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      setResetToken('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setPassword('');
      setMfaCode('');
      setMfaStepRequired(false);
      setRecoveryMode('NONE');
      if (portal === 'CHOOSER') {
        navigatePortal('EMPLOYEE');
      }
      setStatusMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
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

  const portalMeta =
    portal === 'ADMIN'
      ? {
          title: 'Admin Login',
          subtitle: 'Executive dashboard, finance, staff access, and reporting.',
          icon: Shield,
          buttonLabel: 'Sign In to Admin Dashboard',
        }
      : portal === 'MANAGEMENT'
      ? {
          title: 'Management System',
          subtitle: 'Restricted system control, diagnostics, and full oversight.',
          icon: Terminal,
          buttonLabel: 'Enter Management System',
        }
      : {
          title: 'Employee Login',
          subtitle: 'Daily fleet operations, bookings, leases, and client service.',
          icon: User,
          buttonLabel: 'Sign In to Employee Dashboard',
        };

  const PortalIcon = portalMeta.icon;

  return (
    <div className="relative min-h-screen w-full overflow-x-clip overflow-y-auto bg-[#111214] text-white flex flex-col items-center justify-center px-4 py-8">
      {/* Subtle Dragonkite Charcoal & Gold Geometric Waves */}
      <svg
        className="pointer-events-none fixed inset-0 w-full h-full opacity-40"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="dk-gold-line" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#92400E" stopOpacity="0.12" />
            <stop offset="50%" stopColor="#F59E0B" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#D97706" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        <path d="M-80,140 Q420,40 1520,210" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="1.5" />
        <path d="M-80,690 Q440,570 920,665 T1520,570" fill="none" stroke="url(#dk-gold-line)" strokeWidth="1.75" />
        <path d="M-80,780 Q500,665 960,755 T1520,655" fill="none" stroke="rgba(245,158,11,0.18)" strokeWidth="1" />
      </svg>

      <div
        className={`relative z-10 w-full ${
          portal === 'CHOOSER' && recoveryMode === 'NONE' && !isSuspendedGate
            ? 'max-w-2xl'
            : 'max-w-md'
        } flex flex-col items-center min-w-0`}
      >
        {/* Company Emblem */}
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="rounded-xl overflow-hidden bg-black border border-[#F59E0B]/25 shadow-2xl">
            <img
              src="/assets/aistudio/company_log_725027e0.jpeg"
              alt="Dragonkite Kenya Ltd — Car Hire & Chauffeur Services"
              className="h-24 sm:h-28 w-auto max-w-full object-contain select-none"
            />
          </div>
          <p className="mt-2.5 text-xs tracking-wide text-white/55">
            Dragonkite Kenya Ltd &middot; Car Hire &amp; Chauffeur Services
          </p>
        </div>

        {/* SUSPENDED / BILLING RECONCILIATION NOTICE */}
        {isSuspendedGate && effectiveOrgAccess ? (
          <div className="w-full max-w-xl bg-[#181A1F]/95 border border-amber-500/35 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-display font-bold text-white">Platform Access Notice</h1>
                <p className="text-xs font-medium text-amber-300 mt-0.5">
                  Status: {effectiveOrgAccess.status.replace(/_/g, ' ')}
                </p>
                <p className="text-xs sm:text-sm text-white/75 mt-1.5 leading-relaxed">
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
                  <span className="text-white/50 block">Latest Reference</span>
                  <span className="font-mono-num font-semibold text-emerald-300">
                    {effectiveOrgAccess.paymentReference}
                  </span>
                </div>
              )}
            </div>

            {effectiveOrgAccess.status !== 'DEACTIVATED' && (
              <form onSubmit={handleSubmitPaymentNotice} className="pt-3 border-t border-white/10 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 uppercase tracking-wide">
                  <Receipt className="w-4 h-4" />
                  <span>Submit Payment Confirmation</span>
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
                    className="h-11 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="password"
                    required
                    value={noticePassword}
                    onChange={(e) => setNoticePassword(e.target.value)}
                    placeholder="Admin Password"
                    aria-label="Administrator Password"
                    className="h-11 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    minLength={4}
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="M-Pesa / Bank Reference"
                    aria-label="Payment Reference"
                    className="h-11 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm font-mono-num text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                    placeholder="Optional note"
                    aria-label="Optional payment note"
                    className="h-11 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white placeholder:text-white/40 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={noticeSubmitting}
                  className="w-full h-11 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{noticeSubmitting ? 'Submitting...' : 'Submit Payment Confirmation'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </form>
            )}
          </div>
        ) : recoveryMode === 'SETUP_ADMIN' && setupRequired && !isManagementRoute ? (
          /* INITIAL ONE-TIME ADMINISTRATOR SETUP */
          <div className="w-full bg-[#181A1F]/95 border border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => switchRecoveryMode('NONE')}
              className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Admin Login</span>
            </button>

            <div className="flex items-center gap-2 text-white">
              <UserCheck className="w-5 h-5 text-[#F59E0B] shrink-0" />
              <h1 className="text-lg sm:text-xl font-display font-bold">Initial Administrator Setup</h1>
            </div>
            <p className="text-xs sm:text-sm text-white/65 mt-1 leading-relaxed">
              Create the primary Administrator account for Dragonkite Kenya Ltd. This one-time setup closes once completed.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSetupAdmin} className="mt-4 space-y-3">
              <div>
                <label htmlFor="setup-fullname" className="block text-xs font-medium text-white/80 mb-1">
                  Full Name
                </label>
                <input
                  id="setup-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full legal name"
                  className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="setup-username" className="block text-xs font-medium text-white/80 mb-1">
                    Username
                  </label>
                  <input
                    id="setup-username"
                    type="text"
                    required
                    minLength={3}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. director"
                    className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="setup-email" className="block text-xs font-medium text-white/80 mb-1">
                    Work Email
                  </label>
                  <input
                    id="setup-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@dragonkite.co.ke"
                    className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="setup-password" className="block text-xs font-medium text-white/80 mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="setup-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full h-11 pl-3 pr-11 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-white/55 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="setup-confirm" className="block text-xs font-medium text-white/80 mb-1">
                  Confirm Password
                </label>
                <input
                  id="setup-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <PasswordRulesHint password={password} />

              {requiresSetupToken && (
                <div>
                  <label htmlFor="setup-token" className="block text-xs font-medium text-white/80 mb-1">
                    Initial Setup Token
                  </label>
                  <input
                    id="setup-token"
                    type="password"
                    required
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    placeholder="Enter setup authorisation token"
                    className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm font-mono-num text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                <span>{submitting ? 'Creating Administrator...' : 'Create Administrator Account'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </form>
          </div>
        ) : recoveryMode === 'FORGOT_REQUEST' ? (
          /* PASSWORD RECOVERY — REQUEST */
          <div className="w-full bg-[#181A1F]/95 border border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => switchRecoveryMode('NONE')}
              className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to sign in</span>
            </button>

            <h1 className="text-xl font-display font-bold text-white">Reset Your Password</h1>
            <p className="text-xs sm:text-sm text-white/65 mt-1 leading-relaxed">
              Enter your username or work email to request a recovery code.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
              >
                {error}
              </div>
            )}

            {recoveryNotice ? (
              <div className="mt-4 space-y-4">
                <div
                  role="status"
                  className="p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-500/35 text-xs sm:text-sm text-emerald-100 flex items-start gap-2.5 leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{recoveryNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => switchRecoveryMode('FORGOT_RESET')}
                  className="w-full h-11 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <span>I Have a Recovery Code</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            ) : (
              <form onSubmit={handleRequestRecovery} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="recovery-identifier" className="block text-xs font-medium text-white/80 mb-1.5">
                    Username or Email
                  </label>
                  <input
                    id="recovery-identifier"
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    value={recoveryIdentifier}
                    onChange={(e) => {
                      setRecoveryIdentifier(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Enter username or work email"
                    className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  <span>{submitting ? 'Submitting Request...' : 'Request Recovery Code'}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => switchRecoveryMode('FORGOT_RESET')}
                  className="w-full h-10 text-xs font-medium text-white/65 hover:text-[#F59E0B] transition-colors"
                >
                  Already have a recovery code? Enter it here
                </button>
              </form>
            )}
          </div>
        ) : recoveryMode === 'FORGOT_RESET' ? (
          /* PASSWORD RECOVERY — COMPLETE */
          <div className="w-full bg-[#181A1F]/95 border border-white/10 rounded-2xl p-5 sm:p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => switchRecoveryMode('NONE')}
              className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to sign in</span>
            </button>

            <h1 className="text-xl font-display font-bold text-white">Choose a New Password</h1>
            <p className="text-xs sm:text-sm text-white/65 mt-1 leading-relaxed">
              Enter your single-use recovery code and set a new password.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleCompleteReset} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="reset-token" className="block text-xs font-medium text-white/80 mb-1.5">
                  Recovery Code
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  autoFocus={!resetToken}
                  value={resetToken}
                  onChange={(e) => {
                    setResetToken(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Paste your recovery code"
                  className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm font-mono-num text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="reset-new-password" className="block text-xs font-medium text-white/80 mb-1.5">
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="reset-new-password"
                    type={showResetPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={resetNewPassword}
                    onChange={(e) => {
                      setResetNewPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Create a strong password"
                    className="w-full h-11 pl-3 pr-11 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((v) => !v)}
                    aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-white/55 hover:text-white"
                  >
                    {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="reset-confirm-password" className="block text-xs font-medium text-white/80 mb-1.5">
                  Confirm New Password
                </label>
                <input
                  id="reset-confirm-password"
                  type={showResetPassword ? 'text' : 'password'}
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={resetConfirmPassword}
                  onChange={(e) => setResetConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <PasswordRulesHint password={resetNewPassword} />

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                <span>{submitting ? 'Updating Password...' : 'Update Password'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </form>
          </div>
        ) : portal === 'CHOOSER' ? (
          /* PUBLIC MAIN LOGIN INTERFACE — ONLY Employee Login & Admin Login (Management System is hidden) */
          <div className="w-full flex flex-col items-center">
            {effectiveOrgAccess?.status === 'PAYMENT_PENDING' && (
              <div className="w-full mb-5 p-3 rounded-xl bg-amber-950/70 border border-amber-500/40 flex items-start gap-2.5 text-xs text-amber-100">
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

            <h1 className="text-xl sm:text-2xl font-display font-bold text-white text-center">
              Sign In to Dragonkite Kenya Ltd
            </h1>
            <p className="text-xs sm:text-sm text-white/60 mt-1 text-center">
              Choose your portal to continue
            </p>

            <div className="mt-6 w-full grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
              <button
                type="button"
                onClick={() => navigatePortal('EMPLOYEE')}
                className="group bg-[#181A1F]/95 hover:bg-[#1E2128] border border-white/10 hover:border-[#F59E0B]/55 rounded-2xl p-6 sm:p-7 flex flex-col items-center text-center transition-all shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                <div className="w-14 h-14 rounded-full bg-white/10 border border-white/10 flex items-center justify-center mb-4 group-hover:border-[#F59E0B]/45 transition-colors">
                  <User className="w-6 h-6 text-white" />
                </div>
                <div className="text-lg font-display font-bold text-white">Employee Login</div>
                <div className="text-xs sm:text-sm text-white/60 mt-1 leading-relaxed">
                  Bookings, leases, clients, and daily operations
                </div>
                <div className="mt-5 w-10 h-10 rounded-full bg-[#F59E0B] group-hover:bg-[#FBBF24] text-[#111214] flex items-center justify-center transition-transform group-hover:scale-105 shadow-md">
                  <ChevronRight className="w-5 h-5 stroke-[2.5]" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigatePortal('ADMIN')}
                className="group bg-[#181A1F]/95 hover:bg-[#1E2128] border border-white/10 hover:border-[#F59E0B]/55 rounded-2xl p-6 sm:p-7 flex flex-col items-center text-center transition-all shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                <div className="w-14 h-14 rounded-full bg-white/10 border border-white/10 flex items-center justify-center mb-4 group-hover:border-[#F59E0B]/45 transition-colors">
                  <Shield className="w-6 h-6 text-white" />
                </div>
                <div className="text-lg font-display font-bold text-white">Admin Login</div>
                <div className="text-xs sm:text-sm text-white/60 mt-1 leading-relaxed">
                  Finance, staff access, reports, and oversight
                </div>
                <div className="mt-5 w-10 h-10 rounded-full bg-[#F59E0B] group-hover:bg-[#FBBF24] text-[#111214] flex items-center justify-center transition-transform group-hover:scale-105 shadow-md">
                  <ChevronRight className="w-5 h-5 stroke-[2.5]" />
                </div>
              </button>
            </div>
          </div>
        ) : (
          /* DEDICATED PORTAL SIGN-IN FORM (Employee Login, Admin Login, or hidden /system-management) */
          <div
            className={`w-full bg-[#181A1F]/95 border ${
              isManagementRoute ? 'border-[#F59E0B]/35' : 'border-white/10'
            } rounded-2xl p-5 sm:p-6 shadow-2xl`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <button
                type="button"
                onClick={() => navigatePortal('CHOOSER')}
                className="inline-flex items-center gap-1.5 min-h-[36px] text-xs text-white/65 hover:text-[#F59E0B] transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isManagementRoute ? 'Return to main login' : 'All login options'}</span>
              </button>
              {isManagementRoute && (
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F59E0B]">
                  Restricted
                </span>
              )}
            </div>

            {effectiveOrgAccess?.status === 'PAYMENT_PENDING' && !isManagementRoute && (
              <div className="mb-4 p-3 rounded-lg bg-amber-950/70 border border-amber-500/35 flex items-start gap-2.5 text-xs text-amber-100">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-amber-300">Billing Notice: </span>
                  {effectiveOrgAccess.notice || 'Service payment is pending reconciliation.'}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
                <PortalIcon className="w-4 h-4 text-[#F59E0B]" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl font-display font-bold text-white leading-tight">
                  {portalMeta.title}
                </h1>
                <p className="text-xs text-white/60 mt-0.5">{portalMeta.subtitle}</p>
              </div>
            </div>

            {statusMessage && (
              <div
                role="status"
                className="mt-4 p-3 rounded-lg bg-emerald-950/65 border border-emerald-500/35 text-xs sm:text-sm text-emerald-100 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{statusMessage}</span>
              </div>
            )}

            {isManagementRoute && managementSetupAvailable && (
              <div className="mt-4 p-3 rounded-lg bg-amber-950/75 border border-[#F59E0B]/45 space-y-2 text-xs text-amber-100">
                <div className="font-semibold text-[#F59E0B]">
                  No Super Admin Account Found in This Database
                </div>
                <p className="text-amber-100/85 leading-relaxed">
                  That&apos;s why sign-in returns &ldquo;Invalid username or password.&rdquo; — the{' '}
                  <strong className="text-white">SteveDev</strong> account has not been initialized in the active database yet. Set your personal password below once to unlock the Management System.
                </p>
                <form onSubmit={handleSetupSuperAdmin} className="space-y-2.5 pt-1">
                  <div>
                    <label htmlFor="sa-setup-email" className="block text-[11px] font-medium text-white/85 mb-1">
                      Your Email Address *
                    </label>
                    <input
                      id="sa-setup-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="sa-setup-password" className="block text-[11px] font-medium text-white/85 mb-1">
                      Set SteveDev Password *
                    </label>
                    <div className="relative">
                      <input
                        id="sa-setup-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={10}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 10 chars, upper, lower, digit & symbol"
                        className="w-full h-10 pl-3 pr-10 bg-[#111214] border border-white/15 rounded-lg text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-0 top-0 h-10 w-10 flex items-center justify-center text-white/55 hover:text-white"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="sa-setup-confirm" className="block text-[11px] font-medium text-white/85 mb-1">
                      Confirm Password *
                    </label>
                    <input
                      id="sa-setup-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={10}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repeat password"
                      className="w-full h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                  {managementSetupRequiresToken && (
                    <div>
                      <label htmlFor="sa-setup-token" className="block text-[11px] font-medium text-white/85 mb-1">
                        Server Provisioning Token *
                      </label>
                      <input
                        id="sa-setup-token"
                        type="password"
                        required
                        value={setupToken}
                        onChange={(e) => setSetupToken(e.target.value)}
                        placeholder="Enter server provisioning token"
                        className="w-full h-10 px-3 bg-[#111214] border border-white/15 rounded-lg text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none"
                      />
                    </div>
                  )}
                  <PasswordRulesHint password={password} />
                  {error && (
                    <div role="alert" className="p-2 rounded bg-red-950/80 border border-red-500/40 text-xs text-red-200">
                      {error}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-10 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>{submitting ? 'Initializing SteveDev...' : 'Initialize SteveDev & Sign In'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </form>
              </div>
            )}

            {error && !(isManagementRoute && managementSetupAvailable) && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-red-950/75 border border-red-500/40 text-xs sm:text-sm text-red-200"
              >
                {error}
              </div>
            )}

            {!(isManagementRoute && managementSetupAvailable) && (
              <form onSubmit={handleSignIn} className="mt-5 space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs font-medium text-white/80 mb-1.5">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  required
                  autoFocus
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter your username"
                  className="w-full h-11 px-3 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none transition-colors"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="text-xs font-medium text-white/80">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchRecoveryMode('FORGOT_REQUEST')}
                    className="text-xs font-medium text-[#F59E0B] hover:text-[#FBBF24] hover:underline focus-visible:outline-1 focus-visible:outline-[#F59E0B] rounded"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Enter your password"
                    className="w-full h-11 pl-3 pr-11 bg-[#111214] border border-white/15 rounded-lg text-base sm:text-sm text-white placeholder:text-white/35 focus:border-[#F59E0B] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-white/55 hover:text-white transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mfaStepRequired && (
                <div>
                  <label htmlFor="login-mfa" className="block text-xs font-medium text-amber-300 mb-1.5">
                    6-Digit Verification Code
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-amber-400 absolute left-3 top-3.5" />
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
                      className="w-full h-11 pl-9 pr-3 rounded-lg bg-[#111214] border border-amber-500/45 text-base sm:text-sm font-mono-num tabular-nums tracking-widest text-white placeholder:text-white/30 focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                <span>{submitting ? 'Signing In...' : portalMeta.buttonLabel}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              </form>
            )}

            {portal === 'ADMIN' && setupRequired && (
              <div className="mt-4 pt-4 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
                <span className="text-white/55">New installation?</span>
                <button
                  type="button"
                  onClick={() => switchRecoveryMode('SETUP_ADMIN')}
                  className="text-[#F59E0B] hover:text-[#FBBF24] hover:underline font-medium"
                >
                  Initial Admin Setup
                </button>
              </div>
            )}

            {portal === 'EMPLOYEE' && setupRequired && (
              <div className="mt-4 pt-4 border-t border-white/10 text-xs text-amber-200/85">
                No Administrator account exists yet. Open{' '}
                <button
                  type="button"
                  onClick={() => navigatePortal('ADMIN')}
                  className="text-[#F59E0B] hover:underline font-medium"
                >
                  Admin Login
                </button>{' '}
                to complete initial setup.
              </div>
            )}
          </div>
        )}

        <footer className="mt-6 text-xs text-white/45 text-center">
          Dragonkite Kenya Ltd &copy; 2026 &middot; Your Journey. Our Priority.
        </footer>
      </div>
    </div>
  );
}
