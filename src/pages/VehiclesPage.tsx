import { useEffect, useState } from 'react';
import { Plus, ArrowLeft, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, VehicleCategory, VehicleRecord, VehicleStatus } from '../types';
import { formatDate, formatDateTime, formatKSh, formatNumber, hasPerm, hasSensitiveAccess } from '../utils/format';
import { formatPurposeOfHire } from '../utils/journey';
import { StatusBadge } from '../components/StatusBadge';
import { VehicleIllustration } from '../components/VehicleIllustration';
import { Modal } from '../components/Modal';

interface VehiclesPageProps {
  user: AuthUser;
  globalSearch: string;
}

interface VehicleDetailPayload {
  vehicle: VehicleRecord;
  bookings: Array<Record<string, unknown>>;
  leases: Array<Record<string, unknown>>;
  maintenance: Array<Record<string, unknown>>;
  inspections: Array<Record<string, unknown>>;
  incidents: Array<Record<string, unknown>>;
  ownership?: Record<string, unknown> | null;
  expenses?: Array<Record<string, unknown>>;
  ownerPayments?: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
  profitability?: {
    verifiedRevenueCents: number;
    ownerObligationsCents: number;
    totalExpensesCents: number;
    netContributionCents: number;
  };
}

const STATUS_TABS: Array<{ id: string; label: string }> = [
  { id: 'ALL', label: 'All Fleet' },
  { id: 'AVAILABLE', label: 'Available' },
  { id: 'RESERVED', label: 'Reserved' },
  { id: 'LEASED', label: 'Currently Leased' },
  { id: 'OVERDUE', label: 'Overdue' },
  { id: 'MAINTENANCE', label: 'Maintenance' },
  { id: 'REPAIR', label: 'Repair' },
  { id: 'UNAVAILABLE', label: 'Unavailable' },
];

