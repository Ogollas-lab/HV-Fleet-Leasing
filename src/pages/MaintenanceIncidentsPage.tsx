import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, ClientRecord, VehicleRecord } from '../types';
import { formatDate, formatDateTime, formatKSh, formatNumber, hasPerm, hasSensitiveAccess } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface MaintenanceIncidentsPageProps {
  user: AuthUser;
}

export function MaintenanceIncidentsPage({ user }: MaintenanceIncidentsPageProps) {
  const [subTab, setSubTab] = useState<'MAINTENANCE' | 'INCIDENTS' | 'INSPECTIONS'>('MAINTENANCE');
  const [maintenance, setMaintenance] = useState<Array<Record<string, unknown>>>([]);
  const [incidents, setIncidents] = useState<Array<Record<string, unknown>>>([]);
  const [inspections, setInspections] = useState<Array<Record<string, unknown>>>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [maintOpen, setMaintOpen] = useState(false);
  const [mVehicleId, setMVehicleId] = useState('');
  const [mType, setMType] = useState('SCHEDULED_SERVICE');
  const [mTitle, setMTitle] = useState('');
  const [mDesc, setMDesc] = useState('');
  const [mDate, setMDate] = useState(new Date().toISOString().slice(0, 10));
  const [mStatus, setMStatus] = useState('UPCOMING');
  const [mCostKsh, setMCostKsh] = useState('0');

  const [incOpen, setIncOpen] = useState(false);
  const [iVehicleId, setIVehicleId] = useState('');
  const [iClientId, setIClientId] = useState('');
  const [iType, setIType] = useState('VEHICLE_DAMAGE');
  const [iDesc, setIDesc] = useState('');
  const [iEvidence, setIEvidence] = useState('');
  const [iLiable, setILiable] = useState(true);
  const [iChargeKsh, setIChargeKsh] = useState('0');

  const [modalError, setModalError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [mRes, incRes, inspRes, vRes, cRes] = await Promise.all([
        apiRequest<{ maintenance: Array<Record<string, unknown>> }>('/maintenance'),
        apiRequest<{ incidents: Array<Record<string, unknown>> }>('/incidents'),
        apiRequest<{ inspections: Array<Record<string, unknown>> }>('/inspections'),
        apiRequest<{ vehicles: VehicleRecord[] }>('/vehicles'),
        apiRequest<{ clients: ClientRecord[] }>('/clients'),
      ]);
      setMaintenance(mRes.maintenance);
      setIncidents(incRes.incidents);
      setInspections(inspRes.inspections);
      setVehicles(vRes.vehicles);
      setClients(cRes.clients);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateMaint = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: Number(mVehicleId),
          recordType: mType,
          title: mTitle,
          description: mDesc,
          scheduledDate: mDate,
          status: mStatus,
          costKsh: hasSensitiveAccess(user) ? Number(mCostKsh) : 0,
        }),
      });
      setMaintOpen(false);
      setMTitle('');
      setMDesc('');
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create maintenance record.');
    }
  };

  const handleMaintStatus = async (id: number, status: string) => {
    await apiRequest(`/maintenance/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadAll();
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/incidents', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: Number(iVehicleId),
          clientId: iClientId ? Number(iClientId) : null,
          incidentType: iType,
          description: iDesc,
          evidenceNote: iEvidence,
          clientLiable: iLiable,
          chargeAmountKsh: Number(iChargeKsh),
        }),
      });
      setIncOpen(false);
      setIDesc('');
      setIEvidence('');
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to log incident.');
    }
  };

  const handleIncidentStatus = async (id: number, resolutionStatus: string) => {
    await apiRequest(`/incidents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ resolutionStatus }),
    });
    await loadAll();
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Maintenance, Inspections &amp; Incidents</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            Service schedules, workshop repairs, collection/return condition logs, and operational incident tracking.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
          {hasPerm(user, 'manage_maintenance') && (
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setMVehicleId(vehicles[0] ? String(vehicles[0].id) : '');
                setMaintOpen(true);
              }}
              className="min-h-[42px] sm:h-9 px-3.5 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Schedule Service</span>
            </button>
          )}
          {hasPerm(user, 'manage_incidents') && (
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setIVehicleId(vehicles[0] ? String(vehicles[0].id) : '');
                setIClientId(clients[0] ? String(clients[0].id) : '');
                setIncOpen(true);
              }}
              className="min-h-[42px] sm:h-9 px-3.5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Log Incident</span>
            </button>
          )}
        </div>
      </div>

      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 border-b border-[#E2E7E8] overflow-x-auto no-scrollbar">
        {[
          { id: 'MAINTENANCE', label: `Maintenance & Repairs (${maintenance.length})` },
          { id: 'INCIDENTS', label: `Incidents (${incidents.length})` },
          { id: 'INSPECTIONS', label: `Inspections (${inspections.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
              subTab === t.id
                ? 'border-[#B87948] text-[#172B3A]'
                : 'border-transparent text-[#75818A] hover:text-[#172B3A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : subTab === 'MAINTENANCE' ? (
        maintenance.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No maintenance schedules or workshop repair records yet.
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {maintenance.map((m) => (
            <div key={String(m.id)} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-num text-xs font-semibold text-[#172B3A] break-words">
                    {String(m.registration_number)} · {String(m.make)} {String(m.model)}
                  </div>
                  <div className="text-sm font-semibold text-[#172B3A] mt-0.5 break-words">{String(m.title)}</div>
                </div>
                <div className="shrink-0">
                  <StatusBadge status={String(m.status)} />
                </div>
              </div>
              <p className="text-xs text-[#536675] break-words">{String(m.description)}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-[#E2E7E8]">
                <span className="font-mono-num text-[#75818A]">
                  Scheduled: {formatDate(String(m.scheduled_date))} · {formatNumber(Number(m.mileage_at_service))} km
                </span>
                {hasSensitiveAccess(user) && m.cost_cents !== undefined && (
                  <span className="font-mono-num font-semibold text-[#172B3A]">
                    Cost: {formatKSh(Number(m.cost_cents))}
                  </span>
                )}
              </div>
              {m.status !== 'COMPLETED' && hasPerm(user, 'manage_maintenance') && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {m.status === 'UPCOMING' && (
                    <button
                      type="button"
                      onClick={() => handleMaintStatus(Number(m.id), 'IN_PROGRESS')}
                      className="min-h-[40px] sm:h-8 px-3 bg-[#172B3A] text-white rounded text-xs font-medium"
                    >
                      Start Workshop Work
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleMaintStatus(Number(m.id), 'COMPLETED')}
                    className="min-h-[40px] sm:h-8 px-3 border border-[#E2E7E8] hover:border-emerald-700 text-emerald-800 rounded text-xs font-medium"
                  >
                    Mark Completed
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        )
      ) : subTab === 'INCIDENTS' ? (
        incidents.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No operational incidents or violations logged yet.
          </div>
        ) : (
        <div className="space-y-2.5">
          {incidents.map((inc) => (
            <div key={String(inc.id)} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-1.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono-num text-xs font-bold text-[#172B3A]">
                      {String(inc.registration_number)}
                    </span>
                    <span className="text-xs font-semibold text-[#536675]">
                      {String(inc.incident_type).replace(/_/g, ' ')}
                    </span>
                    {Boolean(inc.client_name) && (
                      <span className="text-xs text-[#75818A] break-words">Client: {String(inc.client_name)}</span>
                    )}
                  </div>
                  <p className="text-sm text-[#202B33] mt-1 break-words">{String(inc.description)}</p>
                </div>
                <div className="shrink-0">
                  <StatusBadge status={String(inc.resolution_status)} />
                </div>
              </div>
              <div className="text-xs text-[#75818A] break-words">
                Evidence: {String(inc.evidence_note)} · {formatDateTime(String(inc.occurred_at))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E7E8]">
                <div className="text-xs text-[#536675]">
                  {Boolean(inc.client_liable) ? 'Client responsibility flagged' : 'Operational record'}
                  {hasSensitiveAccess(user) && Number(inc.charge_amount_cents || 0) > 0
                    ? ` · Charge: ${formatKSh(Number(inc.charge_amount_cents))}`
                    : ''}
                </div>
                {inc.resolution_status !== 'RESOLVED' && hasPerm(user, 'manage_incidents') && (
                  <button
                    type="button"
                    onClick={() => handleIncidentStatus(Number(inc.id), 'RESOLVED')}
                    className="min-h-[40px] sm:h-8 px-3 border border-[#E2E7E8] hover:border-emerald-700 text-emerald-800 rounded text-xs font-medium"
                  >
                    Mark Resolved
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        )
      ) : inspections.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
          No vehicle collection or return inspections logged yet.
        </div>
      ) : (
        <>
          <div className="md:hidden space-y-2.5">
            {inspections.map((insp) => (
              <div key={String(insp.id)} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-[#172B3A] break-words">
                      {String(insp.registration_number)} · {String(insp.inspection_type)}
                    </div>
                    <div className="font-mono-num text-[#75818A]">{formatDateTime(String(insp.inspected_at))}</div>
                  </div>
                  <span className="font-mono-num font-semibold text-[#172B3A] shrink-0">
                    {formatNumber(Number(insp.mileage_reading))} km
                  </span>
                </div>
                <p className="text-[#202B33] break-words">{String(insp.condition_notes)}</p>
                {Boolean(insp.damage_found) && (
                  <div className="text-red-700 font-medium break-words">
                    Damage: {String(insp.damage_description || 'Reported')}
                  </div>
                )}
                <div className="pt-2 border-t border-[#E2E7E8] flex flex-wrap items-center justify-between gap-2 text-[#75818A]">
                  <span className="font-mono-num">Ref: {String(insp.lease_ref || 'Direct')}</span>
                  <span>Inspector: {String(insp.inspector_name || 'Staff')}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[660px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Date &amp; Type</th>
                  <th className="py-2.5 px-3.5">Vehicle &amp; Lease</th>
                  <th className="py-2.5 px-3.5">Mileage</th>
                  <th className="py-2.5 px-3.5">Observations</th>
                  <th className="py-2.5 px-3.5">Inspector</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-xs">
                {inspections.map((insp) => (
                  <tr key={String(insp.id)}>
                    <td className="py-2.5 px-3.5">
                      <div className="font-semibold text-[#172B3A]">{String(insp.inspection_type)}</div>
                      <div className="font-mono-num text-[#75818A]">{formatDateTime(String(insp.inspected_at))}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num font-semibold text-[#172B3A]">{String(insp.registration_number)}</div>
                      <div className="text-[#75818A] font-mono-num">{String(insp.lease_ref || 'Direct')}</div>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono-num">{formatNumber(Number(insp.mileage_reading))} km</td>
                    <td className="py-2.5 px-3.5 max-w-sm">
                      <div className="text-[#202B33]">{String(insp.condition_notes)}</div>
                      {Boolean(insp.damage_found) && (
                        <div className="text-red-700 font-medium mt-0.5">
                          Damage: {String(insp.damage_description || 'Reported')}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-[#536675]">{String(insp.inspector_name || 'Staff')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Schedule Maintenance Modal */}
      <Modal
        open={maintOpen}
        onClose={() => setMaintOpen(false)}
        title="Schedule Maintenance or Repair"
        subtitle="Vehicles marked In Progress are automatically blocked from bookings and leases."
      >
        <form onSubmit={handleCreateMaint} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="mt-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle *
              </label>
              <select
                id="mt-veh"
                value={mVehicleId}
                onChange={(e) => setMVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} — {v.make} {v.model}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="mt-type" className="block text-sm font-medium text-[#202B33] mb-1">
                Record Type
              </label>
              <select
                id="mt-type"
                value={mType}
                onChange={(e) => setMType(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="SCHEDULED_SERVICE">Scheduled Service</option>
                <option value="REPAIR">Workshop Repair</option>
                <option value="INSURANCE_RENEWAL">Insurance Renewal</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="mt-title" className="block text-sm font-medium text-[#202B33] mb-1">
                Title *
              </label>
              <input
                id="mt-title"
                required
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                placeholder="e.g. 60,000 km Oil & Filter Service"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="mt-date" className="block text-sm font-medium text-[#202B33] mb-1">
                Scheduled Date *
              </label>
              <input
                id="mt-date"
                type="date"
                required
                value={mDate}
                onChange={(e) => setMDate(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="mt-st" className="block text-sm font-medium text-[#202B33] mb-1">
                Status
              </label>
              <select
                id="mt-st"
                value={mStatus}
                onChange={(e) => setMStatus(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="UPCOMING">Upcoming</option>
                <option value="IN_PROGRESS">In Progress (Hold Vehicle)</option>
                <option value="COMPLETED">Completed</option>
              </select>
            </div>
            {hasSensitiveAccess(user) && (
              <div className="sm:col-span-2">
                <label htmlFor="mt-cost" className="block text-sm font-medium text-[#202B33] mb-1">
                  Repair / Service Cost (KSh) — Admin &amp; Support Only
                </label>
                <input
                  id="mt-cost"
                  type="number"
                  min="0"
                  value={mCostKsh}
                  onChange={(e) => setMCostKsh(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
            )}
            <div className="sm:col-span-2">
              <label htmlFor="mt-desc" className="block text-sm font-medium text-[#202B33] mb-1">
                Operational Observations
              </label>
              <textarea
                id="mt-desc"
                rows={2}
                value={mDesc}
                onChange={(e) => setMDesc(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>
          {vehicles.length === 0 && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Register a vehicle in the Vehicle Register before scheduling service or repairs.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMaintOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={vehicles.length === 0}
              className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Save Record
            </button>
          </div>
        </form>
      </Modal>

      {/* Log Incident Modal */}
      <Modal
        open={incOpen}
        onClose={() => setIncOpen(false)}
        title="Document Operational Incident"
        subtitle="All incidents require supporting evidence notes and feed factual client records."
      >
        <form onSubmit={handleCreateIncident} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="in-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle *
              </label>
              <select
                id="in-veh"
                value={iVehicleId}
                onChange={(e) => setIVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} — {v.make} {v.model}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="in-cli" className="block text-sm font-medium text-[#202B33] mb-1">
                Client (if applicable)
              </label>
              <select
                id="in-cli"
                value={iClientId}
                onChange={(e) => setIClientId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="">None / Internal</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="in-type" className="block text-sm font-medium text-[#202B33] mb-1">
                Incident Category
              </label>
              <select
                id="in-type"
                value={iType}
                onChange={(e) => setIType(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="VEHICLE_DAMAGE">Vehicle Damage</option>
                <option value="TRAFFIC_VIOLATION">Traffic Violation</option>
                <option value="SPEEDING">Speeding Notice</option>
                <option value="LATE_RETURN">Late Return</option>
                <option value="UNPAID_CHARGE">Unpaid Charge</option>
                <option value="OTHER">Other Operational Incident</option>
              </select>
            </div>
            <div>
              <label htmlFor="in-chg" className="block text-sm font-medium text-[#202B33] mb-1">
                Charge Amount (KSh)
              </label>
              <input
                id="in-chg"
                type="number"
                min="0"
                value={iChargeKsh}
                onChange={(e) => setIChargeKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="in-desc" className="block text-sm font-medium text-[#202B33] mb-1">
                Factual Description *
              </label>
              <textarea
                id="in-desc"
                rows={2}
                required
                value={iDesc}
                onChange={(e) => setIDesc(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="in-ev" className="block text-sm font-medium text-[#202B33] mb-1">
                Supporting Evidence / Reference *
              </label>
              <input
                id="in-ev"
                required
                value={iEvidence}
                onChange={(e) => setIEvidence(e.target.value)}
                placeholder="e.g. NTSA citation ref, return inspection report, photo log..."
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2 flex items-center gap-2">
              <input
                id="in-liable"
                type="checkbox"
                checked={iLiable}
                onChange={(e) => setILiable(e.target.checked)}
                className="w-4 h-4 accent-[#B87948]"
              />
              <label htmlFor="in-liable" className="text-sm text-[#202B33]">
                Client responsible under lease agreement
              </label>
            </div>
          </div>
          {vehicles.length === 0 && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Register a vehicle in the Vehicle Register before logging an incident.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIncOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={vehicles.length === 0}
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Log Incident
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
