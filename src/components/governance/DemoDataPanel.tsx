import { useEffect, useState } from 'react';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { apiRequest, setSessionToken } from '../../api/client';
import { formatDate, formatKSh, humanizeCode } from '../../utils/format';
import { StatusBadge } from '../StatusBadge';
import { Modal } from '../Modal';

interface DemoOverviewResponse {
  counts: Record<string, { demo: number; live: number }>;
  canViewFinancials: boolean;
  records: {
    vehicles: Array<{
      id: number;
      registration_number: string;
      make: string;
      model: string;
      year: number;
      category: string;
      color: string;
      status: string;
      daily_rate_cents: number;
      condition_summary: string;
    }>;
    clients: Array<{
      id: number;
      full_name: string;
      phone: string;
      email: string | null;
      national_id_or_passport: string;
      address: string;
      internal_notes: string | null;
    }>;
    bookings: Array<{
      id: number;
      booking_ref: string;
      registration_number: string;
      client_name: string;
      collection_at: string;
      expected_return_at: string;
      status: string;
      notes: string | null;
    }>;
    maintenance: Array<{
      id: number;
      vehicle_id: number;
      registration_number: string;
      record_type: string;
      title: string;
      scheduled_date: string;
      status: string;
      cost_cents?: number;
    }>;
    incidents: Array<{
      id: number;
      vehicle_id: number;
      registration_number: string;
      client_name: string | null;
      incident_type: string;
      occurred_at: string;
      description: string;
      resolution_status: string;
    }>;
    owners?: Array<{
      id: number;
      owner_name: string;
      contact_phone: string;
      contact_email: string | null;
      id_or_company_ref: string;
      notes: string | null;
    }>;
    expenses?: Array<{
      id: number;
      vehicle_id: number | null;
      registration_number: string | null;
      category: string;
      description: string;
      amount_cents: number;
      expense_date: string;
      reference: string;
    }>;
  };
}

type DemoEntityTab = 'vehicles' | 'clients' | 'bookings' | 'maintenance' | 'incidents' | 'owners' | 'expenses';
type CreateEntityType = 'VEHICLE' | 'CLIENT' | 'MAINTENANCE' | 'INCIDENT' | 'OWNER' | 'EXPENSE';

interface DemoDataPanelProps {
  canManageDemo: boolean;
  canResetDemo: boolean;
  onDataChanged: () => void;
}

