import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { ChartConfiguration } from 'chart.js';
import { apiRequest } from '../api/client';
import type { AuthUser } from '../types';
import { formatDateTime, formatKSh, hasSensitiveAccess } from '../utils/format';
import { downloadCsvFile, formatPurposeOfHire } from '../utils/journey';
import { ChartCanvas } from '../components/ChartCanvas';
import { StatusBadge } from '../components/StatusBadge';

interface ReportsPageProps {
  user: AuthUser;
}

interface ReportsPayload {
  operationalReport: {
    period: string;
    totalLeasesInPeriod: number;
    totalIncidentsInPeriod: number;
    utilizationByVehicle: Array<{
      registration_number: string;
      make: string;
      model: string;
      status: string;
      lease_count: number;
      total_leased_days: number;
    }>;
    purposeOfHireBreakdown?: Array<{
      purpose_of_hire: string;
      lease_count: number;
      total_leased_days: number;
    }>;
    destinationSummary?: Array<{
      destination: string;
      lease_count: number;
      total_leased_days: number;
    }>;
    journeyRecords?: Array<{
      id: number;
      lease_ref: string;
      collection_at: string;
      expected_return_at: string;
      duration_days: number;
      status: string;
      destination: string | null;
      purpose_of_hire: string | null;
      purpose_other_detail: string | null;
      journey_description: string | null;
      registration_number: string;
      make: string;
      model: string;
      client_name: string;
    }>;
  };
  financialReport: {
    period: string;
    vehiclePerformance: Array<{
      vehicleId: number;
      registrationNumber: string;
      vehicleName: string;
      verifiedRevenueCents: number;
      ownerObligationsCents: number;
      expensesCents: number;
      netContributionCents: number;
    }>;
    expensesByCategory: Array<{
      category: string;
      total_cents: number;
    }>;
  } | null;
}

