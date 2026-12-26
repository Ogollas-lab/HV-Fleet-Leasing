import { useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { AlertTriangle, ArrowUpRight, CalendarClock, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, VehicleProfitability } from '../types';
import { formatDate, formatDateTime, formatKSh, formatNumber, hasSensitiveAccess } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { ChartCanvas } from '../components/ChartCanvas';
import type { NavTab } from '../components/Layout';

interface DashboardData {
  role: AuthUser['role'];
  fleetSummary: Record<string, number>;
  clientCounts: {
    returning_clients: number;
    new_clients: number;
    total_clients: number;
  };
  upcomingReturns: Array<{
    id: number;
    lease_ref: string;
    expected_return_at: string;
    status: string;
    agreed_charge_cents: number;
    vehicle_id: number;
    registration_number: string;
    make: string;
    model: string;
    client_name: string;
    client_phone: string;
  }>;
  upcomingBookings: Array<{
    id: number;
    booking_ref: string;
    collection_at: string;
    expected_return_at: string;
    status: string;
    registration_number: string;
    make: string;
    model: string;
    client_name: string;
    is_returning: number;
  }>;
  upcomingMaintenance: Array<{
    id: number;
    title: string;
    record_type: string;
    scheduled_date: string;
    status: string;
    registration_number: string;
    make: string;
    model: string;
  }>;
  insuranceReminders: Array<{
    id: number;
    registration_number: string;
    make: string;
    model: string;
    insurance_provider: string;
    insurance_expiry_date: string;
  }>;
  recentPaymentsOperational: Array<{
    id: number;
    payment_ref: string;
    amount_paid_cents: number;
    payment_method: string;
    external_reference: string;
    verification_status: string;
    payment_date: string;
    client_name: string;
    registration_number: string;
  }>;
  financialSummary?: {
    verifiedRevenueCents: number;
    unverifiedPaymentsCents: number;
    outstandingClientBalancesCents: number;
    ownerBalanceDueCents: number;
    ownerTotalDueCents: number;
    outstandingFinancingCents: number;
    monthlyFinancingCents: number;
    maintenanceRepairExpensesCents: number;
    totalExpensesCents: number;
    totalNetContributionCents: number;
  };
  vehicleProfitability?: Array<
    VehicleProfitability & {
      vehicleId: number;
      registrationNumber: string;
      vehicleName: string;
    }
  >;
  technicalSummary?: {
    databaseEngine: string;
    auditLogCount: number;
    openIncidentsCount: number;
    unresolvedDecisionsCount: number;
    rbacEnforced: boolean;
  };
}

interface DashboardPageProps {
  user: AuthUser;
  onNavigate: (tab: NavTab) => void;
  viewLens?: 'ALL' | 'ADMIN' | 'EMPLOYEE';
}

export function DashboardPage({ user, onNavigate, viewLens = 'ALL' }: DashboardPageProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<DashboardData>('/dashboard')
      .then((d) => {
        if (active) {
          setData(d);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load overview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const profitabilityChartConfig = useMemo<ChartConfiguration | null>(() => {
    if (!data?.vehicleProfitability) return null;
    const rows = data.vehicleProfitability;
    return {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.registrationNumber),
        datasets: [
          {
            label: 'Verified Revenue (KSh)',
            data: rows.map((r) => Math.round(r.verifiedRevenueCents / 100)),
            backgroundColor: '#111214',
            borderRadius: 3,
          },
          {
            label: 'Owner + Expenses (KSh)',
            data: rows.map((r) => Math.round(r.totalCostsAndObligationsCents / 100)),
            backgroundColor: '#94A3B8',
            borderRadius: 3,
          },
          {
            label: 'Net Contribution (KSh)',
            data: rows.map((r) => Math.round(r.netContributionCents / 100)),
            backgroundColor: '#D97706',
            borderRadius: 3,
          },
        ],
      },
      options: {
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
        },
        scales: {
          y: {
            ticks: {
              callback: (val) => `KSh ${Number(val).toLocaleString()}`,
            },
          },
        },
      },
    };
  }, [data]);

  const fleetStatusChartConfig = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    const fs = data.fleetSummary;
    return {
      type: 'doughnut',
      data: {
        labels: ['Available', 'Reserved', 'Leased', 'Overdue', 'Maintenance / Repair', 'Unavailable'],
        datasets: [
          {
            data: [
              fs.AVAILABLE || 0,
              fs.RESERVED || 0,
              fs.LEASED || 0,
              fs.OVERDUE || 0,
              (fs.MAINTENANCE || 0) + (fs.REPAIR || 0),
              fs.UNAVAILABLE || 0,
            ],
            backgroundColor: ['#15803D', '#0369A1', '#172B3A', '#B91C1C', '#B45309', '#64748B'],
            borderWidth: 1,
            borderColor: '#FFFFFF',
          },
        ],
      },
      options: {
        cutout: '62%',
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
        },
      },
    };
  }, [data]);

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-[#E2E7E8] rounded-md" />
          ))}
        </div>
        <div className="h-60 bg-white border border-[#E2E7E8] rounded-md" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-4 bg-white border border-red-200 rounded-md text-red-800 text-sm">
        {error || 'Unable to load dashboard.'}
      </div>
    );
  }

  const fs = data.fleetSummary;
  const isEmployeeLens = user.role === 'EMPLOYEE' || (user.role === 'PLATFORM_DEVELOPER' && viewLens === 'EMPLOYEE');
  const isManagementLens = user.role === 'PLATFORM_DEVELOPER' && viewLens === 'ALL';
  const canSeeFinances = !isEmployeeLens && hasSensitiveAccess(user);
  const canNavigateOperations = true;

  return (
    <div className="space-y-3">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white border border-[#E3E1DC] rounded-md px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-xs text-[#6C707A] break-words">
            {isEmployeeLens
              ? user.role === 'PLATFORM_DEVELOPER'
                ? 'Employee Dashboard · Super Admin Viewing Operations Desk'
                : 'Operational Desk View · Confidential Financial & Owner Records Restricted'
              : isManagementLens
              ? 'Super Admin Management System · Full Platform & Financial Oversight'
              : 'Admin Dashboard · Executive Financial & Operations View'}
          </div>
          <h2 className="text-base sm:text-lg font-display font-bold text-[#111214] break-words">
            Welcome, {user.fullName}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canNavigateOperations && (
            <button
              type="button"
              onClick={() => onNavigate('bookings-leases')}
              className="min-h-[38px] sm:h-8 px-3 bg-[#D97706] hover:bg-[#B45309] text-white rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Bookings &amp; Leases</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          {canSeeFinances && (
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="min-h-[38px] sm:h-8 px-3 border border-[#E3E1DC] bg-white hover:bg-[#F4F3F0] text-[#111214] rounded-md text-xs font-medium whitespace-nowrap"
            >
              Profitability Ledger
            </button>
          )}
          {isManagementLens && (
            <button
              type="button"
              onClick={() => onNavigate('platform-control')}
              className="min-h-[38px] sm:h-8 px-3 bg-[#111214] hover:bg-[#23262B] text-white rounded-md text-xs font-medium whitespace-nowrap"
            >
              Platform Control
            </button>
          )}
        </div>
      </div>

      {/* Overdue Alert Strip if any */}
      {(fs.OVERDUE || 0) > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-md px-3.5 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs sm:text-sm font-semibold text-red-900">
                {fs.OVERDUE} Overdue Vehicle{fs.OVERDUE > 1 ? 's' : ''} Require Follow-Up
              </div>
              <p className="text-xs text-red-800">
                Overdue vehicles remain unavailable until actual return and condition inspection are recorded.
              </p>
            </div>
          </div>
          {canNavigateOperations && (
            <button
              type="button"
              onClick={() => onNavigate('bookings-leases')}
              className="h-8 px-3 bg-red-700 hover:bg-red-800 text-white rounded text-xs font-semibold whitespace-nowrap self-start sm:self-center"
            >
              Process Return
            </button>
          )}
        </div>
      )}

      {/* Role-Specific Primary Metrics */}
      {canSeeFinances && data.financialSummary ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 min-w-0">
            <div className="text-xs font-medium text-[#75818A]">Verified Rental Revenue</div>
            <div className="text-lg sm:text-xl font-display font-bold text-[#172B3A] font-mono-num mt-0.5 break-words">
              {formatKSh(data.financialSummary.verifiedRevenueCents)}
            </div>
            <div className="text-xs text-[#536675] mt-0.5 font-mono-num break-words">
              Unverified recorded: {formatKSh(data.financialSummary.unverifiedPaymentsCents)}
            </div>
          </div>

          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 min-w-0">
            <div className="text-xs font-medium text-[#75818A]">Net Vehicle Contribution</div>
            <div
              className={`text-lg sm:text-xl font-display font-bold font-mono-num mt-0.5 break-words ${
                data.financialSummary.totalNetContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
              }`}
            >
              {formatKSh(data.financialSummary.totalNetContributionCents)}
            </div>
            <div className="text-xs text-[#536675] mt-0.5">
              Revenue minus owner dues &amp; expenses
            </div>
          </div>

          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 min-w-0">
            <div className="text-xs font-medium text-[#75818A]">Outstanding Client Balances</div>
            <div className="text-lg sm:text-xl font-display font-bold text-amber-800 font-mono-num mt-0.5 break-words">
              {formatKSh(data.financialSummary.outstandingClientBalancesCents)}
            </div>
            <div className="text-xs text-[#536675] mt-0.5 font-mono-num break-words">
              Owner balance due: {formatKSh(data.financialSummary.ownerBalanceDueCents)}
            </div>
          </div>

          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 min-w-0">
            <div className="text-xs font-medium text-[#75818A]">Financing &amp; Operating Costs</div>
            <div className="text-lg sm:text-xl font-display font-bold text-[#172B3A] font-mono-num mt-0.5 break-words">
              {formatKSh(data.financialSummary.totalExpensesCents)}
            </div>
            <div className="text-xs text-[#536675] mt-0.5 font-mono-num break-words">
              Loan balance: {formatKSh(data.financialSummary.outstandingFinancingCents)}
            </div>
          </div>
        </div>
      ) : isManagementLens && data.technicalSummary ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
            <div className="text-xs font-medium text-[#6C707A]">Database Layer</div>
            <div className="text-base font-semibold text-[#111214] mt-0.5">
              {data.technicalSummary.databaseEngine}
            </div>
            <div className="text-xs text-emerald-800 mt-0.5">Transactions &amp; FK constraints active</div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
            <div className="text-xs font-medium text-[#6C707A]">Audit Log Entries</div>
            <div className="text-lg sm:text-xl font-display font-bold text-[#111214] font-mono-num mt-0.5">
              {formatNumber(data.technicalSummary.auditLogCount)}
            </div>
            <div className="text-xs text-[#52555E] mt-0.5">Append-only accountability trail</div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
            <div className="text-xs font-medium text-[#6C707A]">Unresolved Decisions</div>
            <div className="text-lg sm:text-xl font-display font-bold text-[#D97706] font-mono-num mt-0.5">
              {data.technicalSummary.unresolvedDecisionsCount}
            </div>
            <div className="text-xs text-[#52555E] mt-0.5">Pending administrative sign-off</div>
          </div>
          <div className="bg-white border border-[#E3E1DC] rounded-md p-3">
            <div className="text-xs font-medium text-[#6C707A]">Fleet Records</div>
            <div className="text-lg sm:text-xl font-display font-bold text-[#111214] font-mono-num mt-0.5">
              {fs.TOTAL}
            </div>
            <div className="text-xs text-[#52555E] mt-0.5">Full unrestricted Super Admin access active</div>
          </div>
        </div>
      ) : null}

      {/* Fleet Availability Strip (All Roles) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Total Fleet', value: fs.TOTAL, tone: 'text-[#172B3A]' },
          { label: 'Available', value: fs.AVAILABLE, tone: 'text-emerald-800' },
          { label: 'Reserved', value: fs.RESERVED, tone: 'text-sky-900' },
          { label: 'Currently Leased', value: fs.LEASED, tone: 'text-[#172B3A]' },
          { label: 'Overdue', value: fs.OVERDUE, tone: 'text-red-700' },
          { label: 'Maintenance / Repair', value: (fs.MAINTENANCE || 0) + (fs.REPAIR || 0), tone: 'text-amber-800' },
        ].map((stat) => (
          <div key={stat.label} className="bg-white border border-[#E2E7E8] rounded-md px-3 py-2">
            <div className="text-xs text-[#75818A] truncate">{stat.label}</div>
            <div className={`text-lg font-display font-bold font-mono-num ${stat.tone}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Charts Section */}
      <div className={`grid grid-cols-1 lg:grid-cols-12 gap-3 ${canSeeFinances && profitabilityChartConfig ? 'items-stretch' : 'items-start'}`}>
        {canSeeFinances && profitabilityChartConfig ? (
          <div className="lg:col-span-8 bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0 flex flex-col justify-between">
            <div className="mb-2">
              <h3 className="text-sm font-semibold text-[#172B3A]">
                Vehicle Revenue vs Costs &amp; Net Contribution
              </h3>
              <p className="text-xs text-[#75818A]">
                Distinguishes gross verified rental revenue from net business contribution per vehicle.
              </p>
            </div>
            {data.vehicleProfitability && data.vehicleProfitability.length > 0 ? (
              <ChartCanvas config={profitabilityChartConfig} heightClass="h-48 sm:h-52" />
            ) : (
              <div className="py-10 text-center space-y-2">
                <p className="text-xs sm:text-sm text-[#75818A]">
                  No vehicle revenue or expense activity recorded yet. Register vehicles and verified payments to populate this chart.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('vehicles')}
                  className="h-8 px-3 border border-[#E2E7E8] hover:border-[#B87948] rounded text-xs font-medium text-[#172B3A]"
                >
                  Open Vehicle Register
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="lg:col-span-8 bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-semibold text-[#172B3A]">Active &amp; Expected Vehicle Returns</h3>
              <span className="text-xs text-[#75818A]">
                {data.clientCounts.returning_clients} returning · {data.clientCounts.new_clients} new clients
              </span>
            </div>
            {data.upcomingReturns.length === 0 ? (
              <p className="text-sm text-[#75818A] py-3">No active leases currently out.</p>
            ) : (
              <div className="divide-y divide-[#E2E7E8]">
                {data.upcomingReturns.map((r) => (
                  <div key={r.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono-num text-sm font-semibold text-[#172B3A]">
                          {r.registration_number}
                        </span>
                        <span className="text-sm text-[#202B33] break-words">
                          {r.make} {r.model}
                        </span>
                        <StatusBadge status={r.status} />
                      </div>
                      <div className="text-xs text-[#75818A] mt-0.5 break-words">
                        {r.lease_ref} · Client: {r.client_name} ({r.client_phone})
                      </div>
                    </div>
                    <div className="text-xs font-mono-num text-[#536675] sm:text-right shrink-0">
                      Expected: {formatDateTime(r.expected_return_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="lg:col-span-4 bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0 flex flex-col justify-between">
          <div className="mb-2">
            <h3 className="text-sm font-semibold text-[#172B3A]">Fleet Status Distribution</h3>
            <p className="text-xs text-[#75818A]">Current operational readiness across {fs.TOTAL} vehicles</p>
          </div>
          {fs.TOTAL > 0 && fleetStatusChartConfig ? (
            <ChartCanvas config={fleetStatusChartConfig} heightClass="h-48 sm:h-52" />
          ) : (
            <div className="py-10 text-center space-y-2">
              <p className="text-xs sm:text-sm text-[#75818A]">No vehicles registered in the fleet yet.</p>
              {canNavigateOperations && (
                <button
                  type="button"
                  onClick={() => onNavigate('vehicles')}
                  className="h-8 px-3 border border-[#E2E7E8] hover:border-[#D97706] rounded text-xs font-medium text-[#111214]"
                >
                  Register First Vehicle
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Operational Lists: Upcoming Bookings & Returns + Maintenance/Insurance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <div className="bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0 space-y-2.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <h3 className="text-sm font-semibold text-[#172B3A] flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#B87948]" />
                <span>Upcoming Bookings &amp; Enquiries</span>
              </h3>
              {canNavigateOperations && (
                <button
                  type="button"
                  onClick={() => onNavigate('bookings-leases')}
                  className="text-xs font-medium text-[#D97706] hover:underline whitespace-nowrap shrink-0"
                >
                  Manage All
                </button>
              )}
            </div>
            {data.upcomingBookings.length === 0 ? (
              <p className="text-xs text-[#75818A] py-2">No upcoming confirmed bookings or enquiries.</p>
            ) : (
              <div className="divide-y divide-[#E2E7E8]">
                {data.upcomingBookings.map((b) => (
                  <div key={b.id} className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono-num text-xs font-semibold text-[#172B3A]">{b.booking_ref}</span>
                        <span className="text-xs font-medium text-[#202B33]">{b.registration_number}</span>
                        <StatusBadge status={b.status} />
                      </div>
                      <div className="text-xs text-[#75818A] mt-0.5 break-words">
                        {b.client_name} · {b.is_returning ? 'Returning client' : 'New client'}
                      </div>
                    </div>
                    <div className="text-xs font-mono-num text-[#536675] shrink-0">
                      Collect: {formatDateTime(b.collection_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canSeeFinances && data.upcomingReturns.length > 0 && (
            <div className="pt-2 border-t border-[#E2E7E8]">
              <div className="text-xs font-semibold text-[#536675] mb-1">Active &amp; Expected Vehicle Returns</div>
              <div className="divide-y divide-[#E2E7E8]">
                {data.upcomingReturns.slice(0, 3).map((r) => (
                  <div
                    key={r.id}
                    className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                  >
                    <div className="min-w-0 break-words">
                      <span className="font-mono-num font-semibold text-[#172B3A] mr-2">
                        {r.registration_number}
                      </span>
                      <span className="text-[#202B33]">{r.client_name}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="font-mono-num text-[#75818A]">
                        Due {formatDateTime(r.expected_return_at)}
                      </span>
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <h3 className="text-sm font-semibold text-[#172B3A] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#B87948] shrink-0" />
              <span>Maintenance &amp; Insurance Reminders</span>
            </h3>
            {canNavigateOperations && (
              <button
                type="button"
                onClick={() => onNavigate('maintenance')}
                className="text-xs font-medium text-[#D97706] hover:underline whitespace-nowrap shrink-0"
              >
                View Schedule
              </button>
            )}
          </div>
          <div className="space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-[#536675] mb-1">Scheduled Service &amp; Repairs</div>
              {data.upcomingMaintenance.length === 0 ? (
                <p className="text-xs text-[#75818A] py-1.5">No scheduled service or repair records.</p>
              ) : (
                <div className="divide-y divide-[#E2E7E8]">
                  {data.upcomingMaintenance.slice(0, 4).map((m) => (
                    <div
                      key={m.id}
                      className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono-num font-semibold text-[#172B3A] mr-2">
                          {m.registration_number}
                        </span>
                        <span className="text-[#202B33] break-words">{m.title}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="font-mono-num text-[#75818A]">{formatDate(m.scheduled_date)}</span>
                        <StatusBadge status={m.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[#E2E7E8]">
              <div className="text-xs font-semibold text-[#536675] mb-1">Nearest Insurance Expiries</div>
              {data.insuranceReminders.length === 0 ? (
                <p className="text-xs text-[#75818A] py-1.5">No vehicle insurance expiry records tracked yet.</p>
              ) : (
                <div className="divide-y divide-[#E2E7E8]">
                  {data.insuranceReminders.slice(0, 3).map((ins) => (
                    <div
                      key={ins.id}
                      className="py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 text-xs"
                    >
                      <div className="min-w-0 break-words">
                        <span className="font-mono-num font-semibold text-[#172B3A] mr-2">
                          {ins.registration_number}
                        </span>
                        <span className="text-[#536675]">{ins.insurance_provider}</span>
                      </div>
                      <span className="font-mono-num text-amber-800 font-medium shrink-0">
                        Exp {formatDate(ins.insurance_expiry_date)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
