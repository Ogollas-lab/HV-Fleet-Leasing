import { useEffect, useState } from 'react';
import { Download, Eye, Lock, Plus, Printer, Upload } from 'lucide-react';
import { apiRequest, downloadProtectedDocument } from '../api/client';
import type { AuthUser, ClientRecord, VehicleRecord } from '../types';
import { formatDate, hasSensitiveAccess } from '../utils/format';
import { formatPurposeOfHire } from '../utils/journey';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface ContractsPageProps {
  user: AuthUser;
}

interface ContractItem {
  id: number;
  contract_ref: string;
  contract_scope: 'CLIENT_LEASE' | 'OWNER_AGREEMENT';
  title: string;
  terms_text: string;
  document_filename: string | null;
  document_size: number | null;
  registration_number: string | null;
  client_name: string | null;
  owner_name: string | null;
  lease_ref?: string | null;
  lease_destination?: string | null;
  lease_purpose_of_hire?: string | null;
  lease_purpose_other_detail?: string | null;
  lease_journey_description?: string | null;
  created_at: string;
}

export function ContractsPage({ user }: ContractsPageProps) {
  const [scope, setScope] = useState<'ALL' | 'CLIENT_LEASE' | 'OWNER_AGREEMENT'>('CLIENT_LEASE');
  const [contracts, setContracts] = useState<ContractItem[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [cScope, setCScope] = useState<'CLIENT_LEASE' | 'OWNER_AGREEMENT'>('CLIENT_LEASE');
  const [cTitle, setCTitle] = useState('');
  const [cVehicleId, setCVehicleId] = useState('');
  const [cClientId, setCClientId] = useState('');
  const [cTerms, setCTerms] = useState('');
  const [cFile, setCFile] = useState<{ name: string; mime: string; base64: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [viewingContract, setViewingContract] = useState<ContractItem | null>(null);

  const loadContracts = async () => {
    setLoading(true);
    try {
      const qs = hasSensitiveAccess(user) && scope !== 'ALL' ? `?scope=${scope}` : '';
      const [ctRes, vRes, cRes] = await Promise.all([
        apiRequest<{ contracts: ContractItem[] }>(`/contracts${qs}`),
        apiRequest<{ vehicles: VehicleRecord[] }>('/vehicles'),
        apiRequest<{ clients: ClientRecord[] }>('/clients'),
      ]);
      setContracts(ctRes.contracts);
      setVehicles(vRes.vehicles);
      setClients(cRes.clients);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load contracts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadContracts();
  }, [scope, user.role, user.supportSession?.id]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setCFile(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCFile({ name: file.name, mime: file.type || 'application/octet-stream', base64: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/contracts', {
        method: 'POST',
        body: JSON.stringify({
          contractScope: cScope,
          title: cTitle,
          vehicleId: cVehicleId ? Number(cVehicleId) : null,
          clientId: cScope === 'CLIENT_LEASE' && cClientId ? Number(cClientId) : null,
          termsText: cTerms,
          fileName: cFile?.name,
          fileMime: cFile?.mime,
          fileBase64: cFile?.base64,
        }),
      });
      setCreateOpen(false);
      setCTitle('');
      setCTerms('');
      setCFile(null);
      await loadContracts();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save contract.');
    }
  };

  const handleDownload = async (c: ContractItem) => {
    setError(null);
    try {
      await downloadProtectedDocument(c.id, c.document_filename || `${c.contract_ref}.txt`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Contracts &amp; Document Vault</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            Client-facing rental agreements are accessible to operational staff. Business-to-Vehicle-Owner agreements are strictly restricted to Authorised Administrators.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setModalError(null);
            setCScope('CLIENT_LEASE');
            setCVehicleId(vehicles[0] ? String(vehicles[0].id) : '');
            setCClientId(clients[0] ? String(clients[0].id) : '');
            setCreateOpen(true);
          }}
          className="min-h-[42px] sm:h-10 px-4 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap w-full sm:w-auto"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Upload / Register Contract</span>
        </button>
      </div>

      {/* Role-aware scope filter */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          type="button"
          onClick={() => setScope('CLIENT_LEASE')}
          className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 ${
            scope === 'CLIENT_LEASE'
              ? 'bg-[#172B3A] text-white border-[#172B3A]'
              : 'bg-white text-[#536675] border-[#E2E7E8]'
          }`}
        >
          Business-to-Client Agreements
        </button>

        {hasSensitiveAccess(user) ? (
          <>
            <button
              type="button"
              onClick={() => setScope('OWNER_AGREEMENT')}
              className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                scope === 'OWNER_AGREEMENT'
                  ? 'bg-[#172B3A] text-white border-[#172B3A]'
                  : 'bg-white text-[#536675] border-[#E2E7E8]'
              }`}
            >
              <Lock className="w-3.5 h-3.5 text-[#B87948] shrink-0" />
              <span>Confidential Owner Agreements</span>
            </button>
            <button
              type="button"
              onClick={() => setScope('ALL')}
              className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 ${
                scope === 'ALL'
                  ? 'bg-[#172B3A] text-white border-[#172B3A]'
                  : 'bg-white text-[#536675] border-[#E2E7E8]'
              }`}
            >
              All Contracts
            </button>
          </>
        ) : (
          <div className="text-xs text-[#75818A] inline-flex items-center gap-1.5 px-2 whitespace-nowrap shrink-0">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>Owner agreements hidden (Admin only)</span>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs sm:text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : contracts.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center space-y-2.5">
          <p className="text-sm text-[#536675]">No contracts registered in this scope yet.</p>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setCScope(scope === 'OWNER_AGREEMENT' && hasSensitiveAccess(user) ? 'OWNER_AGREEMENT' : 'CLIENT_LEASE');
              setCVehicleId(vehicles[0] ? String(vehicles[0].id) : '');
              setCClientId(clients[0] ? String(clients[0].id) : '');
              setCreateOpen(true);
            }}
            className="h-9 px-3.5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Upload / Register Contract</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {contracts.map((c) => (
            <div key={c.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 flex flex-col justify-between gap-2.5">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num text-xs font-semibold text-[#172B3A] break-all">{c.contract_ref}</div>
                    <h3 className="text-sm font-semibold text-[#172B3A] mt-0.5 break-words">{c.title}</h3>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge
                      status={c.contract_scope === 'OWNER_AGREEMENT' ? 'FLAGGED' : 'AVAILABLE'}
                      label={c.contract_scope === 'OWNER_AGREEMENT' ? 'Confidential Owner' : 'Client Lease'}
                    />
                  </div>
                </div>
                <p className="text-xs text-[#536675] leading-relaxed break-words">{c.terms_text}</p>
                <div className="text-xs text-[#75818A] font-mono-num break-words">
                  {c.registration_number ? `Vehicle: ${c.registration_number} · ` : ''}
                  {c.client_name ? `Client: ${c.client_name} · ` : ''}
                  {c.owner_name ? `Owner: ${c.owner_name} · ` : ''}
                  Added {formatDate(c.created_at)}
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#E2E7E8] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setViewingContract(c)}
                  className="min-h-[40px] sm:h-8 px-3 border border-[#E2E7E8] hover:border-[#172B3A] rounded text-xs font-semibold text-[#172B3A] inline-flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span>View Terms</span>
                </button>
                {c.document_filename ? (
                  <button
                    type="button"
                    onClick={() => handleDownload(c)}
                    className="min-h-[40px] sm:h-8 px-3 border border-[#E2E7E8] hover:border-[#172B3A] rounded text-xs font-semibold text-[#172B3A] inline-flex items-center gap-1.5 max-w-full min-w-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[160px]">{c.document_filename}</span>
                  </button>
                ) : (
                  <span className="text-xs text-[#75818A]">Digital terms record</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register Contract &amp; Upload Document"
        subtitle="Accepted formats: PDF, PNG, JPG, TXT (max 5 MB). Files are stored privately outside the web root."
      >
        <form onSubmit={handleCreateContract} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ct-scope" className="block text-sm font-medium text-[#202B33] mb-1">
                Agreement Scope
              </label>
              <select
                id="ct-scope"
                value={cScope}
                onChange={(e) => setCScope(e.target.value as 'CLIENT_LEASE' | 'OWNER_AGREEMENT')}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="CLIENT_LEASE">Business-to-Client Lease Agreement</option>
                {hasSensitiveAccess(user) && (
                  <option value="OWNER_AGREEMENT">Confidential Owner Agreement (Admin Only)</option>
                )}
              </select>
            </div>
            <div>
              <label htmlFor="ct-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle
              </label>
              <select
                id="ct-veh"
                value={cVehicleId}
                onChange={(e) => setCVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="">None</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} — {v.make} {v.model}
                  </option>
                ))}
              </select>
            </div>
            {cScope === 'CLIENT_LEASE' && (
              <div className="sm:col-span-2">
                <label htmlFor="ct-cli" className="block text-sm font-medium text-[#202B33] mb-1">
                  Client
                </label>
                <select
                  id="ct-cli"
                  value={cClientId}
                  onChange={(e) => setCClientId(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="">Select client</option>
                  {clients.map((cl) => (
                    <option key={cl.id} value={cl.id}>
                      {cl.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="sm:col-span-2">
              <label htmlFor="ct-title" className="block text-sm font-medium text-[#202B33] mb-1">
                Contract Title *
              </label>
              <input
                id="ct-title"
                required
                value={cTitle}
                onChange={(e) => setCTitle(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ct-terms" className="block text-sm font-medium text-[#202B33] mb-1">
                Terms Summary (Pending Legal Sign-off if Template) *
              </label>
              <textarea
                id="ct-terms"
                rows={3}
                required
                value={cTerms}
                onChange={(e) => setCTerms(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ct-file" className="block text-sm font-medium text-[#202B33] mb-1">
                Attach Signed Document (PDF / PNG / JPG / TXT)
              </label>
              <div className="flex items-center gap-3">
                <label
                  htmlFor="ct-file"
                  className="min-h-[44px] w-full sm:w-auto px-4 border border-[#E2E7E8] bg-[#F7F8F6] hover:bg-white rounded-md text-xs font-semibold text-[#172B3A] inline-flex items-center justify-center gap-2 cursor-pointer max-w-full min-w-0"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span className="truncate">{cFile ? cFile.name : 'Choose File'}</span>
                </label>
                <input
                  id="ct-file"
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.txt"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </div>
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
            <button type="submit" className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium">
              Save Contract
            </button>
          </div>
        </form>
      </Modal>

      {/* View / Print Terms Modal */}
      <Modal
        open={viewingContract !== null}
        onClose={() => setViewingContract(null)}
        title={viewingContract?.title || 'Contract Details'}
        subtitle={viewingContract ? `${viewingContract.contract_ref} · Added ${formatDate(viewingContract.created_at)}` : ''}
      >
        {viewingContract && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#F7F8F6] border border-[#E2E7E8] rounded p-3.5">
              <div>
                <span className="text-[#75818A]">Scope: </span>
                <span className="font-semibold text-[#172B3A]">
                  {viewingContract.contract_scope === 'OWNER_AGREEMENT'
                    ? 'Confidential Owner Agreement'
                    : 'Business-to-Client Lease'}
                </span>
              </div>
              {viewingContract.registration_number && (
                <div>
                  <span className="text-[#75818A]">Vehicle: </span>
                  <span className="font-mono-num font-semibold text-[#172B3A]">
                    {viewingContract.registration_number}
                  </span>
                </div>
              )}
              {viewingContract.client_name && (
                <div>
                  <span className="text-[#75818A]">Client: </span>
                  <span className="font-semibold text-[#172B3A]">{viewingContract.client_name}</span>
                </div>
              )}
              {viewingContract.owner_name && (
                <div>
                  <span className="text-[#75818A]">Vehicle Owner: </span>
                  <span className="font-semibold text-[#172B3A]">{viewingContract.owner_name}</span>
                </div>
              )}
              {viewingContract.lease_ref && (
                <div>
                  <span className="text-[#75818A]">Linked Lease: </span>
                  <span className="font-mono-num font-semibold text-[#172B3A]">{viewingContract.lease_ref}</span>
                </div>
              )}
              {(viewingContract.lease_destination || viewingContract.lease_purpose_of_hire) && (
                <>
                  <div className="sm:col-span-2">
                    <span className="text-[#75818A]">Destination: </span>
                    <span className="font-medium text-[#111214] break-words">
                      {viewingContract.lease_destination || 'Not recorded'}
                    </span>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-[#75818A]">Purpose of Hire: </span>
                    <span className="font-medium text-[#111214] break-words">
                      {formatPurposeOfHire(
                        viewingContract.lease_purpose_of_hire,
                        viewingContract.lease_purpose_other_detail
                      )}
                    </span>
                  </div>
                  {viewingContract.lease_journey_description && (
                    <div className="sm:col-span-2">
                      <span className="text-[#75818A]">Journey Details: </span>
                      <span className="text-[#202B33] break-words">{viewingContract.lease_journey_description}</span>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="border border-[#E2E7E8] rounded p-3.5 sm:p-4 bg-white">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 mb-2.5 border-b border-[#E2E7E8]">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src="/assets/aistudio/company_log_725027e0.jpeg"
                    alt="Dragonkite Kenya Ltd"
                    className="h-7 w-auto object-contain rounded shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#111214]">Dragonkite Kenya Ltd</div>
                    <div className="text-[10px] text-[#6C707A] break-words">Car Hire &amp; Chauffeur Services · Your Journey. Our Priority.</div>
                  </div>
                </div>
                <span className="text-[11px] font-mono-num text-[#6C707A] shrink-0 break-all">{viewingContract.contract_ref}</span>
              </div>
              <div className="text-xs font-semibold text-[#536675] mb-2">Contract Clauses &amp; Terms</div>
              <p className="text-sm text-[#202B33] whitespace-pre-wrap break-words leading-relaxed">{viewingContract.terms_text}</p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setViewingContract(null)}
                className="h-11 sm:h-10 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="h-11 sm:h-10 px-4 bg-[#172B3A] text-white rounded-md text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>Print Agreement</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
