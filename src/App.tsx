import { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import {
  apiRequest,
  setOrgSuspendedHandler,
  setSessionToken,
  setUnauthorizedHandler,
} from './api/client';
import type { AuthUser, NotificationRecord, OrgAccessPublicInfo } from './types';
import { Layout, type DeveloperViewLens, type NavTab } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { VehiclesPage } from './pages/VehiclesPage';
import { ClientsPage } from './pages/ClientsPage';
import { BookingsLeasesPage } from './pages/BookingsLeasesPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { FinancePage } from './pages/FinancePage';
import { MaintenanceIncidentsPage } from './pages/MaintenanceIncidentsPage';
import { ContractsPage } from './pages/ContractsPage';
import { ReportsPage } from './pages/ReportsPage';
import { HelpSupportPage } from './pages/HelpSupportPage';
import { StaffAccessPage } from './pages/StaffAccessPage';
import { GovernancePage } from './pages/GovernancePage';
import { PlatformControlPage } from './pages/PlatformControlPage';

interface BootstrapStatus {
  setupRequired: boolean;
  requiresSetupToken: boolean;
  demoToolsEnabled: boolean;
  orgAccess?: OrgAccessPublicInfo;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>({
    setupRequired: false,
    requiresSetupToken: false,
    demoToolsEnabled: false,
  });
  const [orgAccess, setOrgAccess] = useState<OrgAccessPublicInfo | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [viewLens, setViewLens] = useState<DeveloperViewLens>('ALL');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [resetEpoch, setResetEpoch] = useState(0);

  // Mandatory temporary-password change state
  const [tempCurrentPwd, setTempCurrentPwd] = useState('');
  const [tempNewPwd, setTempNewPwd] = useState('');
  const [tempConfirmPwd, setTempConfirmPwd] = useState('');
  const [tempPwdError, setTempPwdError] = useState<string | null>(null);
  const [tempPwdSaving, setTempPwdSaving] = useState(false);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: NotificationRecord[] }>('/notifications');
      setNotifications(res.notifications);
    } catch {
      // Ignore if unauthenticated or password change required
    }
  };

  const loadBootstrapStatus = async () => {
    try {
      const status = await apiRequest<BootstrapStatus>('/auth/bootstrap-status');
      setBootstrapStatus(status);
      if (status.orgAccess) {
        setOrgAccess(status.orgAccess);
      }
    } catch {
      setBootstrapStatus({ setupRequired: false, requiresSetupToken: false, demoToolsEnabled: false });
    }
  };

  const refreshCurrentUser = async () => {
    const res = await apiRequest<{ user: AuthUser; orgAccess?: OrgAccessPublicInfo }>('/auth/me');
    setUser(res.user);
    if (res.orgAccess) {
      setOrgAccess(res.orgAccess);
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionToken(null);
      setUser(null);
      setActiveTab('dashboard');
      void loadBootstrapStatus();
    });

    setOrgSuspendedHandler((suspendedAccess) => {
      setSessionToken(null);
      setUser(null);
      setOrgAccess(suspendedAccess);
      setActiveTab('dashboard');
    });

    Promise.all([
      loadBootstrapStatus(),
      apiRequest<{ user: AuthUser; orgAccess?: OrgAccessPublicInfo }>('/auth/me')
        .then((res) => {
          setUser(res.user);
          if (res.orgAccess) {
            setOrgAccess(res.orgAccess);
          }
          if (res.user.role === 'PLATFORM_DEVELOPER') {
            setActiveTab('platform-control');
          }
          if (!res.user.mustChangePassword) {
            void loadNotifications();
          }
        })
        .catch(() => {
          setUser(null);
        }),
    ]).finally(() => {
      setAuthChecked(true);
    });

    return () => {
      setUnauthorizedHandler(null);
      setOrgSuspendedHandler(null);
    };
  }, []);

  const handleLoginSuccess = (authedUser: AuthUser, loginOrgAccess?: OrgAccessPublicInfo) => {
    setUser(authedUser);
    if (loginOrgAccess) {
      setOrgAccess(loginOrgAccess);
    }
    setBootstrapStatus((prev) => ({ ...prev, setupRequired: false }));
    setActiveTab(authedUser.role === 'PLATFORM_DEVELOPER' ? 'platform-control' : 'dashboard');
    setViewLens('ALL');
    setGlobalSearch('');
    if (!authedUser.mustChangePassword) {
      void loadNotifications();
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } finally {
      setSessionToken(null);
      setUser(null);
      setNotifications([]);
      setActiveTab('dashboard');
      setViewLens('ALL');
      setTempCurrentPwd('');
      setTempNewPwd('');
      setTempConfirmPwd('');
      setTempPwdError(null);
      void loadBootstrapStatus();
    }
  };

  const handleRevokeSupportSession = async () => {
    await apiRequest('/platform/support-access/revoke', { method: 'POST' });
    await refreshCurrentUser();
    setActiveTab('platform-control');
    setViewLens('ALL');
  };

  const handleMandatoryPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setTempPwdError(null);
    if (tempNewPwd !== tempConfirmPwd) {
      setTempPwdError('New password and confirmation do not match.');
      return;
    }
    setTempPwdSaving(true);
    try {
      const res = await apiRequest<{ user: AuthUser; sessionToken?: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: tempCurrentPwd,
          newPassword: tempNewPwd,
        }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      setUser(res.user);
      setTempCurrentPwd('');
      setTempNewPwd('');
      setTempConfirmPwd('');
      void loadNotifications();
    } catch (err) {
      setTempPwdError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setTempPwdSaving(false);
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#111214] text-white flex flex-col items-center justify-center p-6 gap-3">
        <div className="w-12 h-12 rounded-xl overflow-hidden bg-black border border-[#F59E0B]/40">
          <img
            src="/assets/aistudio/company_log_725027e0.jpeg"
            alt="Dragonkite Kenya Ltd"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="text-sm font-medium text-white/80">
          Verifying Dragonkite Kenya Ltd session...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLoginSuccess={handleLoginSuccess}
        setupRequired={bootstrapStatus.setupRequired}
        requiresSetupToken={bootstrapStatus.requiresSetupToken}
        orgAccess={orgAccess}
        onOrgAccessUpdate={setOrgAccess}
      />
    );
  }

  // Gate: Mandatory Temporary Password Update before accessing workspace
  if (user.mustChangePassword) {
    return (
      <div className="min-h-screen w-full bg-[#111214] text-white flex flex-col items-center justify-center px-3 sm:px-4 py-6 sm:py-8">
        <div className="w-full max-w-md bg-[#181A1F] border border-[#F59E0B]/35 rounded-2xl p-4 sm:p-6 shadow-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#F59E0B]">
              <KeyRound className="w-5 h-5 shrink-0" />
              <span className="text-xs font-semibold uppercase tracking-wider">Security Onboarding</span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 min-h-[36px] px-2 -mr-2 text-xs text-white/65 hover:text-white rounded"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div>
            <h1 className="text-lg sm:text-xl font-display font-bold text-white">Set Your Personal Password</h1>
            <p className="text-xs text-white/70 mt-1 leading-relaxed">
              Welcome, <strong className="text-white">{user.fullName}</strong>. Your account was issued a temporary password. You must set a private strong password before entering the Dragon Kite Management System.
            </p>
          </div>

          {tempPwdError && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-950/75 border border-red-500/40 text-xs text-red-200">
              {tempPwdError}
            </div>
          )}

          <form onSubmit={handleMandatoryPasswordChange} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-white/80 mb-1">
                Temporary / Current Password *
              </label>
              <input
                type="password"
                required
                value={tempCurrentPwd}
                onChange={(e) => setTempCurrentPwd(e.target.value)}
                className="w-full h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-white/80 mb-1">
                New Personal Password *
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={tempNewPwd}
                onChange={(e) => setTempNewPwd(e.target.value)}
                placeholder="Min 10 chars, upper, lower, digit & symbol"
                className="w-full h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white focus:border-[#F59E0B] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-white/80 mb-1">
                Confirm New Password *
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={tempConfirmPwd}
                onChange={(e) => setTempConfirmPwd(e.target.value)}
                className="w-full h-11 sm:h-10 px-3 rounded-lg bg-[#111214] border border-white/15 text-base sm:text-sm text-white focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={tempPwdSaving}
              className="w-full h-11 sm:h-10 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{tempPwdSaving ? 'Updating Password...' : 'Save Password & Enter Workspace'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const canAccessOperationalPages =
    user.role === 'ADMIN' ||
    user.role === 'EMPLOYEE' ||
    (user.role === 'PLATFORM_DEVELOPER' && Boolean(user.supportSession));

  const canAccessFinancePage =
    user.role === 'ADMIN' ||
    (user.role === 'PLATFORM_DEVELOPER' && Boolean(user.supportSession) && viewLens !== 'EMPLOYEE');

  const canAccessStaffAccessPage =
    user.role === 'ADMIN' ||
    (user.role === 'PLATFORM_DEVELOPER' && Boolean(user.supportSession) && viewLens !== 'EMPLOYEE');

  const canAccessGovernancePage =
    user.role === 'ADMIN' ||
    (user.role === 'PLATFORM_DEVELOPER' && viewLens !== 'EMPLOYEE') ||
    user.permissions.some((p) =>
      ['manage_users', 'view_audit_logs', 'manage_decisions', 'manage_demo_data', 'reset_demo_data'].includes(p)
    );

  const handleViewLensChange = (nextLens: DeveloperViewLens) => {
    setViewLens(nextLens);
    if (
      nextLens === 'EMPLOYEE' &&
      (activeTab === 'finance' || activeTab === 'staff-access' || activeTab === 'governance')
    ) {
      setActiveTab('dashboard');
    }
  };

  return (
    <Layout
      user={user}
      onUserUpdated={setUser}
      orgAccess={orgAccess}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      viewLens={viewLens}
      onViewLensChange={handleViewLensChange}
      notifications={notifications}
      onRefreshNotifications={loadNotifications}
      onRevokeSupportSession={handleRevokeSupportSession}
      onLogout={handleLogout}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      <div key={`${activeTab}-${resetEpoch}-${user.supportSession?.id ?? 0}-${viewLens}`}>
        {activeTab === 'platform-control' && user.role === 'PLATFORM_DEVELOPER' && (
          <PlatformControlPage
            user={user}
            onRefreshSession={refreshCurrentUser}
            onOrgAccessUpdated={setOrgAccess}
          />
        )}
        {activeTab === 'dashboard' && <DashboardPage user={user} onNavigate={setActiveTab} />}
        {activeTab === 'vehicles' && canAccessOperationalPages && (
          <VehiclesPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'clients' && canAccessOperationalPages && (
          <ClientsPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'bookings-leases' && canAccessOperationalPages && (
          <BookingsLeasesPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'payments' && canAccessOperationalPages && (
          <PaymentsPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'finance' && canAccessFinancePage && <FinancePage />}
        {activeTab === 'maintenance' && canAccessOperationalPages && (
          <MaintenanceIncidentsPage user={user} />
        )}
        {activeTab === 'contracts' && canAccessOperationalPages && <ContractsPage user={user} />}
        {activeTab === 'reports' && canAccessOperationalPages && <ReportsPage user={user} />}
        {activeTab === 'help-support' && <HelpSupportPage user={user} onNavigate={setActiveTab} />}
        {activeTab === 'staff-access' && canAccessStaffAccessPage && (
          <StaffAccessPage user={user} onNavigate={setActiveTab} />
        )}
        {canAccessGovernancePage && activeTab === 'governance' && (
          <GovernancePage
            user={user}
            onDemoReset={() => {
              setResetEpoch((e) => e + 1);
              void loadNotifications();
            }}
          />
        )}
      </div>
    </Layout>
  );
}
