import { useEffect, useState } from 'react';
import { Plus, CheckCircle2, ClipboardCheck, CornerDownLeft } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, BookingRecord, ClientRecord, LeaseRecord, VehicleRecord } from '../types';
import { formatDateTime, formatKSh, formatNumber, hasPerm } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface BookingsLeasesPageProps {
  user: AuthUser;
  globalSearch: string;
}

export function BookingsLeasesPage({ user, globalSearch }: BookingsLeasesPageProps) {
  const [subTab, setSubTab] = useState<'LEASES' | 'BOOKINGS'>('LEASES');
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [leases, setLeases] = useState<LeaseRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create Booking Modal
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [bClientId, setBClientId] = useState('');
  const [bVehicleId, setBVehicleId] = useState('');
  const [bCollectAt, setBCollectAt] = useState('');
  const [bReturnAt, setBReturnAt] = useState('');
  const [bChargeKsh, setBChargeKsh] = useState('20000');
  const [bStatus, setBStatus] = useState<'CONFIRMED' | 'ENQUIRY'>('CONFIRMED');
  const [bNotes, setBNotes] = useState('');

  // Activate Lease Modal (from booking or direct)
  const [activateModalOpen, setActivateModalOpen] = useState(false);
  const [actBooking, setActBooking] = useState<BookingRecord | null>(null);
  const [actClientId, setActClientId] = useState('');
  const [actVehicleId, setActVehicleId] = useState('');
  const [actReturnAt, setActReturnAt] = useState('');
  const [actChargeKsh, setActChargeKsh] = useState('');
  const [actMileage, setActMileage] = useState('');
  const [actCondNotes, setActCondNotes] = useState('Verified clean exterior, spare tyre, and fuel level at collection.');
  const [actTerms, setActTerms] = useState('Standard vehicle lease agreement terms.');

  // Record Return Modal
  const [returnLease, setReturnLease] = useState<LeaseRecord | null>(null);
  const [retMileage, setRetMileage] = useState('');

  // Complete Return Inspection Modal
  const [inspectLease, setInspectLease] = useState<LeaseRecord | null>(null);
  const [inspMileage, setInspMileage] = useState('');
  const [inspNotes, setInspNotes] = useState('Returned in satisfactory condition.');
  const [inspDamageFound, setInspDamageFound] = useState(false);
  const [inspDamageDesc, setInspDamageDesc] = useState('');
  const [inspRepairEstKsh, setInspRepairEstKsh] = useState('0');
  const [inspClientLiable, setInspClientLiable] = useState(true);

  const [modalError, setModalError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [bRes, lRes, vRes, cRes] = await Promise.all([
        apiRequest<{ bookings: BookingRecord[] }>('/bookings'),
        apiRequest<{ leases: LeaseRecord[] }>('/leases'),
        apiRequest<{ vehicles: VehicleRecord[] }>('/vehicles'),
        apiRequest<{ clients: ClientRecord[] }>('/clients'),
      ]);
      setBookings(bRes.bookings);
      setLeases(lRes.leases);
      setVehicles(vRes.vehicles);
      setClients(cRes.clients);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bookings and leases.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const searchLower = globalSearch.trim().toLowerCase();
  const filteredLeases = leases.filter((l) =>
    !searchLower
      ? true
      : l.lease_ref.toLowerCase().includes(searchLower) ||
        l.registration_number.toLowerCase().includes(searchLower) ||
        l.client_name.toLowerCase().includes(searchLower)
  );
  const filteredBookings = bookings.filter((b) =>
    !searchLower
      ? true
      : b.booking_ref.toLowerCase().includes(searchLower) ||
        b.registration_number.toLowerCase().includes(searchLower) ||
        b.client_name.toLowerCase().includes(searchLower)
  );

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/bookings', {
        method: 'POST',
        body: JSON.stringify({
          clientId: Number(bClientId),
          vehicleId: Number(bVehicleId),
          collectionAt: bCollectAt,
          expectedReturnAt: bReturnAt,
          agreedChargeKsh: Number(bChargeKsh),
          status: bStatus,
          notes: bNotes,
        }),
      });
      setBookingModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create booking.');
    }
  };

  const handleBookingStatus = async (id: number, status: string) => {
    setError(null);
    try {
      await apiRequest(`/bookings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update booking status.');
    }
  };

  const openActivateModal = (booking: BookingRecord | null) => {
    setModalError(null);
    setActBooking(booking);
    if (booking) {
      const veh = vehicles.find((v) => v.id === booking.vehicle_id);
      setActMileage(veh ? String(veh.current_mileage) : '0');
    } else {
      setActClientId(clients[0] ? String(clients[0].id) : '');
      const avail = vehicles.find((v) => v.status === 'AVAILABLE') || vehicles[0];
      setActVehicleId(avail ? String(avail.id) : '');
      setActMileage(avail ? String(avail.current_mileage) : '0');
      setActChargeKsh('20000');
      const plus2Days = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16);
      setActReturnAt(plus2Days);
    }
    setActivateModalOpen(true);
  };

  const handleActivateLease = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/leases/activate', {
        method: 'POST',
        body: JSON.stringify(
          actBooking
            ? {
                bookingId: actBooking.id,
                collectionMileage: Number(actMileage),
                conditionNotes: actCondNotes,
                termsSummary: actTerms,
              }
            : {
                clientId: Number(actClientId),
                vehicleId: Number(actVehicleId),
                expectedReturnAt: actReturnAt,
                agreedChargeKsh: Number(actChargeKsh),
                collectionMileage: Number(actMileage),
                conditionNotes: actCondNotes,
                termsSummary: actTerms,
              }
        ),
      });
      setActivateModalOpen(false);
      setSubTab('LEASES');
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to activate lease.');
    }
  };

  const handleRecordReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnLease) return;
    setModalError(null);
    try {
      await apiRequest(`/leases/${returnLease.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ returnMileage: Number(retMileage) }),
      });
      setReturnLease(null);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to record return.');
    }
  };

  const handleCompleteInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectLease) return;
    setModalError(null);
    try {
      await apiRequest('/inspections', {
        method: 'POST',
        body: JSON.stringify({
          leaseId: inspectLease.id,
          vehicleId: inspectLease.vehicle_id,
          inspectionType: 'RETURN',
          mileageReading: Number(inspMileage),
          conditionNotes: inspNotes,
          damageFound: inspDamageFound,
          damageDescription: inspDamageDesc,
          estimatedRepairCostKsh: Number(inspRepairEstKsh),
          clientLiable: inspClientLiable,
        }),
      });
      setInspectLease(null);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to complete inspection.');
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Header + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Bookings &amp; Leasing Lifecycle</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            Bookings are separated from Active Leases. Vehicles require actual return and condition inspection before becoming available again.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          {hasPerm(user, 'manage_bookings') && (
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setBClientId(clients[0] ? String(clients[0].id) : '');
                const avail = vehicles.find((v) => v.status === 'AVAILABLE') || vehicles[0];
                setBVehicleId(avail ? String(avail.id) : '');
                setBCollectAt(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
                setBReturnAt(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16));
                setBookingModalOpen(true);
              }}
              className="min-h-[42px] sm:h-9 px-3.5 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>New Booking</span>
            </button>
          )}
          {hasPerm(user, 'manage_leases') && (
            <button
              type="button"
              onClick={() => openActivateModal(null)}
              className="min-h-[42px] sm:h-9 px-3.5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Direct Collection / Lease</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-2 border-b border-[#E2E7E8] overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setSubTab('LEASES')}
          className={`min-h-[42px] px-3.5 py-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'LEASES'
              ? 'border-[#B87948] text-[#172B3A]'
              : 'border-transparent text-[#75818A] hover:text-[#172B3A]'
          }`}
        >
          Leases ({filteredLeases.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('BOOKINGS')}
          className={`min-h-[42px] px-3.5 py-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            subTab === 'BOOKINGS'
              ? 'border-[#B87948] text-[#172B3A]'
              : 'border-transparent text-[#75818A] hover:text-[#172B3A]'
          }`}
        >
          Bookings &amp; Enquiries ({filteredBookings.length})
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="h-48 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : subTab === 'LEASES' ? (
        filteredLeases.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            {!searchLower && leases.length === 0
              ? 'No active or completed leases recorded yet.'
              : 'No leases match your search criteria.'}
          </div>
        ) : (
        <>
          {/* Mobile Leases List (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredLeases.map((l) => (
              <div key={l.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num text-xs font-semibold text-[#172B3A] break-all">{l.lease_ref}</div>
                    <div className="text-sm font-semibold text-[#172B3A] break-words">
                      {l.registration_number} · {l.make} {l.model}
                    </div>
                    <div className="text-xs text-[#536675] break-words">{l.client_name}</div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={l.status} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#E2E7E8]">
                  <div className="min-w-0">
                    <span className="text-[#75818A]">Expected Return</span>
                    <div className="font-mono-num text-[#202B33] break-words">{formatDateTime(l.expected_return_at)}</div>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[#75818A]">Outstanding</span>
                    <div
                      className={`font-mono-num font-semibold break-words ${
                        l.financials.outstandingBalanceCents > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {formatKSh(l.financials.outstandingBalanceCents)}
                    </div>
                  </div>
                </div>

                {hasPerm(user, 'manage_leases') && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {(l.status === 'ACTIVE' || l.status === 'OVERDUE') && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setReturnLease(l);
                          setRetMileage(String(l.collection_mileage + 150));
                        }}
                        className="flex-1 min-w-[140px] min-h-[42px] px-3 bg-[#172B3A] text-white rounded text-xs font-semibold"
                      >
                        Record Actual Return
                      </button>
                    )}
                    {l.status === 'RETURNED_PENDING_INSPECTION' && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setInspectLease(l);
                          setInspMileage(String(l.return_mileage || l.collection_mileage));
                          setInspDamageFound(false);
                        }}
                        className="flex-1 min-w-[160px] min-h-[42px] px-3 bg-[#B87948] text-white rounded text-xs font-semibold"
                      >
                        Complete Return Inspection
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop/Tablet Leases Table (>= md) */}
          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[780px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Lease Ref</th>
                  <th className="py-2.5 px-3.5">Vehicle</th>
                  <th className="py-2.5 px-3.5">Client</th>
                  <th className="py-2.5 px-3.5">Schedule (Expected vs Actual)</th>
                  <th className="py-2.5 px-3.5 text-right">Agreed / Balance</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5 text-right">Workflow Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-sm">
                {filteredLeases.map((l) => (
                  <tr key={l.id} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5 font-mono-num text-xs font-semibold text-[#172B3A] whitespace-nowrap">
                      {l.lease_ref}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num font-semibold text-xs text-[#172B3A]">{l.registration_number}</div>
                      <div className="text-xs text-[#75818A]">{l.make} {l.model}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="text-xs font-medium text-[#202B33]">{l.client_name}</div>
                      <div className="text-[11px] font-mono-num text-[#75818A]">{l.client_phone}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-xs">
                      <div className="font-mono-num text-[#202B33]">Exp: {formatDateTime(l.expected_return_at)}</div>
                      <div className="font-mono-num text-[#75818A]">
                        Act: {l.actual_return_at ? formatDateTime(l.actual_return_at) : 'Not returned yet'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 text-right text-xs font-mono-num">
                      <div className="text-[#172B3A]">{formatKSh(l.agreed_charge_cents)}</div>
                      <div
                        className={
                          l.financials.outstandingBalanceCents > 0 ? 'text-red-700 font-semibold' : 'text-emerald-800'
                        }
                      >
                        Bal: {formatKSh(l.financials.outstandingBalanceCents)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge status={l.status} />
                    </td>
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                      {hasPerm(user, 'manage_leases') && (l.status === 'ACTIVE' || l.status === 'OVERDUE') && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setReturnLease(l);
                            setRetMileage(String(l.collection_mileage + 150));
                          }}
                          className="h-8 px-3 bg-[#172B3A] hover:bg-[#223d52] text-white rounded text-xs font-medium inline-flex items-center gap-1"
                        >
                          <CornerDownLeft className="w-3.5 h-3.5" />
                          <span>Record Return</span>
                        </button>
                      )}
                      {hasPerm(user, 'manage_leases') && l.status === 'RETURNED_PENDING_INSPECTION' && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setInspectLease(l);
                            setInspMileage(String(l.return_mileage || l.collection_mileage));
                            setInspDamageFound(false);
                          }}
                          className="h-8 px-3 bg-[#B87948] hover:bg-[#9f6538] text-white rounded text-xs font-medium inline-flex items-center gap-1"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </button>
                      )}
                      {l.status === 'COMPLETED' && (
                        <span className="text-xs text-[#75818A]">Inspected &amp; Closed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
        )
      ) : filteredBookings.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
          {!searchLower && bookings.length === 0
            ? 'No vehicle bookings or enquiries recorded yet.'
            : 'No bookings match your search criteria.'}
        </div>
      ) : (
        /* BOOKINGS TAB */
        <>
          <div className="md:hidden space-y-2.5">
            {filteredBookings.map((b) => (
              <div key={b.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num text-xs font-semibold text-[#172B3A] break-all">{b.booking_ref}</div>
                    <div className="text-sm font-semibold text-[#172B3A] break-words">
                      {b.registration_number} · {b.client_name}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={b.status} />
                  </div>
                </div>
                <div className="text-xs font-mono-num text-[#536675] break-words">
                  {formatDateTime(b.collection_at)} → {formatDateTime(b.expected_return_at)} · {formatKSh(b.agreed_charge_cents)}
                </div>
                {b.status === 'CONFIRMED' && hasPerm(user, 'manage_leases') && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => openActivateModal(b)}
                      className="flex-1 min-w-[155px] min-h-[42px] px-3 bg-[#B87948] text-white rounded text-xs font-semibold"
                    >
                      Collect &amp; Activate Lease
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBookingStatus(b.id, 'CANCELLED')}
                      className="min-h-[42px] px-3.5 border border-[#E2E7E8] rounded text-xs text-[#536675]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                {b.status === 'ENQUIRY' && hasPerm(user, 'manage_bookings') && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleBookingStatus(b.id, 'CONFIRMED')}
                      className="flex-1 min-w-[140px] min-h-[42px] px-3 bg-[#172B3A] text-white rounded text-xs font-semibold"
                    >
                      Confirm Booking
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBookingStatus(b.id, 'CANCELLED')}
                      className="min-h-[42px] px-3.5 border border-[#E2E7E8] rounded text-xs text-[#536675]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[760px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Booking Ref</th>
                  <th className="py-2.5 px-3.5">Vehicle</th>
                  <th className="py-2.5 px-3.5">Client</th>
                  <th className="py-2.5 px-3.5">Collection → Return</th>
                  <th className="py-2.5 px-3.5 text-right">Agreed Charge</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-sm">
                {filteredBookings.map((b) => (
                  <tr key={b.id} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5 font-mono-num text-xs font-semibold text-[#172B3A]">{b.booking_ref}</td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num text-xs font-semibold text-[#172B3A]">{b.registration_number}</div>
                      <div className="text-xs text-[#75818A]">{b.make} {b.model}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-xs font-medium text-[#202B33]">{b.client_name}</td>
                    <td className="py-2.5 px-3.5 text-xs font-mono-num text-[#536675]">
                      <div>{formatDateTime(b.collection_at)}</div>
                      <div>{formatDateTime(b.expected_return_at)}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num text-xs font-semibold text-[#172B3A]">
                      {formatKSh(b.agreed_charge_cents)}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-2">
                      {b.status === 'CONFIRMED' && hasPerm(user, 'manage_leases') && (
                        <>
                          <button
                            type="button"
                            onClick={() => openActivateModal(b)}
                            className="h-8 px-3 bg-[#B87948] hover:bg-[#9f6538] text-white rounded text-xs font-medium"
                          >
                            Collect &amp; Activate
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBookingStatus(b.id, 'CANCELLED')}
                            className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs text-[#536675] hover:text-red-700"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                      {b.status === 'ENQUIRY' && hasPerm(user, 'manage_bookings') && (
                        <button
                          type="button"
                          onClick={() => handleBookingStatus(b.id, 'CONFIRMED')}
                          className="h-8 px-3 bg-[#172B3A] hover:bg-[#223d52] text-white rounded text-xs font-medium"
                        >
                          Confirm
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* New Booking Modal */}
      <Modal
        open={bookingModalOpen}
        onClose={() => setBookingModalOpen(false)}
        title="Register Vehicle Booking"
        subtitle="Confirmed bookings perform transactional conflict checks against active leases and existing reservations."
      >
        <form onSubmit={handleCreateBooking} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="bk-client" className="block text-sm font-medium text-[#202B33] mb-1">
                Client *
              </label>
              <select
                id="bk-client"
                value={bClientId}
                onChange={(e) => setBClientId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bk-vehicle" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle *
              </label>
              <select
                id="bk-vehicle"
                value={bVehicleId}
                onChange={(e) => setBVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} — {v.make} {v.model} ({v.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bk-col" className="block text-sm font-medium text-[#202B33] mb-1">
                Collection Date &amp; Time *
              </label>
              <input
                id="bk-col"
                type="datetime-local"
                required
                value={bCollectAt}
                onChange={(e) => setBCollectAt(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="bk-ret" className="block text-sm font-medium text-[#202B33] mb-1">
                Expected Return Date &amp; Time *
              </label>
              <input
                id="bk-ret"
                type="datetime-local"
                required
                value={bReturnAt}
                onChange={(e) => setBReturnAt(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="bk-charge" className="block text-sm font-medium text-[#202B33] mb-1">
                Agreed Charge (KSh) *
              </label>
              <input
                id="bk-charge"
                type="number"
                required
                min="1"
                value={bChargeKsh}
                onChange={(e) => setBChargeKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="bk-status" className="block text-sm font-medium text-[#202B33] mb-1">
                Booking Status
              </label>
              <select
                id="bk-status"
                value={bStatus}
                onChange={(e) => setBStatus(e.target.value as 'CONFIRMED' | 'ENQUIRY')}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="CONFIRMED">Confirmed Reservation</option>
                <option value="ENQUIRY">Tentative Enquiry</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="bk-notes" className="block text-sm font-medium text-[#202B33] mb-1">
                Notes
              </label>
              <textarea
                id="bk-notes"
                rows={2}
                value={bNotes}
                onChange={(e) => setBNotes(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>

          {(clients.length === 0 || vehicles.length === 0) && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Register at least one client and one vehicle before creating a booking.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBookingModalOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={clients.length === 0 || vehicles.length === 0}
              className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Save Booking
            </button>
          </div>
        </form>
      </Modal>

      {/* Collect & Activate Lease Modal */}
      <Modal
        open={activateModalOpen}
        onClose={() => setActivateModalOpen(false)}
        title={actBooking ? `Activate Lease from ${actBooking.booking_ref}` : 'Collect Vehicle & Activate Lease'}
        subtitle="Records actual vehicle handover, odometer reading, and mandatory collection inspection."
      >
        <form onSubmit={handleActivateLease} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          {!actBooking && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="al-client" className="block text-sm font-medium text-[#202B33] mb-1">
                  Client *
                </label>
                <select
                  id="al-client"
                  value={actClientId}
                  onChange={(e) => setActClientId(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="al-vehicle" className="block text-sm font-medium text-[#202B33] mb-1">
                  Vehicle *
                </label>
                <select
                  id="al-vehicle"
                  value={actVehicleId}
                  onChange={(e) => {
                    setActVehicleId(e.target.value);
                    const v = vehicles.find((x) => x.id === Number(e.target.value));
                    if (v) setActMileage(String(v.current_mileage));
                  }}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration_number} — {v.make} {v.model} ({v.status})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="al-ret" className="block text-sm font-medium text-[#202B33] mb-1">
                  Expected Return *
                </label>
                <input
                  id="al-ret"
                  type="datetime-local"
                  required
                  value={actReturnAt}
                  onChange={(e) => setActReturnAt(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label htmlFor="al-charge" className="block text-sm font-medium text-[#202B33] mb-1">
                  Agreed Charge (KSh) *
                </label>
                <input
                  id="al-charge"
                  type="number"
                  required
                  min="1"
                  value={actChargeKsh}
                  onChange={(e) => setActChargeKsh(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="al-mil" className="block text-sm font-medium text-[#202B33] mb-1">
              Collection Odometer Mileage (km) *
            </label>
            <input
              id="al-mil"
              type="number"
              required
              value={actMileage}
              onChange={(e) => setActMileage(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="al-cond" className="block text-sm font-medium text-[#202B33] mb-1">
              Collection Inspection Notes *
            </label>
            <textarea
              id="al-cond"
              rows={2}
              required
              value={actCondNotes}
              onChange={(e) => setActCondNotes(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="al-terms" className="block text-sm font-medium text-[#202B33] mb-1">
              Applicable Lease Terms
            </label>
            <input
              id="al-terms"
              value={actTerms}
              onChange={(e) => setActTerms(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>

          {!actBooking && (clients.length === 0 || vehicles.length === 0) && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Register at least one client and one vehicle before activating a direct lease.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setActivateModalOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!actBooking && (clients.length === 0 || vehicles.length === 0)}
              className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Confirm Handover &amp; Activate
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Actual Return Modal */}
      <Modal
        open={Boolean(returnLease)}
        onClose={() => setReturnLease(null)}
        title={`Record Actual Return — ${returnLease?.lease_ref || ''}`}
        subtitle="Vehicle will move to Pending Inspection and remain unavailable until return inspection completes."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleRecordReturn} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="text-xs text-[#536675] bg-[#F7F8F6] border border-[#E2E7E8] rounded p-3">
            Vehicle: <strong className="text-[#172B3A]">{returnLease?.registration_number}</strong> · Collection Mileage:{' '}
            <span className="font-mono-num">{formatNumber(returnLease?.collection_mileage)} km</span>
          </div>
          <div>
            <label htmlFor="ret-mil" className="block text-sm font-medium text-[#202B33] mb-1">
              Return Odometer Mileage (km) *
            </label>
            <input
              id="ret-mil"
              type="number"
              required
              min={returnLease?.collection_mileage || 0}
              value={retMileage}
              onChange={(e) => setRetMileage(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReturnLease(null)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium"
            >
              Record Return
            </button>
          </div>
        </form>
      </Modal>

      {/* Complete Return Inspection Modal */}
      <Modal
        open={Boolean(inspectLease)}
        onClose={() => setInspectLease(null)}
        title={`Return Inspection — ${inspectLease?.registration_number || ''}`}
        subtitle="Assess vehicle condition before releasing vehicle back to Available or sending to Repair."
      >
        <form onSubmit={handleCompleteInspection} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="ri-mil" className="block text-sm font-medium text-[#202B33] mb-1">
              Verified Mileage Reading (km) *
            </label>
            <input
              id="ri-mil"
              type="number"
              required
              value={inspMileage}
              onChange={(e) => setInspMileage(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="ri-notes" className="block text-sm font-medium text-[#202B33] mb-1">
              Condition Observations *
            </label>
            <textarea
              id="ri-notes"
              rows={2}
              required
              value={inspNotes}
              onChange={(e) => setInspNotes(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              id="ri-dmg"
              type="checkbox"
              checked={inspDamageFound}
              onChange={(e) => setInspDamageFound(e.target.checked)}
              className="w-4 h-4 accent-[#B87948]"
            />
            <label htmlFor="ri-dmg" className="text-sm font-medium text-[#202B33]">
              Damage identified on return (will log Incident &amp; mark vehicle Under Repair)
            </label>
          </div>

          {inspDamageFound && (
            <div className="space-y-3 p-3.5 bg-[#F7F8F6] border border-[#E2E7E8] rounded-md">
              <div>
                <label htmlFor="ri-ddesc" className="block text-xs font-medium text-[#202B33] mb-1">
                  Damage Description *
                </label>
                <input
                  id="ri-ddesc"
                  required
                  value={inspDamageDesc}
                  onChange={(e) => setInspDamageDesc(e.target.value)}
                  placeholder="Describe affected panel, glass, or mechanical damage..."
                  className="w-full h-11 sm:h-10 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ri-est" className="block text-xs font-medium text-[#202B33] mb-1">
                    Estimated Repair Cost (KSh)
                  </label>
                  <input
                    id="ri-est"
                    type="number"
                    value={inspRepairEstKsh}
                    onChange={(e) => setInspRepairEstKsh(e.target.value)}
                    className="w-full h-11 sm:h-10 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num bg-white"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-[#202B33]">
                    <input
                      type="checkbox"
                      checked={inspClientLiable}
                      onChange={(e) => setInspClientLiable(e.target.checked)}
                      className="w-4 h-4 accent-[#B87948]"
                    />
                    Client responsible under lease agreement
                  </label>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInspectLease(null)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium"
            >
              Complete Inspection
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
