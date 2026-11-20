import { useEffect, useState } from 'react';
import { apiRequest, setSessionToken, setUnauthorizedHandler } from './api/client';
import type { AuthUser, NotificationRecord } from './types';
import { Layout, type NavTab } from './components/Layout';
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
import { GovernancePage } from './pages/GovernancePage';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [resetEpoch, setResetEpoch] = useState(0);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: NotificationRecord[] }>('/notifications');
      setNotifications(res.notifications);
    } catch {
      // Ignore if unauthenticated
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionToken(null);
      setUser(null);
      setActiveTab('dashboard');
    });

    apiRequest<{ user: AuthUser }>('/auth/me')
      .then((res) => {
        setUser(res.user);
        loadNotifications();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => {
        setAuthChecked(true);
      });

    return () => setUnauthorizedHandler(null);
  }, []);

  const handleLoginSuccess = (authedUser: AuthUser) => {
    setUser(authedUser);
    setActiveTab('dashboard');
    setGlobalSearch('');
    loadNotifications();
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } finally {
      setSessionToken(null);
      setUser(null);
      setNotifications([]);
      setActiveTab('dashboard');
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F7F8F6] flex items-center justify-center p-6">
        <div className="text-sm font-medium text-[#536675]">Verifying session...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <Layout
      user={user}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notifications={notifications}
      onRefreshNotifications={loadNotifications}
      onLogout={handleLogout}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      <div key={`${activeTab}-${resetEpoch}`}>
        {activeTab === 'dashboard' && <DashboardPage user={user} onNavigate={setActiveTab} />}
        {activeTab === 'vehicles' && <VehiclesPage user={user} globalSearch={globalSearch} />}
        {activeTab === 'clients' && user.role !== 'DEVELOPER' && (
          <ClientsPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'bookings-leases' && user.role !== 'DEVELOPER' && (
          <BookingsLeasesPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'payments' && user.role !== 'DEVELOPER' && (
          <PaymentsPage user={user} globalSearch={globalSearch} />
        )}
        {activeTab === 'finance' && user.role === 'ADMIN' && <FinancePage />}
        {activeTab === 'maintenance' && user.role !== 'DEVELOPER' && (
          <MaintenanceIncidentsPage user={user} />
        )}
        {activeTab === 'contracts' && user.role !== 'DEVELOPER' && <ContractsPage user={user} />}
        {activeTab === 'reports' && user.role !== 'DEVELOPER' && <ReportsPage user={user} />}
        {(user.role === 'ADMIN' ||
          user.role === 'DEVELOPER' ||
          user.permissions.some((p) =>
            ['manage_users', 'view_audit_logs', 'manage_decisions', 'manage_demo_data', 'reset_demo_data'].includes(p)
          )) &&
          activeTab === 'governance' && (
            <GovernancePage
              user={user}
              onDemoReset={() => {
                setResetEpoch((e) => e + 1);
                loadNotifications();
              }}
            />
          )}
      </div>
    </Layout>
  );
}