export function ReportsPage({ user }: ReportsPageProps) {
  const [period, setPeriod] = useState<'ALL' | 'DAILY' | 'WEEKLY' | 'MONTHLY'>('ALL');
  const [data, setData] = useState<ReportsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiRequest<ReportsPayload>(`/reports?period=${period}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [period, user.role, user.supportSession?.id]);

  const utilizationChart = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    const rows = data.operationalReport.utilizationByVehicle;
    return {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.registration_number),
        datasets: [
          {
            label: 'Total Leased Days',
            data: rows.map((r) => r.total_leased_days),
            backgroundColor: '#111214',
            borderRadius: 3,
          },
          {
            label: 'Lease Count',
            data: rows.map((r) => r.lease_count),
            backgroundColor: '#D97706',
            borderRadius: 3,
          },
        ],
      },
      options: {
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
      },
    };
  }, [data]);

  const financialChart = useMemo<ChartConfiguration | null>(() => {
    if (!data?.financialReport) return null;
    const rows = data.financialReport.vehiclePerformance;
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
            label: 'Expenses + Owner Dues (KSh)',
            data: rows.map((r) => Math.round((r.expensesCents + r.ownerObligationsCents) / 100)),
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
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
        scales: {
          y: {
            ticks: { callback: (v) => `KSh ${Number(v).toLocaleString()}` },
          },
        },
      },
    };
  }, [data]);

  const expenseCatChart = useMemo<ChartConfiguration | null>(() => {
    if (!data?.financialReport || data.financialReport.expensesByCategory.length === 0) return null;
    const cats = data.financialReport.expensesByCategory;
    return {
      type: 'doughnut',
      data: {
        labels: cats.map((c) => c.category),
        datasets: [
          {
            data: cats.map((c) => Math.round(c.total_cents / 100)),
            backgroundColor: ['#111214', '#D97706', '#536675', '#B45309', '#15803D', '#94A3B8'],
            borderColor: '#FFFFFF',
            borderWidth: 1,
          },
        ],
      },
      options: {
        cutout: '60%',
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
      },
    };
  }, [data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">
            {hasSensitiveAccess(user) ? 'Financial & Operational Analytics' : 'Operational Fleet Reports'}
          </h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            Derived directly from verified database records across selected reporting periods.
          </p>
        </div>

        <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { id: 'ALL', label: 'All Time' },
            { id: 'MONTHLY', label: 'Last 30 Days' },
            { id: 'WEEKLY', label: 'Last 7 Days' },
            { id: 'DAILY', label: 'Today' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id as typeof period)}
              className={`min-h-[38px] sm:h-8 px-2.5 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 ${
                period === p.id
                  ? 'bg-[#172B3A] text-white border-[#172B3A]'
                  : 'bg-white text-[#536675] border-[#E2E7E8]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading || !data ? (
        <div className="h-52 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : (
        <>
          {/* Confidential Financial Charts */}
          {hasSensitiveAccess(user) && data.financialReport && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-8 bg-white border border-[#E2E7E8] rounded-md p-3.5 sm:p-4 min-w-0 overflow-hidden flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#172B3A] mb-0.5">
                    Vehicle Revenue vs Costs &amp; Profitability Comparison
                  </h3>
                  <p className="text-xs text-[#75818A] mb-2.5">
                    Distinguishes rental revenue from actual business contribution per vehicle.
                  </p>
                </div>
                {financialChart && data.financialReport.vehiclePerformance.length > 0 ? (
                  <ChartCanvas config={financialChart} heightClass="h-52 sm:h-60" />
                ) : (
                  <p className="text-sm text-[#75818A] py-8 text-center">
                    No vehicle financial performance data available for this period.
                  </p>
                )}
              </div>
              <div className="lg:col-span-4 bg-white border border-[#E2E7E8] rounded-md p-3.5 sm:p-4 min-w-0 overflow-hidden flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#172B3A] mb-0.5">Expenses by Category</h3>
                  <p className="text-xs text-[#75818A] mb-2.5">Active non-reversed expenditure breakdown</p>
                </div>
                {expenseCatChart ? (
                  <ChartCanvas config={expenseCatChart} heightClass="h-48 sm:h-56" />
                ) : (
                  <p className="text-sm text-[#75818A] py-8 text-center">No expenses recorded in this period.</p>
                )}
              </div>
            </div>
          )}

          {/* Operational Utilization Chart & Table (All Authorised Users) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-6 bg-white border border-[#E2E7E8] rounded-md p-3.5 sm:p-4 min-w-0 overflow-hidden flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#172B3A] mb-0.5">Fleet Utilisation by Vehicle</h3>
                <p className="text-xs text-[#75818A] mb-2.5">
                  {data.operationalReport.totalLeasesInPeriod} leases · {data.operationalReport.totalIncidentsInPeriod} documented incidents in period
                </p>
              </div>
              {utilizationChart && data.operationalReport.utilizationByVehicle.length > 0 ? (
                <ChartCanvas config={utilizationChart} heightClass="h-52 sm:h-60" />
              ) : (
                <p className="text-sm text-[#75818A] py-8 text-center">
                  No vehicle utilisation records in this period.
                </p>
              )}
            </div>

            <div className="lg:col-span-6 bg-white border border-[#E2E7E8] rounded-md p-4 min-w-0">
              <h3 className="text-sm font-semibold text-[#172B3A] mb-2.5">Vehicle Utilisation Breakdown</h3>
              {data.operationalReport.utilizationByVehicle.length === 0 ? (
                <p className="text-sm text-[#75818A] py-6 text-center">
                  Register vehicles and activate leases to track fleet utilisation.
                </p>
              ) : (
              <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {data.operationalReport.utilizationByVehicle.map((v) => (
                  <div key={v.registration_number} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono-num font-semibold text-[#172B3A]">{v.registration_number}</span>
                        <StatusBadge status={v.status} />
                      </div>
                      <div className="text-[#75818A] truncate mt-0.5">
                        {v.make} {v.model}
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="font-semibold text-[#172B3A]">{v.total_leased_days} days</div>
                      <div className="text-[#75818A]">{v.lease_count} leases</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[500px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] text-[#536675]">
                      <th className="py-2 pr-3">Vehicle</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Leases</th>
                      <th className="py-2 text-right">Days</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {data.operationalReport.utilizationByVehicle.map((v) => (
                      <tr key={v.registration_number}>
                        <td className="py-2 pr-3">
                          <div className="font-mono-num font-semibold text-[#172B3A]">{v.registration_number}</div>
                          <div className="text-[#75818A]">{v.make} {v.model}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <StatusBadge status={v.status} />
                        </td>
                        <td className="py-2 pr-3 text-right font-mono-num">{v.lease_count}</td>
                        <td className="py-2 text-right font-mono-num font-semibold">{v.total_leased_days}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
              )}
            </div>
          </div>

          {/* Journey & Purpose of Hire Breakdown (All Authorised Users) */}
          <div className="bg-white border border-[#E2E7E8] rounded-md p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#111214]">
                  Journey Destinations &amp; Purpose of Hire Summary
                </h3>
                <p className="text-xs text-[#75818A]">
                  Operational travel insights across leases in the selected period. Legacy records without captured journey details appear as Not recorded.
                </p>
              </div>
              <button
                type="button"
                disabled={!data.operationalReport.journeyRecords || data.operationalReport.journeyRecords.length === 0}
                onClick={() => {
                  const rows = data.operationalReport.journeyRecords || [];
                  downloadCsvFile(
                    `dragonkite-journeys-${period.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`,
                    [
                      'Lease Ref',
                      'Vehicle',
                      'Client',
                      'Collection',
                      'Expected Return',
                      'Duration (Days)',
                      'Status',
                      'Destination',
                      'Purpose of Hire',
                      'Journey Description',
                    ],
                    rows.map((r) => [
                      r.lease_ref,
                      `${r.registration_number} (${r.make} ${r.model})`,
                      r.client_name,
                      formatDateTime(r.collection_at),
                      formatDateTime(r.expected_return_at),
                      r.duration_days,
                      r.status,
                      r.destination || 'Not recorded',
                      formatPurposeOfHire(r.purpose_of_hire, r.purpose_other_detail),
                      r.journey_description || '',
                    ])
                  );
                }}
                className="h-9 px-3 border border-[#E2E7E8] bg-[#FAF9F7] hover:bg-white rounded-md text-xs font-medium text-[#111214] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Export Journeys CSV</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="min-w-0">
                <h4 className="text-xs font-semibold text-[#536675] uppercase tracking-wider mb-2">
                  By Purpose of Hire
                </h4>
                {!data.operationalReport.purposeOfHireBreakdown ||
                data.operationalReport.purposeOfHireBreakdown.length === 0 ? (
                  <p className="text-xs text-[#75818A] py-4">No leases recorded in this period.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E7E8] text-[#536675]">
                          <th className="py-2 pr-3">Purpose of Hire</th>
                          <th className="py-2 pr-3 text-right">Leases</th>
                          <th className="py-2 text-right">Leased Days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E7E8]">
                        {data.operationalReport.purposeOfHireBreakdown.map((row) => (
                          <tr key={row.purpose_of_hire}>
                            <td className="py-2 pr-3 text-[#111214] break-words">{row.purpose_of_hire}</td>
                            <td className="py-2 pr-3 text-right font-mono-num">{row.lease_count}</td>
                            <td className="py-2 text-right font-mono-num font-semibold">{row.total_leased_days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="min-w-0">
                <h4 className="text-xs font-semibold text-[#536675] uppercase tracking-wider mb-2">
                  Top Recorded Destinations
                </h4>
                {!data.operationalReport.destinationSummary ||
                data.operationalReport.destinationSummary.length === 0 ? (
                  <p className="text-xs text-[#75818A] py-4">No destinations recorded in this period yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E7E8] text-[#536675]">
                          <th className="py-2 pr-3">Destination</th>
                          <th className="py-2 pr-3 text-right">Leases</th>
                          <th className="py-2 text-right">Leased Days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E7E8]">
                        {data.operationalReport.destinationSummary.map((row) => (
                          <tr key={row.destination}>
                            <td className="py-2 pr-3 text-[#111214] break-words">{row.destination}</td>
                            <td className="py-2 pr-3 text-right font-mono-num">{row.lease_count}</td>
                            <td className="py-2 text-right font-mono-num font-semibold">{row.total_leased_days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>

          {hasSensitiveAccess(user) && data.financialReport && (
            <div className="bg-white border border-[#E2E7E8] rounded-md p-4">
              <h3 className="text-sm font-semibold text-[#172B3A] mb-2.5">Period Vehicle Financial Summary</h3>
              {data.financialReport.vehiclePerformance.length === 0 ? (
                <p className="text-sm text-[#75818A] py-4 text-center">
                  No vehicle financial records available for this reporting period.
                </p>
              ) : (
              <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {data.financialReport.vehiclePerformance.map((vp) => (
                  <div key={vp.vehicleId} className="py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono-num font-bold text-[#172B3A]">{vp.registrationNumber}</div>
                        <div className="text-[#75818A] truncate">{vp.vehicleName}</div>
                      </div>
                      <span
                        className={`font-mono-num font-bold shrink-0 ${
                          vp.netContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
                        }`}
                      >
                        {formatKSh(vp.netContributionCents)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono-num">
                      <div className="min-w-0">
                        <div className="text-[#75818A] font-sans">Revenue</div>
                        <div className="break-words">{formatKSh(vp.verifiedRevenueCents)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[#75818A] font-sans">Owner Due</div>
                        <div className="break-words">{formatKSh(vp.ownerObligationsCents)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[#75818A] font-sans">Expenses</div>
                        <div className="break-words">{formatKSh(vp.expensesCents)}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] text-[#536675]">
                      <th className="py-2 pr-4">Vehicle</th>
                      <th className="py-2 pr-4 text-right">Verified Revenue</th>
                      <th className="py-2 pr-4 text-right">Owner Obligations</th>
                      <th className="py-2 pr-4 text-right">Expenses</th>
                      <th className="py-2 text-right">Net Contribution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {data.financialReport.vehiclePerformance.map((vp) => (
                      <tr key={vp.vehicleId}>
                        <td className="py-2 pr-4 font-mono-num font-semibold text-[#172B3A]">
                          {vp.registrationNumber}{' '}
                          <span className="font-sans font-normal text-[#75818A]">({vp.vehicleName})</span>
                        </td>
                        <td className="py-2 pr-4 text-right font-mono-num">{formatKSh(vp.verifiedRevenueCents)}</td>
                        <td className="py-2 pr-4 text-right font-mono-num">{formatKSh(vp.ownerObligationsCents)}</td>
                        <td className="py-2 pr-4 text-right font-mono-num">{formatKSh(vp.expensesCents)}</td>
                        <td
                          className={`py-2 text-right font-mono-num font-bold ${
                            vp.netContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
                          }`}
                        >
                          {formatKSh(vp.netContributionCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
