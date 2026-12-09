import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Car,
  Users,
  CalendarClock,
  CreditCard,
  TrendingUp,
  Wrench,
  FileText,
  BarChart3,
  ShieldCheck,
  Bell,
  Menu,
  X,
  LogOut,
  KeyRound,
  Search,
  Terminal,
  AlertTriangle,
  Eye,
  Lock,
  Unlock,
  LifeBuoy,
  UserCog,
} from 'lucide-react';
import type { AuthUser, NotificationRecord, OrgAccessPublicInfo } from '../types';
import { apiRequest, setSessionToken } from '../api/client';
import { Modal } from './Modal';
import { formatDateTime, humanizeCode } from '../utils/format';

export type NavTab =
  | 'dashboard'
  | 'vehicles'
  | 'clients'
  | 'bookings-leases'
  | 'payments'
  | 'finance'
  | 'maintenance'
  | 'contracts'
  | 'reports'
  | 'help-support'
  | 'staff-access'
  | 'governance'
  | 'platform-control';

export type DeveloperViewLens = 'ALL' | 'ADMIN' | 'EMPLOYEE';

interface LayoutProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  orgAccess: OrgAccessPublicInfo | null;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  viewLens: DeveloperViewLens;
  onViewLensChange: (lens: DeveloperViewLens) => void;
  notifications: NotificationRecord[];
  onRefreshNotifications: () => void;
  onRevokeSupportSession?: () => Promise<void>;
  onLogout: () => void;
  globalSearch: string;
  onGlobalSearchChange: (v: string) => void;
  children: ReactNode;
}

interface NavItem {
  id: NavTab;
  label: string;
  icon: typeof LayoutDashboard;
  roles: Array<AuthUser['role']>;
  requiresSupportSession?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'platform-control', label: 'Platform Control', icon: Terminal, roles: ['PLATFORM_DEVELOPER'] },
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'vehicles', label: 'Vehicles', icon: Car, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'clients', label: 'Clients', icon: Users, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'bookings-leases', label: 'Bookings & Leases', icon: CalendarClock, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'payments', label: 'Payments', icon: CreditCard, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'finance', label: 'Ownership & Profit', icon: TrendingUp, roles: ['ADMIN', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'maintenance', label: 'Maintenance & Incidents', icon: Wrench, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'contracts', label: 'Contracts & Docs', icon: FileText, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'help-support', label: 'Help & Support', icon: LifeBuoy, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'staff-access', label: 'Staff & Access', icon: UserCog, roles: ['ADMIN', 'PLATFORM_DEVELOPER'], requiresSupportSession: true },
  { id: 'governance', label: 'Governance & Audit', icon: ShieldCheck, roles: ['ADMIN', 'PLATFORM_DEVELOPER'] },
];