export function DemoDataPanel({ canManageDemo, canResetDemo, onDataChanged }: DemoDataPanelProps) {
  const [overview, setOverview] = useState<DemoOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [entityTab, setEntityTab] = useState<DemoEntityTab>('vehicles');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create Demo Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createType, setCreateType] = useState<CreateEntityType>('VEHICLE');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Form fields for create/edit
  const [fReg, setFReg] = useState('');
  const [fMake, setFMake] = useState('');
  const [fModel, setFModel] = useState('');
  const [fColor, setFColor] = useState('Silver');
  const [fRateKsh, setFRateKsh] = useState('7500');
  const [fStatus, setFStatus] = useState('AVAILABLE');
  const [fNotes, setFNotes] = useState('');
  const [fName, setFName] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fAddress, setFAddress] = useState('Westlands, Nairobi');
  const [fVehicleId, setFVehicleId] = useState('');
  const [fDate, setFDate] = useState(new Date().toISOString().slice(0, 10));
  const [fCategory, setFCategory] = useState('OPERATING');
  const [fAmountKsh, setFAmountKsh] = useState('2500');

  // Edit modal
  const [editItem, setEditItem] = useState<{ entityType: string; id: number; label: string } | null>(null);

  // Clear & Reset modals
  const [clearOpen, setClearOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<DemoOverviewResponse>('/demo/overview');
      setOverview(res);
      if (res.records.vehicles.length > 0 && !fVehicleId) {
        setFVehicleId(String(res.records.vehicles[0].id));
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to load demonstration overview.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const openCreateModal = () => {
    setModalError(null);
    setCreateType('VEHICLE');
    setFReg('');
    setFMake('');
    setFModel('');
    setFColor('Silver');
    setFRateKsh('7500');
    setFNotes('');
    setFName('');
    setFPhone('');
    setFAddress('Westlands, Nairobi');
    setFDate(new Date().toISOString().slice(0, 10));
    setFAmountKsh('2500');
    if (overview?.records.vehicles.length) {
      setFVehicleId(String(overview.records.vehicles[0].id));
    }
    setCreateOpen(true);
  };

  const handleCreateDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setBusy(true);
    try {
      let body: Record<string, unknown> = { entityType: createType };
      if (createType === 'VEHICLE') {
        body = {
          entityType: 'VEHICLE',
          registrationNumber: fReg,
          make: fMake,
          model: fModel,
          color: fColor,
          dailyRateKsh: Number(fRateKsh),
          conditionSummary: fNotes || 'Demonstration vehicle created from Governance Console.',
        };
      } else if (createType === 'CLIENT') {
        body = {
          entityType: 'CLIENT',
          fullName: fName,
          phone: fPhone,
          address: fAddress,
          internalNotes: fNotes || 'Demonstration client created from Governance Console.',
        };
      } else if (createType === 'MAINTENANCE') {
        body = {
          entityType: 'MAINTENANCE',
          vehicleId: Number(fVehicleId),
          title: fName,
          scheduledDate: fDate,
          description: fNotes || 'Scheduled demonstration service.',
        };
      } else if (createType === 'INCIDENT') {
        body = {
          entityType: 'INCIDENT',
          vehicleId: Number(fVehicleId),
          incidentType: fCategory,
          description: fNotes,
        };
      } else if (createType === 'OWNER') {
        body = {
          entityType: 'OWNER',
          ownerName: fName,
          contactPhone: fPhone,
          notes: fNotes,
        };
      } else if (createType === 'EXPENSE') {
        body = {
          entityType: 'EXPENSE',
          vehicleId: fVehicleId ? Number(fVehicleId) : null,
          category: fCategory,
          description: fNotes,
          amountKsh: Number(fAmountKsh),
        };
      }

      await apiRequest('/demo/records', { method: 'POST', body: JSON.stringify(body) });
      setCreateOpen(false);
      setFeedback({ type: 'ok', text: `Created demonstration ${humanizeCode(createType)} record and logged audit entry.` });
      await loadOverview();
      onDataChanged();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create demonstration record.');
    } finally {
      setBusy(false);
    }
  };

  const openEditRecord = (type: string, record: Record<string, unknown>, label: string) => {
    setModalError(null);
    setEditItem({ entityType: type, id: Number(record.id), label });
    if (type === 'VEHICLE') {
      setFStatus(String(record.status));
      setFRateKsh(String(Math.round(Number(record.daily_rate_cents || 0) / 100)));
      setFColor(String(record.color || ''));
      setFNotes(String(record.condition_summary || ''));
    } else if (type === 'CLIENT') {
      setFName(String(record.full_name || ''));
      setFPhone(String(record.phone || ''));
      setFAddress(String(record.address || ''));
      setFNotes(String(record.internal_notes || ''));
    } else if (type === 'BOOKING') {
      setFStatus(String(record.status));
      setFNotes(String(record.notes || ''));
    } else if (type === 'MAINTENANCE') {
      setFName(String(record.title || ''));
      setFStatus(String(record.status));
      setFDate(String(record.scheduled_date || ''));
    } else if (type === 'INCIDENT') {
      setFStatus(String(record.resolution_status));
      setFNotes(String(record.description || ''));
    } else if (type === 'OWNER') {
      setFName(String(record.owner_name || ''));
      setFPhone(String(record.contact_phone || ''));
    } else if (type === 'EXPENSE') {
      setFNotes(String(record.description || ''));
      setFAmountKsh(String(Math.round(Number(record.amount_cents || 0) / 100)));
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    setModalError(null);
    setBusy(true);
    try {
      let body: Record<string, unknown> = {};
      if (editItem.entityType === 'VEHICLE') {
        body = { status: fStatus, dailyRateKsh: Number(fRateKsh), color: fColor, conditionSummary: fNotes };
      } else if (editItem.entityType === 'CLIENT') {
        body = { fullName: fName, phone: fPhone, address: fAddress, internalNotes: fNotes };
      } else if (editItem.entityType === 'BOOKING') {
        body = { status: fStatus, notes: fNotes };
      } else if (editItem.entityType === 'MAINTENANCE') {
        body = { title: fName, status: fStatus, scheduledDate: fDate };
      } else if (editItem.entityType === 'INCIDENT') {
        body = { resolutionStatus: fStatus, description: fNotes };
      } else if (editItem.entityType === 'OWNER') {
        body = { ownerName: fName, contactPhone: fPhone };
      } else if (editItem.entityType === 'EXPENSE') {
        body = { description: fNotes, amountKsh: Number(fAmountKsh) };
      }

      await apiRequest(`/demo/records/${editItem.entityType}/${editItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setEditItem(null);
      setFeedback({ type: 'ok', text: `Updated ${editItem.label} and recorded audit trail snapshot.` });
      await loadOverview();
      onDataChanged();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to update demonstration record.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRecord = async (entityType: string, id: number, label: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/demo/records/${entityType}/${id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Cleared demonstration record ${label} and recorded audit entry.` });
      await loadOverview();
      onDataChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to clear demonstration record.' });
    }
  };

  const handleClearAllDemo = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/demo/clear', { method: 'POST' });
      setClearOpen(false);
      setFeedback({
        type: 'ok',
        text: 'All unreferenced demonstration records cleared. Live operational records and staff accounts remain untouched.',
      });
      await loadOverview();
      onDataChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to clear demo records.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResetBaseline = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; sessionToken?: string }>('/system/reset-demo', {
        method: 'POST',
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      setResetOpen(false);
      setFeedback({ type: 'ok', text: 'Baseline demonstration dataset restored and audit-logged.' });
      await loadOverview();
      onDataChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to reset baseline demo dataset.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview) {
    return <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />;
  }

  if (!overview) {
    return (
      <div className="bg-white border border-[#E2E7E8] rounded-md p-5 text-sm text-[#536675]">
        Demonstration data overview unavailable for your permission level.
      </div>
    );
  }

  const availableTabs: Array<{ id: DemoEntityTab; label: string; count: number }> = [
    { id: 'vehicles', label: 'Vehicles', count: overview.records.vehicles.length },
    { id: 'clients', label: 'Clients', count: overview.records.clients.length },
    { id: 'bookings', label: 'Bookings', count: overview.records.bookings.length },
    { id: 'maintenance', label: 'Maintenance', count: overview.records.maintenance.length },
    { id: 'incidents', label: 'Incidents', count: overview.records.incidents.length },
  ];
  if (overview.canViewFinancials) {
    availableTabs.push(
      { id: 'owners', label: 'Owners', count: overview.records.owners?.length ?? 0 },
      { id: 'expenses', label: 'Expenses', count: overview.records.expenses?.length ?? 0 }
    );
  }

  return (
    <div className="space-y-3.5">
      {feedback && (
        <div
          className={`p-3 rounded-md text-xs sm:text-sm border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Action Toolbar */}
      <div className="bg-white border border-[#E2E7E8] rounded-md p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#172B3A]">Demonstration Data Sandbox &amp; Integrity Controls</h3>
          <p className="text-xs text-[#75818A]">
            {canManageDemo
              ? 'Create, review, update, or clear illustrative (is_demo = 1) records without altering live production records.'
              : 'Review demonstration vs live counts and restore baseline demo records where permitted. Creating or clearing individual demo records requires manage_demo_data.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 w-full lg:w-auto shrink-0">
          {canManageDemo && (
            <>
              <button
                type="button"
                onClick={openCreateModal}
                className="min-h-[40px] sm:h-9 px-3.5 bg-[#172B3A] hover:bg-[#223d52] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Create Demo Record</span>
              </button>
              <button
                type="button"
                onClick={() => setClearOpen(true)}
                className="min-h-[40px] sm:h-9 px-3.5 border border-red-200 bg-red-50 hover:bg-red-100 text-red-800 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Clear All Demo Data</span>
              </button>
            </>
          )}
          {canResetDemo && (
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="min-h-[40px] sm:h-9 px-3.5 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#B87948] shrink-0" />
              <span>Restore Baseline Demo</span>
            </button>
          )}
        </div>
      </div>

      {/* Demo vs Live Record Inventory */}
      <div
        className={`grid grid-cols-2 sm:grid-cols-3 ${
          overview.canViewFinancials ? 'lg:grid-cols-4 xl:grid-cols-5' : 'lg:grid-cols-4'
        } gap-2.5`}
      >
        {Object.entries(overview.counts).map(([key, pair]) => (
          <div key={key} className="bg-white border border-[#E2E7E8] rounded-md p-3 min-w-0">
            <div className="text-xs font-medium text-[#536675] capitalize truncate">{key}</div>
            <div className="mt-1 flex items-baseline justify-between gap-2 flex-wrap">
              <span className="text-base sm:text-lg font-display font-bold font-mono-num text-[#172B3A]">
                {pair.demo} demo
              </span>
              <span className="text-xs font-mono-num text-[#75818A]">{pair.live} live</span>
            </div>
          </div>
        ))}
      </div>

      {/* Entity Sub-Tabs */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 border-b border-[#E2E7E8] overflow-x-auto no-scrollbar">
        {availableTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setEntityTab(t.id)}
            className={`min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
              entityTab === t.id ? 'border-[#B87948] text-[#172B3A]' : 'border-transparent text-[#75818A]'
            }`}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {/* Vehicles */}
      {entityTab === 'vehicles' && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {overview.records.vehicles.length === 0 ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration vehicles currently present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.vehicles.map((v) => (
                  <div key={v.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold font-mono-num text-[#172B3A]">{v.registration_number}</div>
                        <div className="text-[#536675] break-words">
                          {v.make} {v.model} · {v.year}
                        </div>
                        <div className="text-[#75818A] break-words">
                          {v.category} · {v.color} · <span className="font-mono-num text-[#172B3A]">{formatKSh(v.daily_rate_cents)}</span>
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={v.status} />
                      </div>
                    </div>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('VEHICLE', v, v.registration_number)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('VEHICLE', v.id, v.registration_number)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Vehicle</th>
                      <th className="py-2.5 px-3.5">Category &amp; Color</th>
                      <th className="py-2.5 px-3.5">Daily Rate</th>
                      <th className="py-2.5 px-3.5">Status</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.vehicles.map((v) => (
                      <tr key={v.id}>
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold font-mono-num text-[#172B3A]">{v.registration_number}</div>
                          <div className="text-[#536675]">
                            {v.make} {v.model} · {v.year}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-[#536675]">
                          {v.category} · {v.color}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#172B3A]">{formatKSh(v.daily_rate_cents)}</td>
                        <td className="py-2.5 px-3.5">
                          <StatusBadge status={v.status} />
                        </td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('VEHICLE', v, v.registration_number)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('VEHICLE', v.id, v.registration_number)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Clients */}
      {entityTab === 'clients' && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {overview.records.clients.length === 0 ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration clients currently present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.clients.map((c) => (
                  <div key={c.id} className="p-3.5 space-y-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#172B3A] text-sm break-words">{c.full_name}</div>
                      <div className="font-mono-num text-[#536675] break-all">
                        {c.phone} · {c.national_id_or_passport}
                      </div>
                      <div className="text-[#75818A] break-words mt-0.5">{c.address}</div>
                    </div>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('CLIENT', c, c.full_name)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('CLIENT', c.id, c.full_name)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Client</th>
                      <th className="py-2.5 px-3.5">Phone &amp; ID</th>
                      <th className="py-2.5 px-3.5">Address</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.clients.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-3.5 font-semibold text-[#172B3A]">{c.full_name}</td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#536675]">
                          {c.phone} · {c.national_id_or_passport}
                        </td>
                        <td className="py-2.5 px-3.5 text-[#536675]">{c.address}</td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('CLIENT', c, c.full_name)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('CLIENT', c.id, c.full_name)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Bookings */}
      {entityTab === 'bookings' && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {overview.records.bookings.length === 0 ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration bookings currently present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.bookings.map((b) => (
                  <div key={b.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono-num font-semibold text-[#172B3A] break-all">{b.booking_ref}</div>
                        <div className="text-[#536675] break-words">
                          <span className="font-mono-num text-[#172B3A]">{b.registration_number}</span> · {b.client_name}
                        </div>
                        <div className="font-mono-num text-[#75818A] mt-0.5">
                          {formatDate(b.collection_at)} → {formatDate(b.expected_return_at)}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={b.status} />
                      </div>
                    </div>
                    {canManageDemo && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {b.status !== 'CONVERTED' && (
                          <button
                            type="button"
                            onClick={() => openEditRecord('BOOKING', b, b.booking_ref)}
                            className="flex-1 min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                          >
                            <Pencil className="w-3 h-3 shrink-0" /> Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('BOOKING', b.id, b.booking_ref)}
                          className="flex-1 min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Reference</th>
                      <th className="py-2.5 px-3.5">Vehicle &amp; Client</th>
                      <th className="py-2.5 px-3.5">Window</th>
                      <th className="py-2.5 px-3.5">Status</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.bookings.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 px-3.5 font-mono-num font-semibold text-[#172B3A]">{b.booking_ref}</td>
                        <td className="py-2.5 px-3.5 text-[#536675]">
                          <span className="font-mono-num text-[#172B3A]">{b.registration_number}</span> · {b.client_name}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#75818A]">
                          {formatDate(b.collection_at)} → {formatDate(b.expected_return_at)}
                        </td>
                        <td className="py-2.5 px-3.5">
                          <StatusBadge status={b.status} />
                        </td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            {b.status !== 'CONVERTED' && (
                              <button
                                type="button"
                                onClick={() => openEditRecord('BOOKING', b, b.booking_ref)}
                                className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" /> Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('BOOKING', b.id, b.booking_ref)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Maintenance */}
      {entityTab === 'maintenance' && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {overview.records.maintenance.length === 0 ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration maintenance records present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.maintenance.map((m) => (
                  <div key={m.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#172B3A] break-words">{m.title}</div>
                        <div className="font-mono-num text-[#75818A] break-words">
                          {m.registration_number} · {humanizeCode(m.record_type)}
                        </div>
                        <div className="font-mono-num text-[#536675] mt-0.5">
                          {formatDate(m.scheduled_date)}
                          {overview.canViewFinancials && m.cost_cents !== undefined ? ` · ${formatKSh(m.cost_cents)}` : ''}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={m.status} />
                      </div>
                    </div>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('MAINTENANCE', m, m.title)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('MAINTENANCE', m.id, m.title)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Vehicle &amp; Task</th>
                      <th className="py-2.5 px-3.5">Scheduled Date</th>
                      {overview.canViewFinancials && <th className="py-2.5 px-3.5">Cost</th>}
                      <th className="py-2.5 px-3.5">Status</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.maintenance.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-[#172B3A]">{m.title}</div>
                          <div className="font-mono-num text-[#75818A]">
                            {m.registration_number} · {humanizeCode(m.record_type)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#536675]">{formatDate(m.scheduled_date)}</td>
                        {overview.canViewFinancials && (
                          <td className="py-2.5 px-3.5 font-mono-num text-[#172B3A]">{formatKSh(m.cost_cents)}</td>
                        )}
                        <td className="py-2.5 px-3.5">
                          <StatusBadge status={m.status} />
                        </td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('MAINTENANCE', m, m.title)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('MAINTENANCE', m.id, m.title)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Incidents */}
      {entityTab === 'incidents' && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {overview.records.incidents.length === 0 ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration incidents present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.incidents.map((inc) => (
                  <div key={inc.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#172B3A] break-words">{humanizeCode(inc.incident_type)}</div>
                        <div className="font-mono-num text-[#75818A] break-words">
                          {inc.registration_number}
                          {inc.client_name ? ` · ${inc.client_name}` : ''}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={inc.resolution_status} />
                      </div>
                    </div>
                    <p className="text-[#536675] break-words">{inc.description}</p>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('INCIDENT', inc, `Incident #${inc.id}`)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('INCIDENT', inc.id, `Incident #${inc.id}`)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Incident</th>
                      <th className="py-2.5 px-3.5">Summary</th>
                      <th className="py-2.5 px-3.5">Resolution</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.incidents.map((inc) => (
                      <tr key={inc.id}>
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-[#172B3A]">{humanizeCode(inc.incident_type)}</div>
                          <div className="font-mono-num text-[#75818A]">
                            {inc.registration_number}
                            {inc.client_name ? ` · ${inc.client_name}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-[#536675] max-w-md">{inc.description}</td>
                        <td className="py-2.5 px-3.5">
                          <StatusBadge status={inc.resolution_status} />
                        </td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('INCIDENT', inc, `Incident #${inc.id}`)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('INCIDENT', inc.id, `Incident #${inc.id}`)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Owners (Financial Perm Only) */}
      {entityTab === 'owners' && overview.canViewFinancials && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {!overview.records.owners?.length ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration vehicle owners present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.owners.map((o) => (
                  <div key={o.id} className="p-3.5 space-y-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#172B3A] text-sm break-words">{o.owner_name}</div>
                      <div className="font-mono-num text-[#536675] break-all">
                        {o.contact_phone} · {o.id_or_company_ref}
                      </div>
                    </div>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('OWNER', o, o.owner_name)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('OWNER', o.id, o.owner_name)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Owner Name</th>
                      <th className="py-2.5 px-3.5">Contact</th>
                      <th className="py-2.5 px-3.5">Ref</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.owners.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3.5 font-semibold text-[#172B3A]">{o.owner_name}</td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#536675]">{o.contact_phone}</td>
                        <td className="py-2.5 px-3.5 font-mono-num text-[#75818A]">{o.id_or_company_ref}</td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('OWNER', o, o.owner_name)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('OWNER', o.id, o.owner_name)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Expenses (Financial Perm Only) */}
      {entityTab === 'expenses' && overview.canViewFinancials && (
        <div className="bg-white border border-[#E2E7E8] rounded-md overflow-hidden">
          {!overview.records.expenses?.length ? (
            <div className="p-5 text-xs text-[#75818A]">No demonstration expenses present.</div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E2E7E8] text-xs">
                {overview.records.expenses.map((ex) => (
                  <div key={ex.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono-num font-semibold text-[#172B3A] break-all">{ex.reference}</div>
                        <div className="text-[#75818A] break-words">
                          {humanizeCode(ex.category)}
                          {ex.registration_number ? ` · ${ex.registration_number}` : ''}
                        </div>
                      </div>
                      <span className="font-mono-num font-semibold text-[#172B3A] shrink-0">
                        {formatKSh(ex.amount_cents)}
                      </span>
                    </div>
                    <p className="text-[#536675] break-words">{ex.description}</p>
                    {canManageDemo && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openEditRecord('EXPENSE', ex, ex.reference)}
                          className="min-h-[40px] px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center justify-center gap-1"
                        >
                          <Pencil className="w-3 h-3 shrink-0" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord('EXPENSE', ex.id, ex.reference)}
                          className="min-h-[40px] px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" /> Clear
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                      <th className="py-2.5 px-3.5">Reference &amp; Category</th>
                      <th className="py-2.5 px-3.5">Description</th>
                      <th className="py-2.5 px-3.5">Amount</th>
                      {canManageDemo && <th className="py-2.5 px-3.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E8]">
                    {overview.records.expenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 px-3.5">
                          <div className="font-mono-num font-semibold text-[#172B3A]">{ex.reference}</div>
                          <div className="text-[#75818A]">
                            {humanizeCode(ex.category)}
                            {ex.registration_number ? ` · ${ex.registration_number}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 text-[#536675]">{ex.description}</td>
                        <td className="py-2.5 px-3.5 font-mono-num font-semibold text-[#172B3A]">
                          {formatKSh(ex.amount_cents)}
                        </td>
                        {canManageDemo && (
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openEditRecord('EXPENSE', ex, ex.reference)}
                              className="h-8 px-2.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord('EXPENSE', ex.id, ex.reference)}
                              className="h-8 px-2.5 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Clear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Create Demo Record Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Demonstration Record"
        subtitle="New records created here are flagged is_demo = 1 and logged in the audit trail."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateDemo} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="demo-type" className="block text-sm font-medium text-[#202B33] mb-1">
              Record Type *
            </label>
            <select
              id="demo-type"
              value={createType}
              onChange={(e) => {
                setCreateType(e.target.value as CreateEntityType);
                setModalError(null);
              }}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
            >
              <option value="VEHICLE">Demo Vehicle</option>
              <option value="CLIENT">Demo Client</option>
              <option value="MAINTENANCE">Demo Maintenance Task</option>
              <option value="INCIDENT">Demo Incident Entry</option>
              {overview.canViewFinancials && (
                <>
                  <option value="OWNER">Demo Vehicle Owner (Confidential)</option>
                  <option value="EXPENSE">Demo Expense Entry (Confidential)</option>
                </>
              )}
            </select>
          </div>

          {createType === 'VEHICLE' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Registration *</label>
                <input
                  required
                  placeholder="e.g. KDV 101D"
                  value={fReg}
                  onChange={(e) => setFReg(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Daily Rate (KSh) *</label>
                <input
                  type="number"
                  required
                  min={500}
                  value={fRateKsh}
                  onChange={(e) => setFRateKsh(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Make *</label>
                <input
                  required
                  placeholder="Toyota"
                  value={fMake}
                  onChange={(e) => setFMake(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Model *</label>
                <input
                  required
                  placeholder="Prado"
                  value={fModel}
                  onChange={(e) => setFModel(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#202B33] mb-1">Condition Note</label>
                <input
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  placeholder="Sandbox evaluation note"
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
            </div>
          )}

          {createType === 'CLIENT' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Client Full Name *</label>
                <input
                  required
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  placeholder="Demo Client — Example Corp"
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Phone *</label>
                  <input
                    required
                    value={fPhone}
                    onChange={(e) => setFPhone(e.target.value)}
                    placeholder="+254 700 000 000"
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Address</label>
                  <input
                    value={fAddress}
                    onChange={(e) => setFAddress(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {(createType === 'MAINTENANCE' || createType === 'INCIDENT' || createType === 'EXPENSE') && (
            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">Target Demo Vehicle</label>
              <select
                value={fVehicleId}
                onChange={(e) => setFVehicleId(e.target.value)}
                required={createType !== 'EXPENSE'}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {createType === 'EXPENSE' && <option value="">General Operating Expense</option>}
                {overview.records.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} — {v.make} {v.model}
                  </option>
                ))}
              </select>
            </div>
          )}

          {createType === 'MAINTENANCE' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Service Title *</label>
                <input
                  required
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  placeholder="Demo Oil & Filter Service"
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Scheduled Date *</label>
                <input
                  type="date"
                  required
                  value={fDate}
                  onChange={(e) => setFDate(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
            </div>
          )}

          {createType === 'INCIDENT' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Incident Type</label>
                <select
                  value={fCategory}
                  onChange={(e) => setFCategory(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="OTHER">Other Operational Notice</option>
                  <option value="VEHICLE_DAMAGE">Vehicle Damage</option>
                  <option value="LATE_RETURN">Late Return</option>
                  <option value="SPEEDING">Speeding</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Description *</label>
                <textarea
                  required
                  rows={2}
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
            </div>
          )}

          {createType === 'OWNER' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Owner Name *</label>
                <input
                  required
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Contact Phone *</label>
                <input
                  required
                  value={fPhone}
                  onChange={(e) => setFPhone(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
            </div>
          )}

          {createType === 'EXPENSE' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Category</label>
                <select
                  value={fCategory}
                  onChange={(e) => setFCategory(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="OPERATING">Operating</option>
                  <option value="MAINTENANCE">Maintenance</option>
                  <option value="REPAIR">Repair</option>
                  <option value="INSURANCE">Insurance</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Amount (KSh) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={fAmountKsh}
                  onChange={(e) => setFAmountKsh(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#202B33] mb-1">Description *</label>
                <input
                  required
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
            </div>
          )}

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
              disabled={busy}
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Create Demo Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Demo Record Modal */}
      <Modal
        open={Boolean(editItem)}
        onClose={() => setEditItem(null)}
        title={editItem ? `Update Demo Record: ${editItem.label}` : 'Update Demo Record'}
        subtitle="Only demonstration records (is_demo = 1) can be edited here. Changes are audit-logged."
        maxWidthClass="max-w-md"
      >
        {editItem && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {modalError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
            )}

            {editItem.entityType === 'VEHICLE' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#202B33] mb-1">Status</label>
                    <select
                      value={fStatus}
                      onChange={(e) => setFStatus(e.target.value)}
                      className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                    >
                      <option value="AVAILABLE">Available</option>
                      <option value="RESERVED">Reserved</option>
                      <option value="MAINTENANCE">Maintenance</option>
                      <option value="REPAIR">Repair</option>
                      <option value="UNAVAILABLE">Unavailable</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#202B33] mb-1">Daily Rate (KSh)</label>
                    <input
                      type="number"
                      min={0}
                      value={fRateKsh}
                      onChange={(e) => setFRateKsh(e.target.value)}
                      className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Condition Summary</label>
                  <textarea
                    rows={2}
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value)}
                    className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </>
            )}

            {editItem.entityType === 'CLIENT' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Full Name</label>
                  <input
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Phone</label>
                  <input
                    required
                    value={fPhone}
                    onChange={(e) => setFPhone(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Address</label>
                  <input
                    value={fAddress}
                    onChange={(e) => setFAddress(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </>
            )}

            {editItem.entityType === 'BOOKING' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Booking Status</label>
                  <select
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                  >
                    <option value="ENQUIRY">Enquiry</option>
                    <option value="CONFIRMED">Confirmed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value)}
                    className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </>
            )}

            {editItem.entityType === 'MAINTENANCE' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Title</label>
                  <input
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#202B33] mb-1">Status</label>
                    <select
                      value={fStatus}
                      onChange={(e) => setFStatus(e.target.value)}
                      className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                    >
                      <option value="UPCOMING">Upcoming</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="COMPLETED">Completed</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#202B33] mb-1">Date</label>
                    <input
                      type="date"
                      value={fDate}
                      onChange={(e) => setFDate(e.target.value)}
                      className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                    />
                  </div>
                </div>
              </>
            )}

            {editItem.entityType === 'INCIDENT' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Resolution Status</label>
                  <select
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                  >
                    <option value="OPEN">Open</option>
                    <option value="UNDER_REVIEW">Under Review</option>
                    <option value="RESOLVED">Resolved</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value)}
                    className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </>
            )}

            {editItem.entityType === 'OWNER' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Owner Name</label>
                  <input
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Contact Phone</label>
                  <input
                    required
                    value={fPhone}
                    onChange={(e) => setFPhone(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
              </>
            )}

            {editItem.entityType === 'EXPENSE' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Amount (KSh)</label>
                  <input
                    type="number"
                    min={1}
                    value={fAmountKsh}
                    onChange={(e) => setFAmountKsh(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#202B33] mb-1">Description</label>
                  <input
                    required
                    value={fNotes}
                    onChange={(e) => setFNotes(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
              </>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditItem(null)}
                className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
              >
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Clear All Demo Data Modal */}
      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Clear All Demonstration Data"
        subtitle="Removes illustrative (is_demo = 1) records while preserving live records and user accounts."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#536675]">
            This action clears seeded and sandbox demonstration records across vehicles, clients, bookings, leases, payments, expenses, maintenance, and incidents, and records the action in the audit log. Live operational records and staff logins are preserved.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              onClick={() => setClearOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleClearAllDemo}
              className="h-11 px-5 bg-red-700 hover:bg-red-800 text-white rounded-md text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Clearing...' : 'Clear Demo Records'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Restore Baseline Demo Modal */}
      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Restore Baseline Demonstration Dataset"
        subtitle="Re-initializes all 8 baseline vehicles, clients, bookings, leases, 25 governance decisions, and the KSh 20k/12k/5k/3k example."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#536675]">
            Restoring the baseline replaces current evaluation data with the clean baseline demonstration dataset and records the reset event in the audit log.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleResetBaseline}
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Restoring...' : 'Confirm Baseline Reset'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
