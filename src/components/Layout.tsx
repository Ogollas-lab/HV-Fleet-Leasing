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
  Lock,
  Unlock,
  LifeBuoy,
  UserCog,
  User as UserIcon,
} from 'lucide-react';
import type {
  AuthUser,
  NotificationRecord,
  OrgAccessPublicInfo,
  SecurityNotificationRecord,
} from '../types';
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
  securityNotifications?: SecurityNotificationRecord[];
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
  { id: 'vehicles', label: 'Vehicles', icon: Car, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'clients', label: 'Clients', icon: Users, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'bookings-leases', label: 'Bookings & Leases', icon: CalendarClock, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'payments', label: 'Payments', icon: CreditCard, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'finance', label: 'Ownership & Profit', icon: TrendingUp, roles: ['ADMIN', 'PLATFORM_DEVELOPER'] },
  { id: 'maintenance', label: 'Maintenance & Incidents', icon: Wrench, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'contracts', label: 'Contracts & Docs', icon: FileText, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'help-support', label: 'Help & Support', icon: LifeBuoy, roles: ['ADMIN', 'EMPLOYEE', 'PLATFORM_DEVELOPER'] },
  { id: 'staff-access', label: 'Staff & Access', icon: UserCog, roles: ['ADMIN', 'PLATFORM_DEVELOPER'] },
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
  securityNotifications = [],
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
  const [accountModalTab, setAccountModalTab] = useState<'password' | 'profile'>('password');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [profileFullName, setProfileFullName] = useState(user.fullName);
  const [profileEmail, setProfileEmail] = useState(user.email);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const hasGovernanceAccess =
    user.role === 'ADMIN' ||
    user.role === 'PLATFORM_DEVELOPER' ||
    user.permissions.some((p) =>
      ['manage_users', 'view_audit_logs', 'manage_decisions', 'manage_demo_data', 'reset_demo_data'].includes(p)
    );

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (user.role === 'PLATFORM_DEVELOPER') {
      if (!item.roles.includes('PLATFORM_DEVELOPER')) return false;
      if (viewLens === 'EMPLOYEE') {
        return !['platform-control', 'finance', 'staff-access', 'governance'].includes(item.id);
      }
      if (viewLens === 'ADMIN') {
        return item.id !== 'platform-control';
      }
      return true;
    }
    if (item.id === 'staff-access') {
      return user.role === 'ADMIN';
    }
    return item.roles.includes(user.role) || (item.id === 'governance' && hasGovernanceAccess);
  });

  const currentItem = visibleNav.find((n) => n.id === activeTab) || visibleNav[0];
  const unreadCount =
    notifications.filter((n) => n.is_read === 0).length +
    securityNotifications.filter((n) => n.is_read === 0).length;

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

  const handleSecurityNotificationClick = async (n: SecurityNotificationRecord) => {
    if (!n.is_read) {
      await apiRequest(`/notifications/security/${n.id}/read`, { method: 'POST' }).catch(() => {});
      onRefreshNotifications();
    }
  };

  const openAccountModal = (tab: 'password' | 'profile') => {
    setAccountModalTab(tab);
    setPwdMsg(null);
    setProfileMsg(null);
    setProfileFullName(user.fullName);
    setProfileEmail(user.email);
    setPasswordModalOpen(true);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (confirmNewPassword && newPassword !== confirmNewPassword) {
      setPwdMsg({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }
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
      setConfirmNewPassword('');
      onRefreshNotifications();
    } catch (err) {
      setPwdMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update password.' });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: AuthUser }>('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: profileFullName, email: profileEmail }),
      });
      onUserUpdated(res.user);
      setProfileMsg({ type: 'ok', text: 'Account details updated successfully.' });
      onRefreshNotifications();
    } catch (err) {
      setProfileMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update account details.' });
    } finally {
      setProfileSaving(false);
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
              : viewLens === 'EMPLOYEE'
              ? 'Employee Dashboard'
              : viewLens === 'ADMIN'
              ? 'Admin Dashboard'
              : 'Management System'}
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
            onClick={() => openAccountModal('profile')}
            className="flex-1 min-h-[44px] lg:min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/85 bg-white/10 hover:bg-white/15 rounded transition-colors whitespace-nowrap"
          >
            <UserIcon className="w-3.5 h-3.5" />
            <span>Account</span>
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
                      <span className="text-sm font-semibold text-[#111214]">Alerts &amp; Notices</span>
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
                    <div className="max-h-[65dvh] sm:max-h-96 overflow-y-auto divide-y divide-[#E3E1DC]">
                      {securityNotifications.length > 0 && (
                        <div>
                          <div className="px-3.5 py-1.5 bg-[#F4F3F0] text-[10px] font-semibold uppercase tracking-wider text-[#52555E]">
                            Account &amp; Security Alerts
                          </div>
                          <div className="divide-y divide-[#E3E1DC]">
                            {securityNotifications.map((sn) => (
                              <button
                                key={`sec-${sn.id}`}
                                type="button"
                                onClick={() => void handleSecurityNotificationClick(sn)}
                                className={`w-full text-left p-3.5 text-sm hover:bg-[#F4F3F0] transition-colors ${
                                  sn.is_read ? 'bg-white' : 'bg-red-50/45'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-semibold text-[#111214] break-words min-w-0">
                                    {sn.title}
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold shrink-0 ${
                                      sn.severity === 'CRITICAL'
                                        ? 'text-red-700'
                                        : sn.severity === 'WARNING'
                                        ? 'text-amber-700'
                                        : 'text-[#52555E]'
                                    }`}
                                  >
                                    {sn.severity}
                                  </span>
                                </div>
                                <p className="text-xs text-[#52555E] mt-1 leading-relaxed break-words">
                                  {sn.message}
                                </p>
                                <div className="text-[10px] text-[#6C707A] mt-1">
                                  {formatDateTime(sn.created_at)}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div>
                        {securityNotifications.length > 0 && (
                          <div className="px-3.5 py-1.5 bg-[#F4F3F0] text-[10px] font-semibold uppercase tracking-wider text-[#52555E]">
                            Operational Alerts
                          </div>
                        )}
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
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Persistent Super Admin 3-Interface Switcher (Visible ONLY to SteveDev / PLATFORM_DEVELOPER) */}
        {user.role === 'PLATFORM_DEVELOPER' && (
          <div className="bg-[#181A1F] text-white border-b border-[#F59E0B]/35 px-3 sm:px-5 py-2 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              {user.supportSession?.mode === 'READ_ONLY' ? (
                <Lock className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5 sm:mt-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              )}
              <div className="min-w-0 leading-snug">
                <span className="font-semibold text-[#F59E0B]">Super Admin ({user.username})</span>
                <span className="text-white/50 mx-1.5">&middot;</span>
                <span className="text-white/85">
                  Viewing{' '}
                  <strong className="text-white">
                    {viewLens === 'EMPLOYEE'
                      ? 'Employee Dashboard'
                      : viewLens === 'ADMIN'
                      ? 'Admin Dashboard'
                      : 'Management System'}
                  </strong>
                  {user.supportSession
                    ? ` (${humanizeCode(user.supportSession.mode)} until ${formatDateTime(user.supportSession.expiresAt)})`
                    : ''}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <div
                className="inline-flex items-center p-0.5 rounded-lg bg-[#111214] border border-white/15"
                role="tablist"
                aria-label="Switch active interface"
              >
                {(
                  [
                    { id: 'ALL', label: 'Management' },
                    { id: 'ADMIN', label: 'Admin' },
                    { id: 'EMPLOYEE', label: 'Employee' },
                  ] as const
                ).map((mode) => {
                  const active = viewLens === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onViewLensChange(mode.id)}
                      className={`min-h-[32px] sm:min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#F59E0B] text-[#111214]'
                          : 'text-white/70 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
              {user.supportSession && onRevokeSupportSession && (
                <button
                  type="button"
                  onClick={() => void onRevokeSupportSession()}
                  className="min-h-[32px] sm:min-h-[28px] px-2.5 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold text-[11px] whitespace-nowrap"
                >
                  Revoke Audit Lock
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

      {/* My Account & Password Modal */}
      <Modal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="My Account & Password"
        subtitle={`Signed in as @${user.username} (${humanizeCode(user.role)}). All changes are audited.`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="inline-flex w-full p-1 rounded-lg bg-[#F4F3F0] border border-[#E3E1DC]">
            <button
              type="button"
              onClick={() => setAccountModalTab('profile')}
              className={`flex-1 h-9 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                accountModalTab === 'profile'
                  ? 'bg-white text-[#111214] shadow-sm'
                  : 'text-[#52555E] hover:text-[#111214]'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>Account Details</span>
            </button>
            <button
              type="button"
              onClick={() => setAccountModalTab('password')}
              className={`flex-1 h-9 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                accountModalTab === 'password'
                  ? 'bg-white text-[#111214] shadow-sm'
                  : 'text-[#52555E] hover:text-[#111214]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Change Password</span>
            </button>
          </div>

          {accountModalTab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {profileMsg && (
                <div
                  className={`p-3 rounded text-sm border ${
                    profileMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {profileMsg.text}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#6C707A] mb-1">Username (Read-only)</label>
                <input
                  type="text"
                  disabled
                  value={`@${user.username}`}
                  className="w-full h-10 px-3 border border-[#E3E1DC] bg-[#F4F3F0] rounded-md text-sm text-[#52555E] font-mono-num"
                />
              </div>
              <div>
                <label htmlFor="profile-fullname" className="block text-sm font-medium text-[#18191D] mb-1">
                  Full Name
                </label>
                <input
                  id="profile-fullname"
                  type="text"
                  required
                  minLength={2}
                  value={profileFullName}
                  onChange={(e) => setProfileFullName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label htmlFor="profile-email" className="block text-sm font-medium text-[#18191D] mb-1">
                  Email Address
                </label>
                <input
                  id="profile-email"
                  type="email"
                  required
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="h-11 px-4 border border-[#E3E1DC] rounded-md text-sm font-medium text-[#52555E] hover:bg-[#F4F3F0]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="h-11 px-5 bg-[#111214] text-white rounded-md text-sm font-medium hover:bg-[#23262B] disabled:opacity-60"
                >
                  {profileSaving ? 'Saving...' : 'Save Details'}
                </button>
              </div>
            </form>
          ) : (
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
                  placeholder="Min 10 chars, upper, lower, digit & symbol"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label htmlFor="confirm-new-pwd" className="block text-sm font-medium text-[#18191D] mb-1">
                  Confirm New Password
                </label>
                <input
                  id="confirm-new-pwd"
                  type="password"
                  required
                  minLength={10}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E3E1DC] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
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
          )}
        </div>
      </Modal>
    </div>
  );
}