export function VehiclesPage({ user, globalSearch }: VehiclesPageProps) {
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<VehicleDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<VehicleStatus>('AVAILABLE');
  const [nextMileage, setNextMileage] = useState('');
  const [nextCondition, setNextCondition] = useState('');

  // Create form state
  const [formReg, setFormReg] = useState('');
  const [formMake, setFormMake] = useState('');
  const [formModel, setFormModel] = useState('');
  const [formYear, setFormYear] = useState('2023');
  const [formVin, setFormVin] = useState('');
  const [formCategory, setFormCategory] = useState<VehicleCategory>('SUV');
  const [formColor, setFormColor] = useState('');
  const [formMileage, setFormMileage] = useState('15000');
  const [formRate, setFormRate] = useState('8500');
  const [formInsProvider, setFormInsProvider] = useState('');
  const [formInsPolicy, setFormInsPolicy] = useState('');
  const [formInsExpiry, setFormInsExpiry] = useState('');
  const [formNextService, setFormNextService] = useState('');

  const loadVehicles = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (globalSearch.trim()) params.set('search', globalSearch.trim());
      const res = await apiRequest<{ vehicles: VehicleRecord[] }>(`/vehicles?${params.toString()}`);
      setVehicles(res.vehicles);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load vehicles.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVehicles();
  }, [statusFilter, globalSearch]);

  const openVehicleDetail = async (id: number) => {
    setSelectedId(id);
    setDetailLoading(true);
    setActionError(null);
    try {
      const res = await apiRequest<VehicleDetailPayload>(`/vehicles/${id}`);
      setDetail(res);
      setNextStatus(res.vehicle.status);
      setNextMileage(String(res.vehicle.current_mileage));
      setNextCondition(res.vehicle.condition_summary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load vehicle details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRegisterVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await apiRequest('/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          registrationNumber: formReg,
          make: formMake,
          model: formModel,
          year: Number(formYear),
          vinOrChassis: formVin,
          category: formCategory,
          color: formColor,
          currentMileage: Number(formMileage),
          dailyRateKsh: Number(formRate),
          insuranceProvider: formInsProvider,
          insurancePolicyNumber: formInsPolicy,
          insuranceExpiryDate: formInsExpiry,
          nextServiceDate: formNextService,
        }),
      });
      setCreateOpen(false);
      setFormReg('');
      setFormMake('');
      setFormModel('');
      setFormVin('');
      setFormColor('');
      setFormInsProvider('');
      setFormInsPolicy('');
      await loadVehicles();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Registration failed.');
    }
  };

  const handleUpdateVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionError(null);
    try {
      await apiRequest(`/vehicles/${detail.vehicle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          currentMileage: Number(nextMileage),
          conditionSummary: nextCondition,
        }),
      });
      setStatusModalOpen(false);
      await openVehicleDetail(detail.vehicle.id);
      await loadVehicles();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  // Detail View
  if (selectedId !== null) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setDetail(null);
              setActionError(null);
            }}
            className="inline-flex items-center gap-2 text-sm font-medium text-[#172B3A] hover:text-[#B87948] min-h-[38px] self-start"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Vehicle Register</span>
          </button>

          {detail && hasPerm(user, 'manage_vehicles') && (
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setStatusModalOpen(true);
              }}
              className="h-9 px-3.5 bg-[#172B3A] hover:bg-[#223d52] text-white rounded-md text-xs sm:text-sm font-medium whitespace-nowrap self-start sm:self-auto"
            >
              Update Status &amp; Mileage
            </button>
          )}
        </div>

        {detailLoading || !detail ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-sm text-[#75818A]">
            Loading vehicle dossier...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Hero Summary */}
            <div className="bg-white border border-[#E2E7E8] rounded-md p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-4 min-w-0">
                <VehicleIllustration
                  category={detail.vehicle.category}
                  registrationNumber={detail.vehicle.registration_number}
                  color={detail.vehicle.color}
                />
              </div>
              <div className="lg:col-span-8 min-w-0 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-lg sm:text-xl font-display font-bold text-[#172B3A] break-words">
                      {detail.vehicle.year} {detail.vehicle.make} {detail.vehicle.model}
                    </h2>
                    <div className="text-xs text-[#75818A] font-mono-num mt-0.5 break-all">
                      VIN/Chassis: {detail.vehicle.vin_or_chassis}
                    </div>
                  </div>
                  <StatusBadge status={detail.vehicle.status} />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2.5 border-t border-[#E2E7E8]">
                  <div className="min-w-0">
                    <div className="text-xs text-[#75818A]">Current Mileage</div>
                    <div className="text-sm font-semibold font-mono-num text-[#172B3A]">
                      {formatNumber(detail.vehicle.current_mileage)} km
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-[#75818A]">Insurance Expiry</div>
                    <div className="text-sm font-semibold font-mono-num text-[#172B3A]">
                      {formatDate(detail.vehicle.insurance_expiry_date)}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-[#75818A]">Next Service</div>
                    <div className="text-sm font-semibold font-mono-num text-[#172B3A]">
                      {formatNumber(detail.vehicle.next_service_mileage)} km
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-[#75818A]">Standard Daily Rate</div>
                    <div className="text-sm font-semibold font-mono-num text-[#172B3A]">
                      {formatKSh(detail.vehicle.daily_rate_cents)}/day
                    </div>
                  </div>
                </div>

                <div className="text-xs text-[#536675] bg-[#F7F8F6] border border-[#E2E7E8] rounded px-3 py-2 break-words">
                  <span className="font-semibold text-[#172B3A]">Condition &amp; Insurance: </span>
                  {detail.vehicle.condition_summary} · Insured by {detail.vehicle.insurance_provider} ({detail.vehicle.insurance_policy_number}).
                </div>
              </div>
            </div>

            {/* Confidential Financial & Ownership Section */}
            {hasSensitiveAccess(user) && detail.profitability && (
              <div className="bg-white border border-[#E2E7E8] rounded-md p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#D97706]" />
                    <h3 className="text-sm sm:text-base font-semibold text-[#111214]">
                      Confidential Ownership &amp; Vehicle Profitability
                    </h3>
                  </div>
                  <span className="text-xs text-[#75818A]">Restricted to Administrators &amp; Audited Support Sessions</span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3 rounded bg-[#F7F8F6] border border-[#E2E7E8]">
                    <div className="text-xs text-[#75818A]">Verified Rental Revenue</div>
                    <div className="text-base sm:text-lg font-bold font-mono-num text-[#172B3A] mt-0.5">
                      {formatKSh(detail.profitability.verifiedRevenueCents)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-[#F7F8F6] border border-[#E2E7E8]">
                    <div className="text-xs text-[#75818A]">Owner Obligations</div>
                    <div className="text-base sm:text-lg font-bold font-mono-num text-[#172B3A] mt-0.5">
                      {formatKSh(detail.profitability.ownerObligationsCents)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-[#F7F8F6] border border-[#E2E7E8]">
                    <div className="text-xs text-[#75818A]">Attributable Expenses</div>
                    <div className="text-base sm:text-lg font-bold font-mono-num text-[#172B3A] mt-0.5">
                      {formatKSh(detail.profitability.totalExpensesCents)}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-[#F7F8F6] border border-[#E2E7E8]">
                    <div className="text-xs text-[#75818A]">Net Business Contribution</div>
                    <div
                      className={`text-base sm:text-lg font-bold font-mono-num mt-0.5 ${
                        detail.profitability.netContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
                      }`}
                    >
                      {formatKSh(detail.profitability.netContributionCents)}
                    </div>
                  </div>
                </div>

                {detail.ownership && (
                  <div className="text-xs text-[#536675] pt-2 border-t border-[#E2E7E8]">
                    <span className="font-semibold text-[#172B3A]">Ownership Arrangement: </span>
                    {String(detail.ownership.ownership_type).replace(/_/g, ' ')}
                    {detail.ownership.owner_name ? ` — ${String(detail.ownership.owner_name)}` : ''} ·{' '}
                    {String(detail.ownership.owner_payout_rule_note)}
                  </div>
                )}

                {((detail.payments && detail.payments.length > 0) || (detail.expenses && detail.expenses.length > 0)) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2.5 border-t border-[#E2E7E8]">
                    <div>
                      <h4 className="text-xs font-semibold text-[#172B3A] mb-1.5">Vehicle Payment Ledger</h4>
                      {!detail.payments || detail.payments.length === 0 ? (
                        <p className="text-xs text-[#75818A]">No payments logged.</p>
                      ) : (
                        <div className="divide-y divide-[#E2E7E8] border border-[#E2E7E8] rounded bg-[#F7F8F6]/60">
                          {detail.payments.map((p) => (
                            <div key={String(p.id)} className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <div className="font-mono-num font-semibold text-[#172B3A] truncate">
                                  {String(p.external_reference)}
                                </div>
                                <div className="text-[#75818A] font-mono-num">{formatDate(String(p.payment_date))}</div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-mono-num font-semibold text-[#172B3A]">
                                  {formatKSh(Number(p.amount_paid_cents))}
                                </div>
                                <div className="text-[11px] text-[#536675]">{String(p.verification_status)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-[#172B3A] mb-1.5">Attributable Expenses</h4>
                      {!detail.expenses || detail.expenses.length === 0 ? (
                        <p className="text-xs text-[#75818A]">No direct vehicle expenses recorded.</p>
                      ) : (
                        <div className="divide-y divide-[#E2E7E8] border border-[#E2E7E8] rounded bg-[#F7F8F6]/60">
                          {detail.expenses.map((ex) => (
                            <div
                              key={String(ex.id)}
                              className={`px-3 py-1.5 flex items-center justify-between gap-2 text-xs ${
                                Number(ex.is_reversed) === 1 ? 'opacity-50 line-through' : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[#172B3A] truncate">{String(ex.description)}</div>
                                <div className="text-[#75818A] font-mono-num">
                                  {String(ex.category)} · {formatDate(String(ex.expense_date))}
                                </div>
                              </div>
                              <div className="font-mono-num font-semibold text-[#172B3A] shrink-0">
                                {formatKSh(Number(ex.amount_cents))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Operational History Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white border border-[#E2E7E8] rounded-md p-4">
                <h3 className="text-sm sm:text-base font-semibold text-[#172B3A] mb-2">Leasing &amp; Booking History</h3>
                {detail.leases.length === 0 && detail.bookings.length === 0 ? (
                  <p className="text-sm text-[#75818A]">No leasing or booking records yet.</p>
                ) : (
                  <div className="divide-y divide-[#E2E7E8]">
                    {detail.leases.map((l) => (
                      <div key={String(l.id)} className="py-2 text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-semibold text-[#172B3A]">{String(l.lease_ref)}</span>
                            <StatusBadge status={String(l.status)} />
                          </div>
                          <div className="text-[#536675] mt-0.5 break-words">
                            Client: {String(l.client_name)} · {formatDate(String(l.collection_at))} to{' '}
                            {formatDate(String(l.expected_return_at))}
                          </div>
                          <div className="text-[#111214] mt-0.5 break-words">
                            <span className="text-[#6C707A]">Destination: </span>
                            {l.destination ? String(l.destination) : 'Not recorded'}
                            <span className="text-[#6C707A]"> · Purpose of Hire: </span>
                            {formatPurposeOfHire(
                              l.purpose_of_hire as string | null | undefined,
                              l.purpose_other_detail as string | null | undefined
                            )}
                          </div>
                        </div>
                        <div className="font-mono-num font-medium text-[#172B3A] shrink-0">
                          {formatKSh(Number(l.agreed_charge_cents))}
                        </div>
                      </div>
                    ))}
                    {detail.bookings.map((bk) => (
                      <div key={`b-${String(bk.id)}`} className="py-2 text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-semibold text-[#172B3A]">{String(bk.booking_ref)}</span>
                            <StatusBadge status={String(bk.status)} />
                          </div>
                          <div className="text-[#536675] mt-0.5 break-words">
                            Booking · Client: {String(bk.client_name)} · {formatDate(String(bk.collection_at))}
                          </div>
                          <div className="text-[#111214] mt-0.5 break-words">
                            <span className="text-[#6C707A]">Destination: </span>
                            {bk.destination ? String(bk.destination) : 'Not recorded'}
                            <span className="text-[#6C707A]"> · Purpose of Hire: </span>
                            {formatPurposeOfHire(
                              bk.purpose_of_hire as string | null | undefined,
                              bk.purpose_other_detail as string | null | undefined
                            )}
                          </div>
                        </div>
                        <div className="font-mono-num font-medium text-[#172B3A] shrink-0">
                          {formatKSh(Number(bk.agreed_charge_cents))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-[#E2E7E8] rounded-md p-4">
                <h3 className="text-sm sm:text-base font-semibold text-[#172B3A] mb-2">Inspections &amp; Maintenance</h3>
                {detail.inspections.length === 0 && detail.maintenance.length === 0 ? (
                  <p className="text-sm text-[#75818A]">No inspections or maintenance records logged.</p>
                ) : (
                  <div className="divide-y divide-[#E2E7E8]">
                    {detail.inspections.map((insp) => (
                      <div key={`i-${String(insp.id)}`} className="py-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#172B3A]">
                            {String(insp.inspection_type)} Inspection · {formatNumber(Number(insp.mileage_reading))} km
                          </span>
                          <span className="font-mono-num text-[#75818A]">{formatDateTime(String(insp.inspected_at))}</span>
                        </div>
                        <p className="text-[#536675] mt-0.5">{String(insp.condition_notes)}</p>
                        {Boolean(insp.damage_found) && (
                          <p className="text-red-700 mt-0.5 font-medium">
                            Damage Flagged: {String(insp.damage_description || 'See incident log')}
                          </p>
                        )}
                      </div>
                    ))}
                    {detail.maintenance.map((m) => (
                      <div key={`m-${String(m.id)}`} className="py-2 text-xs flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#172B3A]">{String(m.title)}</div>
                          <div className="text-[#75818A]">{formatDate(String(m.scheduled_date))}</div>
                        </div>
                        <StatusBadge status={String(m.status)} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Update Status Modal */}
        <Modal
          open={statusModalOpen}
          onClose={() => setStatusModalOpen(false)}
          title={`Update ${detail?.vehicle.registration_number || 'Vehicle'}`}
          subtitle="Status transitions enforce return & inspection verification rules."
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleUpdateVehicle} className="space-y-4">
            {actionError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{actionError}</div>
            )}
            <div>
              <label htmlFor="v-status" className="block text-sm font-medium text-[#202B33] mb-1">
                Operational Status
              </label>
              <select
                id="v-status"
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as VehicleStatus)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="AVAILABLE">Available</option>
                <option value="RESERVED">Reserved</option>
                <option value="LEASED">Currently Leased</option>
                <option value="OVERDUE">Overdue</option>
                <option value="MAINTENANCE">Under Maintenance</option>
                <option value="REPAIR">Under Repair</option>
                <option value="UNAVAILABLE">Temporarily Unavailable</option>
              </select>
            </div>
            <div>
              <label htmlFor="v-mileage" className="block text-sm font-medium text-[#202B33] mb-1">
                Current Mileage (km)
              </label>
              <input
                id="v-mileage"
                type="number"
                required
                value={nextMileage}
                onChange={(e) => setNextMileage(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="v-cond" className="block text-sm font-medium text-[#202B33] mb-1">
                Condition Notes
              </label>
              <textarea
                id="v-cond"
                rows={3}
                value={nextCondition}
                onChange={(e) => setNextCondition(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium"
              >
                Save Changes
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Centralised Vehicle Register</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            Real-time fleet availability, expected return coordination, service intervals, and insurance status.
          </p>
        </div>
        {hasPerm(user, 'manage_vehicles') && (
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              setCreateOpen(true);
            }}
            className="h-10 px-4 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Register Vehicle</span>
          </button>
        )}
      </div>

      {/* Scrollable Status Filter Tabs */}
      <div className="flex items-center gap-1.5 -mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto no-scrollbar pb-0.5">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
              statusFilter === tab.id
                ? 'bg-[#172B3A] text-white border-[#172B3A]'
                : 'bg-white text-[#536675] border-[#E2E7E8] hover:text-[#172B3A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-56 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
          ))}
        </div>
      ) : vehicles.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center space-y-2.5">
          <p className="text-sm text-[#536675]">
            {statusFilter === 'ALL' && !globalSearch.trim()
              ? 'No vehicles registered in the fleet yet.'
              : 'No vehicles match the selected filter criteria.'}
          </p>
          {statusFilter === 'ALL' && !globalSearch.trim() && hasPerm(user, 'manage_vehicles') && (
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setCreateOpen(true);
              }}
              className="h-9 px-3.5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register First Vehicle</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {vehicles.map((v) => (
            <div
              key={v.id}
              className="bg-white border border-[#E2E7E8] rounded-md p-3.5 min-w-0 flex flex-col justify-between gap-3 hover:border-[#B87948]/60 transition-colors"
            >
              <div className="space-y-2.5 min-w-0">
                <VehicleIllustration
                  category={v.category}
                  registrationNumber={v.registration_number}
                  color={v.color}
                  compact
                />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-semibold text-[#172B3A] truncate">
                      {v.year} {v.make} {v.model}
                    </h3>
                    <div className="text-xs text-[#75818A] font-mono-num mt-0.5 break-words">
                      {formatNumber(v.current_mileage)} km · Ins Exp {formatDate(v.insurance_expiry_date)}
                    </div>
                  </div>
                  <StatusBadge status={v.status} />
                </div>

                {v.active_expected_return_at && (
                  <div className="text-xs bg-[#F7F8F6] border border-[#E2E7E8] rounded px-2.5 py-1.5 text-[#202B33] break-words">
                    Expected Return ({v.active_lease_ref}):{' '}
                    <span className="font-mono-num font-semibold">{formatDateTime(v.active_expected_return_at)}</span>
                  </div>
                )}
                {v.next_booking_at && (
                  <div className="text-xs bg-[#F7F8F6] border border-[#E2E7E8] rounded px-2.5 py-1.5 text-[#536675] break-words">
                    Next Confirmed Booking:{' '}
                    <span className="font-mono-num font-semibold text-[#172B3A]">
                      {formatDateTime(v.next_booking_at)}
                    </span>
                  </div>
                )}

                {hasSensitiveAccess(user) && v.profitability && (
                  <div className="pt-2 border-t border-[#E2E7E8] flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="text-[#75818A]">
                      {v.ownership?.ownership_type ? v.ownership.ownership_type.replace(/_/g, ' ') : 'Fleet Asset'}
                    </span>
                    <span
                      className={`font-mono-num font-semibold ${
                        v.profitability.netContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
                      }`}
                    >
                      Net: {formatKSh(v.profitability.netContributionCents)}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => openVehicleDetail(v.id)}
                className="w-full min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] hover:border-[#172B3A] bg-[#F7F8F6] hover:bg-white text-[#172B3A] rounded-md text-xs font-semibold transition-colors"
              >
                Open Vehicle Dossier
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Register Vehicle Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register New Vehicle"
        subtitle="Add a vehicle to the centralised register with VIN, insurance, and service interval tracking."
      >
        <form onSubmit={handleRegisterVehicle} className="space-y-4">
          {actionError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{actionError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="rv-reg" className="block text-sm font-medium text-[#202B33] mb-1">
                Registration Number *
              </label>
              <input
                id="rv-reg"
                required
                value={formReg}
                onChange={(e) => setFormReg(e.target.value)}
                placeholder="e.g. KDP 123A"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-vin" className="block text-sm font-medium text-[#202B33] mb-1">
                VIN / Chassis Number *
              </label>
              <input
                id="rv-vin"
                required
                value={formVin}
                onChange={(e) => setFormVin(e.target.value)}
                placeholder="e.g. JTEBR3FJ00K..."
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-make" className="block text-sm font-medium text-[#202B33] mb-1">
                Make *
              </label>
              <input
                id="rv-make"
                required
                value={formMake}
                onChange={(e) => setFormMake(e.target.value)}
                placeholder="e.g. Toyota"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="rv-model" className="block text-sm font-medium text-[#202B33] mb-1">
                Model *
              </label>
              <input
                id="rv-model"
                required
                value={formModel}
                onChange={(e) => setFormModel(e.target.value)}
                placeholder="e.g. Harrier"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="rv-year" className="block text-sm font-medium text-[#202B33] mb-1">
                Year *
              </label>
              <input
                id="rv-year"
                type="number"
                required
                value={formYear}
                onChange={(e) => setFormYear(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-cat" className="block text-sm font-medium text-[#202B33] mb-1">
                Category *
              </label>
              <select
                id="rv-cat"
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as VehicleCategory)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="SUV">SUV</option>
                <option value="Sedan">Sedan</option>
                <option value="Crossover">Crossover</option>
                <option value="Executive">Executive</option>
              </select>
            </div>
            <div>
              <label htmlFor="rv-color" className="block text-sm font-medium text-[#202B33] mb-1">
                Colour
              </label>
              <input
                id="rv-color"
                value={formColor}
                onChange={(e) => setFormColor(e.target.value)}
                placeholder="e.g. Pearl White"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="rv-mileage" className="block text-sm font-medium text-[#202B33] mb-1">
                Current Mileage (km) *
              </label>
              <input
                id="rv-mileage"
                type="number"
                required
                value={formMileage}
                onChange={(e) => setFormMileage(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-ins" className="block text-sm font-medium text-[#202B33] mb-1">
                Insurance Provider *
              </label>
              <input
                id="rv-ins"
                required
                value={formInsProvider}
                onChange={(e) => setFormInsProvider(e.target.value)}
                placeholder="e.g. Jubilee Insurance"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="rv-pol" className="block text-sm font-medium text-[#202B33] mb-1">
                Policy Number *
              </label>
              <input
                id="rv-pol"
                required
                value={formInsPolicy}
                onChange={(e) => setFormInsPolicy(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-insexp" className="block text-sm font-medium text-[#202B33] mb-1">
                Insurance Expiry Date *
              </label>
              <input
                id="rv-insexp"
                type="date"
                required
                value={formInsExpiry}
                onChange={(e) => setFormInsExpiry(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="rv-srv" className="block text-sm font-medium text-[#202B33] mb-1">
                Next Service Date *
              </label>
              <input
                id="rv-srv"
                type="date"
                required
                value={formNextService}
                onChange={(e) => setFormNextService(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="rv-rate" className="block text-sm font-medium text-[#202B33] mb-1">
                Standard Daily Rate (KSh)
              </label>
              <input
                id="rv-rate"
                type="number"
                value={formRate}
                onChange={(e) => setFormRate(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium"
            >
              Save Vehicle
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
