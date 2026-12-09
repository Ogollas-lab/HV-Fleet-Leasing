import { useEffect, useState } from 'react';
import { Plus, RotateCcw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { VehicleProfitability } from '../types';
import { formatDate, formatKSh } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface FinanceOverviewPayload {
  owners: Array<{ id: number; owner_name: string; contact_phone: string; id_or_company_ref: string }>;
  arrangements: Array<{
    id: number;
    vehicle_id: number;
    registration_number: string;
    make: string;
    model: string;
    ownership_type: string;
    owner_name: string | null;
    financing_institution: string | null;
    outstanding_loan_cents: number;
    monthly_financing_cents: number;
    owner_payout_rule_note: string;
  }>;
  ownerPayments: Array<{
    id: number;
    vehicle_id: number;
    registration_number: string;
    owner_name: string;
    lease_ref: string | null;
    amount_due_cents: number;
    amount_paid_cents: number;
    status: string;
    due_date: string;
    payment_reference: string | null;
  }>;
  expenses: Array<{
    id: number;
    vehicle_id: number | null;
    registration_number: string | null;
    category: string;
    description: string;
    amount_cents: number;
    expense_date: string;
    reference: string;
    is_reversed: number;
    reversal_reason: string | null;
  }>;
  profitability: Array<
    VehicleProfitability & {
      vehicleId: number;
      registrationNumber: string;
      vehicleName: string;
      status: string;
    }
  >;
}

export function FinancePage() {
  const [tab, setTab] = useState<'PROFITABILITY' | 'OWNERSHIP' | 'OWNER_PAYMENTS' | 'EXPENSES'>('PROFITABILITY');
  const [data, setData] = useState<FinanceOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add Expense Modal
  const [expOpen, setExpOpen] = useState(false);
  const [expVehicleId, setExpVehicleId] = useState('');
  const [expCategory, setExpCategory] = useState('MAINTENANCE');
  const [expDesc, setExpDesc] = useState('');
  const [expAmtKsh, setExpAmtKsh] = useState('');
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));

  // Reverse Expense Modal
  const [reverseExpId, setReverseExpId] = useState<number | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Add Owner Payment Modal
  const [opOpen, setOpOpen] = useState(false);
  const [opVehicleId, setOpVehicleId] = useState('');
  const [opOwnerId, setOpOwnerId] = useState('');
  const [opDueKsh, setOpDueKsh] = useState('');
  const [opPaidKsh, setOpPaidKsh] = useState('0');
  const [opDueDate, setOpDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [opRef, setOpRef] = useState('');

  // Add Owner Modal
  const [ownerModalOpen, setOwnerModalOpen] = useState(false);
  const [ownName, setOwnName] = useState('');
  const [ownPhone, setOwnPhone] = useState('');
  const [ownEmail, setOwnEmail] = useState('');
  const [ownIdRef, setOwnIdRef] = useState('');

  // Configure Ownership Modal
  const [arrModalOpen, setArrModalOpen] = useState(false);
  const [arrVehicleId, setArrVehicleId] = useState('');
  const [arrType, setArrType] = useState<'BUSINESS_OWNED' | 'EXTERNAL_OWNER' | 'FINANCED'>('BUSINESS_OWNED');
  const [arrOwnerId, setArrOwnerId] = useState('');
  const [arrBank, setArrBank] = useState('');
  const [arrLoanKsh, setArrLoanKsh] = useState('0');
  const [arrMonthlyKsh, setArrMonthlyKsh] = useState('0');
  const [arrRuleNote, setArrRuleNote] = useState('');

  const [modalError, setModalError] = useState<string | null>(null);

  const loadFinance = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<FinanceOverviewPayload>('/finance/overview');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load confidential finance data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFinance();
  }, []);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: expVehicleId ? Number(expVehicleId) : null,
          category: expCategory,
          description: expDesc,
          amountKsh: Number(expAmtKsh),
          expenseDate: expDate,
        }),
      });
      setExpOpen(false);
      setExpDesc('');
      setExpAmtKsh('');
      await loadFinance();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to record expense.');
    }
  };

  const handleReverseExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseExpId) return;
    setModalError(null);
    try {
      await apiRequest(`/finance/expenses/${reverseExpId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      setReverseExpId(null);
      setReverseReason('');
      await loadFinance();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Reversal failed.');
    }
  };

  const handleAddOwnerPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/finance/owner-payments', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: Number(opVehicleId),
          ownerId: Number(opOwnerId),
          amountDueKsh: Number(opDueKsh),
          amountPaidKsh: Number(opPaidKsh),
          dueDate: opDueDate,
          paymentReference: opRef,
        }),
      });
      setOpOpen(false);
      setOpDueKsh('');
      setOpPaidKsh('0');
      setOpRef('');
      await loadFinance();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create owner payment.');
    }
  };

  const handleSettleOwnerPayment = async (id: number, amountDueCents: number) => {
    await apiRequest(`/finance/owner-payments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        amountPaidKsh: Math.round(amountDueCents / 100),
        paymentReference: `OWN-SETTLE-${Date.now().toString().slice(-4)}`,
      }),
    });
    await loadFinance();
  };

  const handleAddOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/finance/owners', {
        method: 'POST',
        body: JSON.stringify({
          ownerName: ownName,
          contactPhone: ownPhone,
          contactEmail: ownEmail,
          idOrCompanyRef: ownIdRef,
        }),
      });
      setOwnerModalOpen(false);
      setOwnName('');
      setOwnPhone('');
      setOwnEmail('');
      setOwnIdRef('');
      await loadFinance();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to register owner.');
    }
  };

  const handleSaveOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/finance/ownership', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: Number(arrVehicleId),
          ownershipType: arrType,
          ownerId: arrType === 'EXTERNAL_OWNER' && arrOwnerId ? Number(arrOwnerId) : null,
          financingInstitution: arrType === 'FINANCED' ? arrBank : null,
          outstandingLoanKsh: arrType === 'FINANCED' ? Number(arrLoanKsh) : 0,
          monthlyFinancingKsh: arrType === 'FINANCED' ? Number(arrMonthlyKsh) : 0,
          ownerPayoutRuleNote: arrRuleNote,
        }),
      });
      setArrModalOpen(false);
      setArrRuleNote('');
      await loadFinance();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save ownership arrangement.');
    }
  };

  if (loading) {
    return <div className="h-48 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />;
  }

  if (error || !data) {
    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-md text-xs sm:text-sm text-red-800">
        {error || 'Access restricted.'}
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white border border-[#E2E7E8] rounded-md p-3.5 sm:p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#B87948] shrink-0" />
            <h2 className="text-lg font-display font-bold text-[#172B3A] break-words">
              Ownership, Financing &amp; Vehicle Profitability (Admin Only)
            </h2>
          </div>
          <p className="text-xs text-[#75818A] mt-0.5">
            Net Contribution = Verified Rental Revenue − Vehicle-Owner Obligations − Attributable Expenses.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setOwnerModalOpen(true);
            }}
            className="min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Vehicle Owner</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setArrVehicleId(data.profitability[0] ? String(data.profitability[0].vehicleId) : '');
              setArrOwnerId(data.owners[0] ? String(data.owners[0].id) : '');
              setArrModalOpen(true);
            }}
            className="min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Ownership Setup</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setOpVehicleId(data.profitability[0] ? String(data.profitability[0].vehicleId) : '');
              setOpOwnerId(data.owners[0] ? String(data.owners[0].id) : '');
              setOpOpen(true);
            }}
            className="min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] text-[#172B3A] rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Owner Obligation</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setExpVehicleId(data.profitability[0] ? String(data.profitability[0].vehicleId) : '');
              setExpOpen(true);
            }}
            className="min-h-[40px] sm:h-9 px-3 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Record Expense</span>
          </button>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {[
          { id: 'PROFITABILITY', label: 'Vehicle Profitability' },
          { id: 'OWNERSHIP', label: 'Ownership & Financing' },
          { id: 'OWNER_PAYMENTS', label: 'Owner Payouts' },
          { id: 'EXPENSES', label: 'Expense Ledger' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border ${
              tab === t.id
                ? 'bg-[#172B3A] text-white border-[#172B3A]'
                : 'bg-white text-[#536675] border-[#E2E7E8] hover:text-[#172B3A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'PROFITABILITY' && (
        data.profitability.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No vehicle profitability records yet. Register vehicles in the Vehicle Register and record verified payments or expenses to compute per-vehicle net contribution.
          </div>
        ) : (
        <>
          <div className="md:hidden space-y-2.5">
            {data.profitability.map((vp) => (
              <div key={vp.vehicleId} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono-num text-xs font-bold text-[#172B3A]">{vp.registrationNumber}</span>
                    <div className="text-sm font-medium text-[#202B33] break-words">{vp.vehicleName}</div>
                  </div>
                  <span
                    className={`font-mono-num text-sm font-bold shrink-0 ${
                      vp.netContributionCents >= 0 ? 'text-emerald-800' : 'text-red-700'
                    }`}
                  >
                    {formatKSh(vp.netContributionCents)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs pt-2 border-t border-[#E2E7E8] font-mono-num">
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
                    <div className="break-words">{formatKSh(vp.totalExpensesCents)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[720px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Vehicle</th>
                  <th className="py-2.5 px-3.5 text-right">Verified Revenue</th>
                  <th className="py-2.5 px-3.5 text-right">Owner Obligations</th>
                  <th className="py-2.5 px-3.5 text-right">Maint. &amp; Repair</th>
                  <th className="py-2.5 px-3.5 text-right">Ins. / Fin. / Ops</th>
                  <th className="py-2.5 px-3.5 text-right">Net Contribution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-xs">
                {data.profitability.map((vp) => (
                  <tr key={vp.vehicleId} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num font-semibold text-[#172B3A]">{vp.registrationNumber}</div>
                      <div className="text-[#75818A]">{vp.vehicleName}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num font-medium text-[#172B3A]">
                      {formatKSh(vp.verifiedRevenueCents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num text-[#536675]">
                      {formatKSh(vp.ownerObligationsCents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num text-[#536675]">
                      {formatKSh(vp.maintenanceRepairCents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num text-[#536675]">
                      {formatKSh(vp.insuranceCents + vp.financingCents + vp.operatingCents)}
                    </td>
                    <td
                      className={`py-2.5 px-3.5 text-right font-mono-num font-bold ${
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
        )
      )}

      {tab === 'OWNERSHIP' && (
        data.arrangements.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No vehicle ownership or asset financing arrangements configured yet.
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.arrangements.map((a) => (
            <div key={a.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-num text-xs font-bold text-[#172B3A]">{a.registration_number}</div>
                  <div className="text-sm font-semibold text-[#172B3A] break-words">
                    {a.make} {a.model}
                  </div>
                </div>
                <div className="shrink-0">
                  <StatusBadge
                    status={a.ownership_type === 'BUSINESS_OWNED' ? 'AVAILABLE' : 'RESERVED'}
                    label={a.ownership_type.replace(/_/g, ' ')}
                  />
                </div>
              </div>
              {a.owner_name && (
                <div className="text-xs text-[#202B33] break-words">
                  External Owner: <span className="font-semibold">{a.owner_name}</span>
                </div>
              )}
              {a.financing_institution && (
                <div className="text-xs text-[#202B33] font-mono-num break-words">
                  {a.financing_institution} · Outstanding Loan: {formatKSh(a.outstanding_loan_cents)} (
                  {formatKSh(a.monthly_financing_cents)}/mo)
                </div>
              )}
              <p className="text-xs text-[#536675] pt-2 border-t border-[#E2E7E8] break-words">{a.owner_payout_rule_note}</p>
            </div>
          ))}
        </div>
        )
      )}

      {tab === 'OWNER_PAYMENTS' && (
        data.ownerPayments.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No external vehicle-owner payout obligations recorded yet.
          </div>
        ) : (
        <>
          <div className="md:hidden space-y-2.5">
            {data.ownerPayments.map((op) => (
              <div key={op.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-[#172B3A]">{op.registration_number}</div>
                    <div className="text-[#536675] break-words">{op.owner_name}</div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={op.status} />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[#E2E7E8] font-mono-num">
                  <div className="min-w-0">
                    <div className="text-[#75818A] font-sans">Due Date</div>
                    <div>{formatDate(op.due_date)}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[#75818A] font-sans">Due</div>
                    <div className="font-semibold text-[#172B3A] break-words">{formatKSh(op.amount_due_cents)}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[#75818A] font-sans">Paid</div>
                    <div className="break-words">{formatKSh(op.amount_paid_cents)}</div>
                  </div>
                </div>
                {op.status !== 'PAID' ? (
                  <button
                    type="button"
                    onClick={() => handleSettleOwnerPayment(op.id, op.amount_due_cents)}
                    className="w-full min-h-[42px] bg-[#172B3A] text-white rounded font-medium"
                  >
                    Mark Paid
                  </button>
                ) : (
                  <div className="text-[11px] font-mono-num text-[#75818A] break-all">Ref: {op.payment_reference}</div>
                )}
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[640px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Vehicle &amp; Owner</th>
                  <th className="py-2.5 px-3.5">Due Date</th>
                  <th className="py-2.5 px-3.5 text-right">Amount Due</th>
                  <th className="py-2.5 px-3.5 text-right">Paid</th>
                  <th className="py-2.5 px-3.5">Status</th>
                  <th className="py-2.5 px-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-xs">
                {data.ownerPayments.map((op) => (
                  <tr key={op.id}>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num font-semibold text-[#172B3A]">{op.registration_number}</div>
                      <div className="text-[#536675]">{op.owner_name}</div>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono-num">{formatDate(op.due_date)}</td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num font-semibold">
                      {formatKSh(op.amount_due_cents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num">{formatKSh(op.amount_paid_cents)}</td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge status={op.status} />
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      {op.status !== 'PAID' ? (
                        <button
                          type="button"
                          onClick={() => handleSettleOwnerPayment(op.id, op.amount_due_cents)}
                          className="h-8 px-3 bg-[#172B3A] text-white rounded text-xs font-medium"
                        >
                          Mark Paid
                        </button>
                      ) : (
                        <span className="font-mono-num text-[#75818A]">{op.payment_reference}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
        )
      )}

      {tab === 'EXPENSES' && (
        data.expenses.length === 0 ? (
          <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
            No operating, maintenance, insurance, or financing expenses recorded yet.
          </div>
        ) : (
        <>
          <div className="md:hidden space-y-2.5">
            {data.expenses.map((ex) => (
              <div
                key={ex.id}
                className={`bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-1.5 text-xs ${
                  ex.is_reversed ? 'opacity-65 bg-[#F7F8F6]' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num font-bold text-[#172B3A] break-words">
                      {ex.registration_number || 'General Fleet'} · {ex.category}
                    </div>
                    <div className="font-mono-num text-[#75818A] break-all">
                      {ex.reference} · {formatDate(ex.expense_date)}
                    </div>
                  </div>
                  <span className="font-mono-num font-bold text-sm text-[#172B3A] shrink-0">
                    {formatKSh(ex.amount_cents)}
                  </span>
                </div>
                <p className="text-[#202B33] break-words">{ex.description}</p>
                {ex.is_reversed === 1 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E7E8]">
                    <span className="text-red-700 font-medium break-words min-w-0">Reversed: {ex.reversal_reason}</span>
                    <StatusBadge status="REVERSED" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setReverseExpId(ex.id);
                    }}
                    className="w-full min-h-[42px] border border-[#E2E7E8] text-[#536675] hover:text-red-700 rounded inline-flex items-center justify-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>Reverse Expense</span>
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Ref &amp; Date</th>
                  <th className="py-2.5 px-3.5">Vehicle &amp; Category</th>
                  <th className="py-2.5 px-3.5">Description</th>
                  <th className="py-2.5 px-3.5 text-right">Amount</th>
                  <th className="py-2.5 px-3.5 text-right">Audit Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-xs">
                {data.expenses.map((ex) => (
                  <tr key={ex.id} className={ex.is_reversed ? 'opacity-60 bg-[#F7F8F6]' : ''}>
                    <td className="py-2.5 px-3.5 font-mono-num">
                      <div className="font-semibold text-[#172B3A]">{ex.reference}</div>
                      <div className="text-[#75818A]">{formatDate(ex.expense_date)}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num font-semibold text-[#172B3A]">
                        {ex.registration_number || 'General Fleet'}
                      </div>
                      <div className="text-[#75818A]">{ex.category}</div>
                    </td>
                    <td className="py-2.5 px-3.5 max-w-sm">
                      <div className="text-[#202B33]">{ex.description}</div>
                      {ex.is_reversed === 1 && (
                        <div className="text-red-700 font-medium mt-0.5">Reversed: {ex.reversal_reason}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num font-semibold text-[#172B3A]">
                      {formatKSh(ex.amount_cents)}
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      {ex.is_reversed === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setReverseExpId(ex.id);
                          }}
                          className="h-8 px-2.5 border border-[#E2E7E8] hover:border-red-300 text-[#536675] hover:text-red-700 rounded inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reverse</span>
                        </button>
                      ) : (
                        <StatusBadge status="REVERSED" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
        )
      )}

      {/* Record Expense Modal */}
      <Modal
        open={expOpen}
        onClose={() => setExpOpen(false)}
        title="Record Vehicle or Operating Expense"
        subtitle="Expenses deduct from individual vehicle contribution."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleAddExpense} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ex-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle
              </label>
              <select
                id="ex-veh"
                value={expVehicleId}
                onChange={(e) => setExpVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="">General Business Expense</option>
                {data.profitability.map((v) => (
                  <option key={v.vehicleId} value={v.vehicleId}>
                    {v.registrationNumber} — {v.vehicleName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ex-cat" className="block text-sm font-medium text-[#202B33] mb-1">
                Category
              </label>
              <select
                id="ex-cat"
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="MAINTENANCE">Maintenance</option>
                <option value="REPAIR">Repair</option>
                <option value="INSURANCE">Insurance</option>
                <option value="FINANCING">Financing</option>
                <option value="OPERATING">Operating</option>
              </select>
            </div>
            <div>
              <label htmlFor="ex-amt" className="block text-sm font-medium text-[#202B33] mb-1">
                Amount (KSh) *
              </label>
              <input
                id="ex-amt"
                type="number"
                required
                min="1"
                value={expAmtKsh}
                onChange={(e) => setExpAmtKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="ex-date" className="block text-sm font-medium text-[#202B33] mb-1">
                Expense Date *
              </label>
              <input
                id="ex-date"
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ex-desc" className="block text-sm font-medium text-[#202B33] mb-1">
                Description *
              </label>
              <input
                id="ex-desc"
                required
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExpOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium"
            >
              Save Expense
            </button>
          </div>
        </form>
      </Modal>

      {/* Reverse Expense Modal */}
      <Modal
        open={reverseExpId !== null}
        onClose={() => setReverseExpId(null)}
        title="Reverse Expense Entry"
        subtitle="Completed financial records are never silently deleted; provide an audit reason for reversal."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleReverseExpense} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="rev-rsn" className="block text-sm font-medium text-[#202B33] mb-1">
              Reversal Reason *
            </label>
            <textarea
              id="rev-rsn"
              rows={2}
              required
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              onClick={() => setReverseExpId(null)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button type="submit" className="h-11 px-5 bg-red-700 text-white rounded-md text-sm font-medium">
              Confirm Reversal
            </button>
          </div>
        </form>
      </Modal>

      {/* Owner Payment Modal */}
      <Modal
        open={opOpen}
        onClose={() => setOpOpen(false)}
        title="Record Vehicle-Owner Obligation"
        subtitle="Track agreed payouts owed to external vehicle owners."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleAddOwnerPayment} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="op-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle *
              </label>
              <select
                id="op-veh"
                value={opVehicleId}
                onChange={(e) => setOpVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {data.profitability.map((v) => (
                  <option key={v.vehicleId} value={v.vehicleId}>
                    {v.registrationNumber} — {v.vehicleName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="op-own" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle Owner *
              </label>
              <select
                id="op-own"
                value={opOwnerId}
                onChange={(e) => setOpOwnerId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {data.owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.owner_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="op-due" className="block text-sm font-medium text-[#202B33] mb-1">
                Amount Due (KSh) *
              </label>
              <input
                id="op-due"
                type="number"
                required
                min="1"
                value={opDueKsh}
                onChange={(e) => setOpDueKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="op-paid" className="block text-sm font-medium text-[#202B33] mb-1">
                Amount Paid Now (KSh)
              </label>
              <input
                id="op-paid"
                type="number"
                min="0"
                value={opPaidKsh}
                onChange={(e) => setOpPaidKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="op-date" className="block text-sm font-medium text-[#202B33] mb-1">
                Due Date *
              </label>
              <input
                id="op-date"
                type="date"
                required
                value={opDueDate}
                onChange={(e) => setOpDueDate(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="op-ref" className="block text-sm font-medium text-[#202B33] mb-1">
                Reference
              </label>
              <input
                id="op-ref"
                value={opRef}
                onChange={(e) => setOpRef(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
          </div>
          {(data.profitability.length === 0 || data.owners.length === 0) && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Register at least one vehicle and one vehicle owner before recording an owner obligation.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={data.profitability.length === 0 || data.owners.length === 0}
              className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Save Obligation
            </button>
          </div>
        </form>
      </Modal>

      {/* Register Vehicle Owner Modal */}
      <Modal
        open={ownerModalOpen}
        onClose={() => setOwnerModalOpen(false)}
        title="Register Vehicle Owner"
        subtitle="Add an external vehicle owner partner (Admin Only)."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAddOwner} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="ow-name" className="block text-sm font-medium text-[#202B33] mb-1">
              Owner / Partner Name *
            </label>
            <input
              id="ow-name"
              required
              value={ownName}
              onChange={(e) => setOwnName(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="ow-phone" className="block text-sm font-medium text-[#202B33] mb-1">
              Contact Phone *
            </label>
            <input
              id="ow-phone"
              required
              value={ownPhone}
              onChange={(e) => setOwnPhone(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="ow-email" className="block text-sm font-medium text-[#202B33] mb-1">
              Email Address
            </label>
            <input
              id="ow-email"
              type="email"
              value={ownEmail}
              onChange={(e) => setOwnEmail(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div>
            <label htmlFor="ow-idref" className="block text-sm font-medium text-[#202B33] mb-1">
              National ID / Company Reg *
            </label>
            <input
              id="ow-idref"
              required
              value={ownIdRef}
              onChange={(e) => setOwnIdRef(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOwnerModalOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button type="submit" className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium">
              Save Owner
            </button>
          </div>
        </form>
      </Modal>

      {/* Configure Ownership / Financing Modal */}
      <Modal
        open={arrModalOpen}
        onClose={() => setArrModalOpen(false)}
        title="Configure Vehicle Ownership & Financing"
        subtitle="Define business-owned, external-owner, or financed vehicle arrangement."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveOwnership} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ar-veh" className="block text-sm font-medium text-[#202B33] mb-1">
                Vehicle *
              </label>
              <select
                id="ar-veh"
                value={arrVehicleId}
                onChange={(e) => setArrVehicleId(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                {data.profitability.map((v) => (
                  <option key={v.vehicleId} value={v.vehicleId}>
                    {v.registrationNumber} — {v.vehicleName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ar-type" className="block text-sm font-medium text-[#202B33] mb-1">
                Ownership Type *
              </label>
              <select
                id="ar-type"
                value={arrType}
                onChange={(e) => setArrType(e.target.value as typeof arrType)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="BUSINESS_OWNED">Business Owned</option>
                <option value="EXTERNAL_OWNER">External Owner Partner</option>
                <option value="FINANCED">Asset Financed (Bank Loan)</option>
              </select>
            </div>

            {arrType === 'EXTERNAL_OWNER' && (
              <div className="sm:col-span-2">
                <label htmlFor="ar-owner" className="block text-sm font-medium text-[#202B33] mb-1">
                  External Vehicle Owner *
                </label>
                <select
                  id="ar-owner"
                  value={arrOwnerId}
                  onChange={(e) => setArrOwnerId(e.target.value)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  {data.owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.owner_name} ({o.id_or_company_ref})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {arrType === 'FINANCED' && (
              <>
                <div className="sm:col-span-2">
                  <label htmlFor="ar-bank" className="block text-sm font-medium text-[#202B33] mb-1">
                    Financing Institution
                  </label>
                  <input
                    id="ar-bank"
                    value={arrBank}
                    onChange={(e) => setArrBank(e.target.value)}
                    placeholder="e.g. NCBA Asset Finance"
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="ar-loan" className="block text-sm font-medium text-[#202B33] mb-1">
                    Outstanding Loan (KSh)
                  </label>
                  <input
                    id="ar-loan"
                    type="number"
                    min="0"
                    value={arrLoanKsh}
                    onChange={(e) => setArrLoanKsh(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label htmlFor="ar-mo" className="block text-sm font-medium text-[#202B33] mb-1">
                    Monthly Repayment (KSh)
                  </label>
                  <input
                    id="ar-mo"
                    type="number"
                    min="0"
                    value={arrMonthlyKsh}
                    onChange={(e) => setArrMonthlyKsh(e.target.value)}
                    className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
                  />
                </div>
              </>
            )}

            <div className="sm:col-span-2">
              <label htmlFor="ar-note" className="block text-sm font-medium text-[#202B33] mb-1">
                Payout / Arrangement Rule Note *
              </label>
              <textarea
                id="ar-note"
                rows={2}
                required
                value={arrRuleNote}
                onChange={(e) => setArrRuleNote(e.target.value)}
                placeholder="Document agreed owner payout or financing terms..."
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>
          {(data.profitability.length === 0 || (arrType === 'EXTERNAL_OWNER' && data.owners.length === 0)) && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {data.profitability.length === 0
                ? 'Register at least one vehicle before configuring ownership.'
                : 'Register an external vehicle owner first before assigning an External Owner arrangement.'}
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setArrModalOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                data.profitability.length === 0 ||
                (arrType === 'EXTERNAL_OWNER' && data.owners.length === 0)
              }
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Save Arrangement
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
