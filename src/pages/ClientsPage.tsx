import { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, ClientRecord } from '../types';
import { formatDate, formatKSh, hasPerm, hasSensitiveAccess } from '../utils/format';
import { formatPurposeOfHire } from '../utils/journey';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface ClientsPageProps {
  user: AuthUser;
  globalSearch: string;
}

interface ClientDetailPayload {
  client: ClientRecord;
  bookings: Array<Record<string, unknown>>;
  leases: Array<Record<string, unknown> & { financials?: { outstandingBalanceCents: number; verifiedPaidCents: number } }>;
  payments: Array<Record<string, unknown>>;
  incidents: Array<Record<string, unknown>>;
}

export function ClientsPage({ user, globalSearch }: ClientsPageProps) {
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ClientDetailPayload | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [driverLicense, setDriverLicense] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const [assessmentDraft, setAssessmentDraft] = useState('');
  const [assessmentSaved, setAssessmentSaved] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editErr, setEditErr] = useState<string | null>(null);

  const loadClients = async () => {
    setLoading(true);
    try {
      const qs = globalSearch.trim() ? `?search=${encodeURIComponent(globalSearch.trim())}` : '';
      const res = await apiRequest<{ clients: ClientRecord[] }>(`/clients${qs}`);
      setClients(res.clients);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load clients.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClients();
  }, [globalSearch]);

  const openClient = async (id: number) => {
    setSelectedId(id);
    setAssessmentSaved(false);
    try {
      const res = await apiRequest<ClientDetailPayload>(`/clients/${id}`);
      setDetail(res);
      setAssessmentDraft(res.client.assessment_summary || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load client profile.');
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    try {
      await apiRequest('/clients', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          phone,
          email,
          nationalId,
          driverLicenseNo: driverLicense,
          address,
          internalNotes: notes,
        }),
      });
      setCreateOpen(false);
      setFullName('');
      setPhone('');
      setEmail('');
      setNationalId('');
      setDriverLicense('');
      setAddress('');
      setNotes('');
      await loadClients();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to register client.');
    }
  };

  const handleSaveAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    await apiRequest(`/clients/${detail.client.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ assessmentSummary: assessmentDraft }),
    });
    setAssessmentSaved(true);
    await openClient(detail.client.id);
  };

  const openEditClientModal = () => {
    if (!detail) return;
    setEditPhone(detail.client.phone || '');
    setEditEmail(detail.client.email || '');
    setEditAddress(detail.client.address || '');
    setEditNotes(detail.client.internal_notes || '');
    setEditErr(null);
    setEditOpen(true);
  };

  const handleUpdateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setEditErr(null);
    try {
      await apiRequest(`/clients/${detail.client.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          phone: editPhone,
          email: editEmail,
          address: editAddress,
          internalNotes: editNotes,
        }),
      });
      setEditOpen(false);
      await openClient(detail.client.id);
      await loadClients();
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : 'Failed to update client.');
    }
  };

  if (selectedId !== null && detail) {
    const totalOutstanding = detail.leases.reduce(
      (sum, l) => sum + (l.financials?.outstandingBalanceCents || 0),
      0
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setDetail(null);
            }}
            className="inline-flex items-center gap-2 text-sm font-medium text-[#172B3A] hover:text-[#B87948] min-h-[38px] self-start"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Client Directory</span>
          </button>

          {hasPerm(user, 'manage_clients') && (
            <button
              type="button"
              onClick={openEditClientModal}
              className="h-9 px-3.5 border border-[#E2E7E8] bg-white hover:border-[#172B3A] text-[#172B3A] rounded-md text-xs font-semibold self-start sm:self-auto"
            >
              Edit Contact &amp; Notes
            </button>
          )}
        </div>

        {/* Client Summary Card */}
        <div className="bg-white border border-[#E2E7E8] rounded-md p-4 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-display font-bold text-[#172B3A] break-words">{detail.client.full_name}</h2>
                <StatusBadge
                  status={detail.client.is_returning ? 'COMPLETED' : 'RESERVED'}
                  label={detail.client.is_returning ? 'Returning Customer' : 'New Customer'}
                />
              </div>
              <div className="text-xs sm:text-sm text-[#536675] mt-0.5 break-words">
                {detail.client.phone} · {detail.client.email || 'No email'} · {detail.client.address}
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-xs text-[#75818A]">Outstanding Balance</div>
              <div
                className={`text-lg sm:text-xl font-display font-bold font-mono-num ${
                  totalOutstanding > 0 ? 'text-red-700' : 'text-emerald-800'
                }`}
              >
                {formatKSh(totalOutstanding)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-[#E2E7E8] text-xs">
            <div className="min-w-0 break-words">
              <span className="text-[#75818A]">ID / Passport: </span>
              <span className="font-mono-num font-medium text-[#172B3A]">{detail.client.national_id_or_passport}</span>
            </div>
            <div className="min-w-0 break-words">
              <span className="text-[#75818A]">Driver License: </span>
              <span className="font-mono-num font-medium text-[#172B3A]">{detail.client.driver_license_no}</span>
            </div>
            <div>
              <span className="text-[#75818A]">Documented Incidents: </span>
              <span className="font-mono-num font-medium text-[#172B3A]">{detail.incidents.length}</span>
            </div>
          </div>

          {detail.client.internal_notes && (
            <div className="text-xs text-[#536675] bg-[#F7F8F6] border border-[#E2E7E8] rounded px-3 py-2 break-words">
              <span className="font-semibold text-[#172B3A]">Operational Notes: </span>
              {detail.client.internal_notes}
            </div>
          )}
        </div>

        {/* Confidential Evidence-Based Assessment */}
        {hasSensitiveAccess(user) && (
          <form
            onSubmit={handleSaveAssessment}
            className="bg-white border border-[#E2E7E8] rounded-md p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#111214]">
                Evidence-Based Client Assessment (Admin &amp; Audited Support — No Automated Risk Scores)
              </h3>
              {assessmentSaved && <span className="text-xs font-medium text-emerald-800">Saved</span>}
            </div>
            <textarea
              rows={2}
              value={assessmentDraft}
              onChange={(e) => setAssessmentDraft(e.target.value)}
              placeholder="Document factual observations grounded in late returns, unpaid balances, traffic notices, or inspection findings..."
              className="w-full p-2.5 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[40px] sm:h-9 px-3.5 bg-[#172B3A] text-white rounded text-xs font-medium hover:bg-[#223d52]"
              >
                Update Factual Assessment
              </button>
            </div>
          </form>
        )}

        {/* Complete Rental History & Incident Timeline */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E2E7E8] rounded-md p-4 min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-[#172B3A] mb-2">Rental &amp; Payment Timeline</h3>
            {detail.leases.length === 0 ? (
              <p className="text-sm text-[#75818A]">No completed or active leases on record.</p>
            ) : (
              <div className="divide-y divide-[#E2E7E8]">
                {detail.leases.map((l) => (
                  <div key={String(l.id)} className="py-2 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono-num font-semibold text-[#172B3A]">{String(l.lease_ref)}</span>
                        <span className="font-medium text-[#202B33] break-words">
                          {String(l.registration_number)} ({String(l.make)} {String(l.model)})
                        </span>
                      </div>
                      <StatusBadge status={String(l.status)} />
                    </div>
                    <div className="text-[#75818A]">
                      {formatDate(String(l.collection_at))} to {formatDate(String(l.expected_return_at))} (
                      {String(l.duration_days)} days)
                    </div>
                    <div className="text-[#111214] break-words">
                      <span className="text-[#6C707A]">Destination: </span>
                      {l.destination ? String(l.destination) : 'Not recorded'}
                      <span className="text-[#6C707A]"> · Purpose of Hire: </span>
                      {formatPurposeOfHire(
                        l.purpose_of_hire as string | null | undefined,
                        l.purpose_other_detail as string | null | undefined
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono-num text-[#202B33]">
                      <span>Charged: {formatKSh(Number(l.agreed_charge_cents))}</span>
                      <span>Verified Paid: {formatKSh(l.financials?.verifiedPaidCents || 0)}</span>
                      <span
                        className={
                          (l.financials?.outstandingBalanceCents || 0) > 0 ? 'text-red-700 font-semibold' : 'text-emerald-800'
                        }
                      >
                        Balance: {formatKSh(l.financials?.outstandingBalanceCents || 0)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E2E7E8] rounded-md p-4 min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-[#172B3A] mb-2">Documented Conduct &amp; Incidents</h3>
            {detail.incidents.length === 0 ? (
              <p className="text-sm text-[#75818A]">No incidents or violations documented for this client.</p>
            ) : (
              <div className="divide-y divide-[#E2E7E8]">
                {detail.incidents.map((inc) => (
                  <div key={String(inc.id)} className="py-2 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#172B3A] break-words">
                        {String(inc.incident_type).replace(/_/g, ' ')} · {String(inc.registration_number)}
                      </span>
                      <StatusBadge status={String(inc.resolution_status)} />
                    </div>
                    <p className="text-[#202B33] break-words">{String(inc.description)}</p>
                    <p className="text-[#75818A] break-words">Evidence: {String(inc.evidence_note)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <Modal
          open={editOpen}
          onClose={() => setEditOpen(false)}
          title={`Edit ${detail.client.full_name}`}
          subtitle="Update client contact information and operational notes."
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleUpdateClient} className="space-y-4">
            {editErr && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{editErr}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ed-phone" className="block text-sm font-medium text-[#202B33] mb-1">
                  Phone Number *
                </label>
                <input
                  id="ed-phone"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label htmlFor="ed-email" className="block text-sm font-medium text-[#202B33] mb-1">
                  Email Address
                </label>
                <input
                  id="ed-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ed-addr" className="block text-sm font-medium text-[#202B33] mb-1">
                  Physical Address
                </label>
                <input
                  id="ed-addr"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ed-notes" className="block text-sm font-medium text-[#202B33] mb-1">
                  Operational Notes
                </label>
                <textarea
                  id="ed-notes"
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium"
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Client Database</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            New and returning customer profiles, rental timelines, outstanding balances, and documented incidents.
          </p>
        </div>
        {hasPerm(user, 'manage_clients') && (
          <button
            type="button"
            onClick={() => {
              setFormErr(null);
              setCreateOpen(true);
            }}
            className="h-10 px-4 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Register Client</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : clients.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center space-y-2.5">
          <p className="text-sm text-[#536675]">
            {!globalSearch.trim()
              ? 'No clients registered yet.'
              : 'No clients found matching your filter.'}
          </p>
          {!globalSearch.trim() && hasPerm(user, 'manage_clients') && (
            <button
              type="button"
              onClick={() => {
                setFormErr(null);
                setCreateOpen(true);
              }}
              className="h-9 px-3.5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register First Client</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card List (< md) */}
          <div className="md:hidden space-y-2.5">
            {clients.map((c) => (
              <div key={c.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#172B3A] text-sm break-words">{c.full_name}</div>
                    <div className="text-xs text-[#75818A] font-mono-num break-all">{c.phone}</div>
                  </div>
                  <StatusBadge
                    status={c.is_returning ? 'COMPLETED' : 'RESERVED'}
                    label={c.is_returning ? 'Returning' : 'New'}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#E2E7E8]">
                  <div>
                    <span className="text-[#75818A]">Leases: </span>
                    <span className="font-mono-num font-medium">{c.total_leases}</span>
                  </div>
                  <div>
                    <span className="text-[#75818A]">Incidents: </span>
                    <span className="font-mono-num font-medium">{c.incident_count}</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-[#75818A]">Balance: </span>
                    <span
                      className={`font-mono-num font-semibold ${
                        c.outstandingBalanceCents > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {formatKSh(c.outstandingBalanceCents)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openClient(c.id)}
                  className="w-full min-h-[42px] bg-[#F7F8F6] border border-[#E2E7E8] rounded text-xs font-semibold text-[#172B3A]"
                >
                  View Client History
                </button>
              </div>
            ))}
          </div>

          {/* Desktop/Tablet Data Table (>= md) */}
          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Client Name</th>
                  <th className="py-2.5 px-3.5">Contact</th>
                  <th className="py-2.5 px-3.5">Type</th>
                  <th className="py-2.5 px-3.5 text-right">Leases</th>
                  <th className="py-2.5 px-3.5 text-right">Incidents</th>
                  <th className="py-2.5 px-3.5 text-right">Outstanding</th>
                  <th className="py-2.5 px-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-sm">
                {clients.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5">
                      <div className="font-medium text-[#172B3A]">{c.full_name}</div>
                      <div className="text-xs text-[#75818A] font-mono-num">{c.national_id_or_passport}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num text-xs text-[#202B33]">{c.phone}</div>
                      <div className="text-xs text-[#75818A]">{c.address}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge
                        status={c.is_returning ? 'COMPLETED' : 'RESERVED'}
                        label={c.is_returning ? 'Returning' : 'New'}
                      />
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num">{c.total_leases}</td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num">{c.incident_count}</td>
                    <td
                      className={`py-2.5 px-3.5 text-right font-mono-num font-semibold ${
                        c.outstandingBalanceCents > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {formatKSh(c.outstandingBalanceCents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openClient(c.id)}
                        className="h-8 px-3 border border-[#E2E7E8] hover:border-[#172B3A] rounded text-xs font-medium text-[#172B3A]"
                      >
                        Profile
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Register Client Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register New Client"
        subtitle="Record client identification and contact details."
      >
        <form onSubmit={handleCreateClient} className="space-y-4">
          {formErr && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{formErr}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="cl-name" className="block text-sm font-medium text-[#202B33] mb-1">
                Full Name / Company Name *
              </label>
              <input
                id="cl-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="cl-phone" className="block text-sm font-medium text-[#202B33] mb-1">
                Phone Number *
              </label>
              <input
                id="cl-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+254 7XX XXX XXX"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="cl-email" className="block text-sm font-medium text-[#202B33] mb-1">
                Email Address
              </label>
              <input
                id="cl-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="cl-id" className="block text-sm font-medium text-[#202B33] mb-1">
                National ID / Passport *
              </label>
              <input
                id="cl-id"
                required
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="cl-dl" className="block text-sm font-medium text-[#202B33] mb-1">
                Driver License No *
              </label>
              <input
                id="cl-dl"
                required
                value={driverLicense}
                onChange={(e) => setDriverLicense(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cl-addr" className="block text-sm font-medium text-[#202B33] mb-1">
                Physical Address
              </label>
              <input
                id="cl-addr"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cl-notes" className="block text-sm font-medium text-[#202B33] mb-1">
                Internal Notes
              </label>
              <textarea
                id="cl-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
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
              Register Client
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