export function Layout({
  user,
  onUserUpdated,
  orgAccess,
  activeTab,
  onSelectTab,
  viewLens,
  onViewLensChange,
  notifications,
  onRefreshNotifications,
  onRevokeSupportSession,
  onLogout,
  globalSearch,
  onGlobalSearchChange,
  children,
}: LayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const hasGovernanceAccess =
    user.role === 'ADMIN' ||
    user.role === 'PLATFORM_DEVELOPER' ||
    user.permissions.some((p) =>
      ['manage_users', 'view_audit_logs', 'manage_decisions', 'manage_demo_data', 'reset_demo_data'].includes(p)
    );

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (user.role === 'PLATFORM_DEVELOPER') {
      if (!item.roles.includes('PLATFORM_DEVELOPER')) return false;
      if (item.requiresSupportSession && !user.supportSession) return false;
      if (
        viewLens === 'EMPLOYEE' &&
        (item.id === 'finance' || item.id === 'staff-access' || item.id === 'governance')
      ) {
        return false;
      }
      return true;
    }
    if (item.id === 'staff-access') {
      return user.role === 'ADMIN';
    }
    return item.roles.includes(user.role) || (item.id === 'governance' && hasGovernanceAccess);
  });

  const currentItem = visibleNav.find((n) => n.id === activeTab) || visibleNav[0];
  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const handleMarkAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    onRefreshNotifications();
  };

  const handleNotificationClick = async (n: NotificationRecord) => {
    if (!n.is_read) {
      await apiRequest(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
      onRefreshNotifications();
    }
    setNotifOpen(false);
    const targetMap: Record<string, NavTab> = {
      LEASE: 'bookings-leases',
      VEHICLE: 'vehicles',
      MAINTENANCE: 'maintenance',
      PAYMENT: 'payments',
    };
    const desiredTab = targetMap[n.entity_type] || 'dashboard';
    const allowed = visibleNav.some((item) => item.id === desiredTab);
    onSelectTab(allowed ? desiredTab : 'dashboard');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    try {
      const res = await apiRequest<{ user?: AuthUser; sessionToken?: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      if (res.user) {
        onUserUpdated(res.user);
      }
      setPwdMsg({ type: 'ok', text: 'Password updated successfully.' });
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwdMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update password.' });
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#111214] text-white">
      <div className="px-3.5 pr-12 lg:pr-3.5 py-3 border-b border-white/10 flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-lg overflow-hidden bg-black border border-[#F59E0B]/35 shrink-0">
          <img
            src="/assets/aistudio/company_log_725027e0.jpeg"
            alt="Dragonkite Kenya Ltd"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-display font-bold tracking-tight text-white truncate">
            Dragonkite Kenya Ltd
          </div>
          <div className="text-[11px] text-[#F59E0B] truncate font-medium">
            {user.role === 'ADMIN'
              ? 'Administrator Console'
              : user.role === 'EMPLOYEE'
              ? 'Operations Desk'
              : 'Platform Developer'}
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-0.5" aria-label="Main navigation">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setDrawerOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 min-h-[40px] rounded-md text-sm font-medium transition-colors text-left ${
                isActive
                  ? 'bg-[#D97706] text-white shadow-sm'
                  : 'text-white/80 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-[#F59E0B]/80'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-2">
        <div className="px-2 py-0.5">
          <div className="text-xs font-semibold text-white truncate">{user.fullName}</div>
          <div className="text-[11px] text-white/60 truncate">
            @{user.username} &bull; {humanizeCode(user.role)}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPasswordModalOpen(true)}
            className="flex-1 min-h-[44px] lg:min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/85 bg-white/10 hover:bg-white/15 rounded transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Password</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex-1 min-h-[44px] lg:min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/85 bg-white/10 hover:bg-red-600/85 rounded transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
        <div className="text-[10px] text-white/40 text-center pt-0.5 pb-[env(safe-area-inset-bottom)]">
          Dragon Kite Management System &copy; 2026
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full overflow-x-clip flex bg-[#F4F3F0]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block w-60 xl:w-64 shrink-0 bg-[#111214] border-r border-black/15">
        <div className="sticky top-0 h-dvh">{SidebarContent}</div>
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[85vw] h-full z-10 shadow-2xl">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-2.5 right-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center text-white/80 hover:text-white rounded-md"
            >
              <X className="w-5 h-5" />
            </button>
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E3E1DC] px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center -ml-1 rounded-md text-[#111214] hover:bg-[#F4F3F0] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-display font-semibold text-[#111214] truncate">
                {currentItem?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="hidden xl:flex items-center text-xs text-[#6C707A] pr-1">
              Dragonkite Kenya Ltd &bull; Your Journey. Our Priority.
            </div>

            {/* Search Box on Tablet/Desktop */}
            <div className="hidden md:flex items-center relative w-52 lg:w-60">
              <Search className="w-4 h-4 text-[#6C707A] absolute left-3 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder="Filter plate, client, ref..."
                aria-label="Quick filter"
                className="w-full h-9 pl-9 pr-3 text-sm bg-[#F4F3F0] border border-[#E3E1DC] rounded-md text-[#18191D] placeholder:text-[#6C707A] focus:bg-white focus:border-[#D97706] focus:outline-none"
              />
            </div>

            {/* Notifications Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center rounded-md border border-[#E3E1DC] bg-white hover:bg-[#F4F3F0] text-[#111214] relative"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded bg-[#D97706] text-white text-[10px] font-mono-num font-semibold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} aria-hidden="true" />
                  <div className="fixed inset-x-3 top-16 sm:inset-x-auto sm:top-full sm:absolute sm:right-0 sm:mt-2 sm:w-96 max-w-full sm:max-w-sm bg-white border border-[#E3E1DC] rounded-lg shadow-xl z-40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E3E1DC] flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#111214]">Operational Alerts</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-xs font-medium text-[#D97706] hover:underline whitespace-nowrap"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-[65dvh] sm:max-h-80 overflow-y-auto divide-y divide-[#E3E1DC]">
                      {notifications.length === 0 ? (
                        <div className="p-4 text-sm text-[#6C707A]">No active operational reminders.</div>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleNotificationClick(n)}
                            className={`w-full text-left p-3.5 text-sm hover:bg-[#F4F3F0] transition-colors ${
                              n.is_read ? 'bg-white' : 'bg-amber-50/50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-medium text-[#111214] break-words min-w-0">{n.title}</span>
                              <span
                                className={`text-[11px] font-medium shrink-0 ${
                                  n.severity === 'CRITICAL'
                                    ? 'text-red-700'
                                    : n.severity === 'WARNING'
                                    ? 'text-amber-700'
                                    : 'text-[#52555E]'
                                }`}
                              >
                                {n.severity}
                              </span>
                            </div>
                            <p className="text-xs text-[#52555E] mt-1 leading-relaxed break-words">{n.message}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Persistent Platform Developer Banner (Explicit, Non-Impersonating) */}
        {user.role === 'PLATFORM_DEVELOPER' && (
          <div className="bg-[#181A1F] text-white border-b border-[#F59E0B]/35 px-3 sm:px-5 py-2 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
              {user.supportSession ? (
                <Unlock className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5 sm:mt-0" />
              )}
              <div className="min-w-0 flex-1 leading-snug">
                <span className="font-semibold text-[#F59E0B] mr-1.5">Platform Developer ({user.username}):</span>
                {user.supportSession ? (
                  <span className="text-white/85 break-words">
                    {humanizeCode(user.supportSession.mode)} Support Active &bull; Expires{' '}
                    {formatDateTime(user.supportSession.expiresAt)}
                  </span>
                ) : (
                  <span className="text-white/75 break-words">
                    Operational &amp; confidential views locked. Start an audited support session in Platform Control to inspect.
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {user.supportSession && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-white/75">
                  <Eye className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                  <span>UI Lens:</span>
                  <select
                    value={viewLens}
                    onChange={(e) => onViewLensChange(e.target.value as DeveloperViewLens)}
                    className="min-h-[36px] sm:h-7 px-2 rounded bg-[#111214] border border-white/20 text-xs text-white"
                  >
                    <option value="ALL">Full Platform View</option>
                    <option value="ADMIN">Admin Perspective</option>
                    <option value="EMPLOYEE">Employee Perspective</option>
                  </select>
                </label>
              )}
              {activeTab !== 'platform-control' && (
                <button
                  type="button"
                  onClick={() => onSelectTab('platform-control')}
                  className="min-h-[36px] sm:h-7 px-2.5 rounded bg-[#F59E0B] text-[#111214] font-semibold text-[11px] whitespace-nowrap"
                >
                  Platform Control
                </button>
              )}
              {user.supportSession && onRevokeSupportSession && (
                <button
                  type="button"
                  onClick={() => void onRevokeSupportSession()}
                  className="min-h-[36px] sm:h-7 px-2.5 rounded bg-red-600 hover:bg-red-700 text-white font-semibold text-[11px] whitespace-nowrap"
                >
                  Revoke Support
                </button>
              )}
            </div>
          </div>
        )}

        {/* Billing Pending Warning Banner */}
        {orgAccess?.status === 'PAYMENT_PENDING' && (
          <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-5 py-2 flex items-start gap-2 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold">Billing Notice (Payment Pending): </strong>
              {orgAccess.notice || 'Service payment is due.'}
              {orgAccess.gracePeriodEndsAt && (
                <span className="ml-1 font-medium">
                  Grace period ends {orgAccess.gracePeriodEndsAt}.
                </span>
              )}
            </div>
          </div>
        )}

        {/* Mobile Quick Filter Bar */}
        <div className="md:hidden px-3 pt-2.5">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#6C707A] absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Filter plate, client, reference..."
              aria-label="Mobile quick filter"
              className="w-full h-11 sm:h-10 pl-9 pr-3 text-base sm:text-sm bg-white border border-[#E3E1DC] rounded-md text-[#18191D] placeholder:text-[#6C707A] focus:border-[#D97706] focus:outline-none"
            />
          </div>
        </div>

        <main className="flex-1 p-3 sm:p-4 max-w-[1600px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* Password Update Modal */}
      <Modal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="Change Account Password"
        subtitle="Minimum 10 characters with uppercase, lowercase, a digit, and a symbol. All updates are audited."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          {pwdMsg && (
            <div
              className={`p-3 rounded text-sm border ${
                pwdMsg.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {pwdMsg.text}
            </div>
          )}
          <div>
            <label htmlFor="curr-pwd" className="block text-sm font-medium text-[#18191D] mb-1">
              Current Password
            </label>
            <input
              id="curr-pwd"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-pwd" className="block text-sm font-medium text-[#18191D] mb-1">
              New Password
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPasswordModalOpen(false)}
              className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E] hover:bg-[#F4F3F0]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#111214] text-white rounded-md text-sm font-medium hover:bg-[#23262B]"
            >
              Update Password
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
