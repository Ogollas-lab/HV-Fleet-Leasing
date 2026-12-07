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
} from 'lucide-react';
import type { AuthUser, NotificationRecord } from '../types';
import { apiRequest } from '../api/client';
import { Modal } from './Modal';
import { humanizeCode } from '../utils/format';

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
  | 'governance';

interface LayoutProps {
  user: AuthUser;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  notifications: NotificationRecord[];
  onRefreshNotifications: () => void;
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
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['ADMIN', 'EMPLOYEE', 'DEVELOPER'] },
  { id: 'vehicles', label: 'Vehicles', icon: Car, roles: ['ADMIN', 'EMPLOYEE', 'DEVELOPER'] },
  { id: 'clients', label: 'Clients', icon: Users, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'bookings-leases', label: 'Bookings & Leases', icon: CalendarClock, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'payments', label: 'Payments', icon: CreditCard, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'finance', label: 'Ownership & Profit', icon: TrendingUp, roles: ['ADMIN'] },
  { id: 'maintenance', label: 'Maintenance & Incidents', icon: Wrench, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'contracts', label: 'Contracts & Docs', icon: FileText, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['ADMIN', 'EMPLOYEE'] },
  { id: 'governance', label: 'Governance & Audit', icon: ShieldCheck, roles: ['ADMIN', 'DEVELOPER'] },
];

export function Layout({
  user,
  activeTab,
  onSelectTab,
  notifications,
  onRefreshNotifications,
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
    user.role === 'DEVELOPER' ||
    user.permissions.some((p) =>
      ['manage_users', 'view_audit_logs', 'manage_decisions', 'manage_demo_data', 'reset_demo_data'].includes(p)
    );
  const visibleNav = NAV_ITEMS.filter(
    (item) => item.roles.includes(user.role) || (item.id === 'governance' && hasGovernanceAccess)
  );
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
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setPwdMsg({ type: 'ok', text: 'Password updated successfully.' });
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwdMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update password.' });
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#172B3A] text-white">
      <div className="px-4 py-3.5 border-b border-white/10">
        <div className="text-base font-display font-bold tracking-tight text-white whitespace-nowrap">
          HV Fleet &amp; Leasing
        </div>
        <div className="text-xs text-white/65 mt-0.5 truncate">
          {user.role === 'ADMIN'
            ? 'Executive & Financial Console'
            : user.role === 'EMPLOYEE'
            ? 'Fleet Operations Desk'
            : 'Technical & Audit Console'}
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
                  ? 'bg-[#B87948] text-white'
                  : 'text-white/80 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1.5">
        <div className="px-2 py-0.5">
          <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
          <div className="text-[11px] text-white/65 truncate">{humanizeCode(user.role)} Access</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPasswordModalOpen(true)}
            className="flex-1 min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/85 bg-white/10 hover:bg-white/15 rounded transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Password</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex-1 min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/85 bg-white/10 hover:bg-red-600/80 rounded transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full overflow-x-clip flex bg-[#F7F8F6]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block w-60 xl:w-64 shrink-0 bg-[#172B3A] border-r border-[#E2E7E8]">
        <div className="sticky top-0 h-dvh">{SidebarContent}</div>
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#172B3A]/50"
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
        {/* Top Bar (compact <= 56px, single-row responsive) */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E2E7E8] px-3 sm:px-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center -ml-1 rounded-md text-[#172B3A] hover:bg-[#F7F8F6] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-display font-semibold text-[#172B3A] truncate">
              {currentItem?.label}
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Search Box on Tablet/Desktop */}
            <div className="hidden md:flex items-center relative w-56 lg:w-64">
              <Search className="w-4 h-4 text-[#75818A] absolute left-3 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder="Filter plate, client, ref..."
                aria-label="Quick filter"
                className="w-full h-9 pl-9 pr-3 text-sm bg-[#F7F8F6] border border-[#E2E7E8] rounded-md text-[#202B33] placeholder:text-[#75818A] focus:bg-white focus:border-[#B87948] focus:outline-none"
              />
            </div>

            {/* Notifications Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center rounded-md border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] relative"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded bg-[#B87948] text-white text-[10px] font-mono-num font-semibold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} aria-hidden="true" />
                  <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] sm:w-96 max-w-sm bg-white border border-[#E2E7E8] rounded-lg shadow-xl z-40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E2E7E8] flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#172B3A]">Operational Alerts</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-xs font-medium text-[#B87948] hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E2E7E8]">
                      {notifications.length === 0 ? (
                        <div className="p-4 text-sm text-[#75818A]">No active operational reminders.</div>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleNotificationClick(n)}
                            className={`w-full text-left p-3.5 text-sm hover:bg-[#E2E7E8]/40 transition-colors ${
                              n.is_read ? 'bg-white' : 'bg-[#F7F8F6]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#172B3A]">{n.title}</span>
                              <span
                                className={`text-[11px] font-medium shrink-0 ${
                                  n.severity === 'CRITICAL'
                                    ? 'text-red-700'
                                    : n.severity === 'WARNING'
                                    ? 'text-amber-700'
                                    : 'text-[#536675]'
                                }`}
                              >
                                {n.severity}
                              </span>
                            </div>
                            <p className="text-xs text-[#536675] mt-1 leading-relaxed">{n.message}</p>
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

        {/* Mobile Quick Filter Bar (below header, only on < md) */}
        <div className="md:hidden px-3 pt-2.5">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[#75818A] absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Filter plate, client, reference..."
              aria-label="Mobile quick filter"
              className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-[#E2E7E8] rounded-md text-[#202B33] placeholder:text-[#75818A] focus:border-[#B87948] focus:outline-none"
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
        subtitle="Use at least 8 characters. All password updates are recorded in the audit log."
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
            <label htmlFor="curr-pwd" className="block text-sm font-medium text-[#202B33] mb-1">
              Current Password
            </label>
            <input
              id="curr-pwd"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-pwd" className="block text-sm font-medium text-[#202B33] mb-1">
              New Password
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPasswordModalOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675] hover:bg-[#F7F8F6]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium hover:bg-[#223d52]"
            >
              Update Password
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
