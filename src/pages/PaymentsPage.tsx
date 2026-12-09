import { useEffect, useState } from 'react';
import { Check, Flag, Plus, SlidersHorizontal } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser, LeaseRecord, PaymentRecord } from '../types';
import { formatDate, formatKSh, hasPerm } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';

interface PaymentsPageProps {
  user: AuthUser;
  globalSearch: string;
}

export function PaymentsPage({ user, globalSearch }: PaymentsPageProps) {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [leases, setLeases] = useState<LeaseRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Record Payment Modal
  const [recordOpen, setRecordOpen] = useState(false);
  const [leaseId, setLeaseId] = useState('');
  const [amountKsh, setAmountKsh] = useState('');
  const [method, setMethod] = useState<'MPESA_PAYBILL' | 'BANK_TRANSFER'>('MPESA_PAYBILL');
  const [extRef, setExtRef] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payNotes, setPayNotes] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);

  // Adjustment Modal (Admin only)
  const [adjPayment, setAdjPayment] = useState<PaymentRecord | null>(null);
  const [adjType, setAdjType] = useState<'CORRECTION' | 'REVERSAL' | 'DAMAGE_CHARGE'>('CORRECTION');
  const [adjDeltaKsh, setAdjDeltaKsh] = useState('0');
  const [adjReason, setAdjReason] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [pRes, lRes] = await Promise.all([
        apiRequest<{ payments: PaymentRecord[] }>('/payments'),
        apiRequest<{ leases: LeaseRecord[] }>('/leases'),
      ]);
      setPayments(pRes.payments);
      setLeases(lRes.leases);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payments.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const searchLower = globalSearch.trim().toLowerCase();
  const filtered = payments.filter((p) => {
    if (statusFilter !== 'ALL' && p.verification_status !== statusFilter) return false;
    if (!searchLower) return true;
    return (
      p.payment_ref.toLowerCase().includes(searchLower) ||
      p.external_reference.toLowerCase().includes(searchLower) ||
      p.client_name.toLowerCase().includes(searchLower) ||
      p.registration_number.toLowerCase().includes(searchLower)
    );
  });

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    try {
      await apiRequest('/payments', {
        method: 'POST',
        body: JSON.stringify({
          leaseId: Number(leaseId),
          amountPaidKsh: Number(amountKsh),
          paymentMethod: method,
          externalReference: extRef,
          paymentDate: payDate,
          notes: payNotes,
        }),
      });
      setRecordOpen(false);
      setExtRef('');
      setPayNotes('');
      await loadData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to record payment.');
    }
  };

  const handleVerify = async (id: number, decision: 'VERIFIED' | 'FLAGGED') => {
    setError(null);
    try {
      await apiRequest(`/payments/${id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjPayment) return;
    setModalError(null);
    try {
      await apiRequest(`/payments/${adjPayment.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          adjustmentType: adjType,
          amountDeltaKsh: Number(adjDeltaKsh),
          reason: adjReason,
        }),
      });
      setAdjPayment(null);
      setAdjReason('');
      await loadData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-lg font-display font-bold text-[#172B3A]">Rental Payments &amp; Verification</h2>
          <p className="text-xs sm:text-sm text-[#75818A]">
            M-Pesa PayBill &amp; Bank Transfer recordings require Administrator verification before confirming balances. Duplicate references are rejected.
          </p>
        </div>

        {hasPerm(user, 'record_payments') && (
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              const firstLease = leases[0];
              setLeaseId(firstLease ? String(firstLease.id) : '');
              setAmountKsh(
                firstLease ? String(Math.max(1000, Math.round(firstLease.financials.outstandingBalanceCents / 100))) : '5000'
              );
              setRecordOpen(true);
            }}
            className="min-h-[42px] sm:h-10 px-4 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap w-full sm:w-auto"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Record Payment</span>
          </button>
        )}
      </div>

      {/* Verification Status Filters */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {[
          { id: 'ALL', label: 'All Payments' },
          { id: 'RECORDED_UNVERIFIED', label: 'Awaiting Verification' },
          { id: 'VERIFIED', label: 'Verified' },
          { id: 'FLAGGED', label: 'Flagged' },
          { id: 'REVERSED', label: 'Reversed' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setStatusFilter(t.id)}
            className={`min-h-[38px] sm:h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border ${
              statusFilter === t.id
                ? 'bg-[#172B3A] text-white border-[#172B3A]'
                : 'bg-white text-[#536675] border-[#E2E7E8] hover:text-[#172B3A]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs sm:text-sm text-red-800">{error}</div>
      )}

      {loading ? (
        <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center text-sm text-[#536675]">
          {statusFilter === 'ALL' && !searchLower && payments.length === 0
            ? 'No rental payments recorded yet.'
            : 'No payment records match the current filter.'}
        </div>
      ) : (
        <>
          {/* Mobile Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((p) => (
              <div key={p.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-num text-xs font-semibold text-[#172B3A] break-all">
                      {p.payment_ref} · {p.external_reference}
                    </div>
                    <div className="text-sm font-semibold text-[#172B3A] break-words">{p.client_name}</div>
                    <div className="text-xs text-[#75818A] break-words">
                      {p.lease_ref} · {p.registration_number}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={p.verification_status} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#E2E7E8]">
                  <div className="min-w-0">
                    <span className="text-[#75818A]">Paid ({p.payment_method === 'MPESA_PAYBILL' ? 'M-Pesa' : 'Bank'})</span>
                    <div className="font-mono-num font-bold text-[#172B3A] break-words">{formatKSh(p.amount_paid_cents)}</div>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[#75818A]">Lease Balance</span>
                    <div
                      className={`font-mono-num font-semibold break-words ${
                        p.leaseFinancials.outstandingBalanceCents > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {formatKSh(p.leaseFinancials.outstandingBalanceCents)}
                    </div>
                  </div>
                </div>

                {hasPerm(user, 'verify_payments') && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {p.verification_status === 'RECORDED_UNVERIFIED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleVerify(p.id, 'VERIFIED')}
                          className="flex-1 min-w-[130px] min-h-[42px] px-3 bg-emerald-700 text-white rounded text-xs font-semibold"
                        >
                          Verify Payment
                        </button>
                        <button
                          type="button"
                          onClick={() => handleVerify(p.id, 'FLAGGED')}
                          className="min-h-[42px] px-3.5 border border-red-300 text-red-700 rounded text-xs font-semibold"
                        >
                          Flag
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setModalError(null);
                        setAdjPayment(p);
                      }}
                      className="min-h-[42px] px-3.5 border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A]"
                    >
                      Adjust
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop/Tablet Table (>= md) */}
          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            <table className="w-full min-w-[760px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] text-xs font-semibold text-[#536675]">
                  <th className="py-2.5 px-3.5">Payment / External Ref</th>
                  <th className="py-2.5 px-3.5">Client &amp; Lease</th>
                  <th className="py-2.5 px-3.5">Channel &amp; Date</th>
                  <th className="py-2.5 px-3.5 text-right">Amount Paid</th>
                  <th className="py-2.5 px-3.5 text-right">Lease Balance</th>
                  <th className="py-2.5 px-3.5">Verification</th>
                  {hasPerm(user, 'verify_payments') && <th className="py-2.5 px-3.5 text-right">Admin Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E8] text-sm">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F7F8F6]/60">
                    <td className="py-2.5 px-3.5">
                      <div className="font-mono-num text-xs font-semibold text-[#172B3A]">{p.payment_ref}</div>
                      <div className="font-mono-num text-xs text-[#536675]">{p.external_reference}</div>
                    </td>
                    <td className="py-2.5 px-3.5">
                      <div className="text-xs font-medium text-[#202B33]">{p.client_name}</div>
                      <div className="text-xs text-[#75818A] font-mono-num">
                        {p.lease_ref} · {p.registration_number}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 text-xs">
                      <div className="text-[#202B33]">
                        {p.payment_method === 'MPESA_PAYBILL' ? 'M-Pesa PayBill' : 'Bank Transfer'}
                      </div>
                      <div className="font-mono-num text-[#75818A]">{formatDate(p.payment_date)}</div>
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono-num text-xs font-semibold text-[#172B3A]">
                      {formatKSh(p.amount_paid_cents)}
                    </td>
                    <td
                      className={`py-2.5 px-3.5 text-right font-mono-num text-xs font-semibold ${
                        p.leaseFinancials.outstandingBalanceCents > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {formatKSh(p.leaseFinancials.outstandingBalanceCents)}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <StatusBadge status={p.verification_status} />
                      {p.verified_by_name && (
                        <div className="text-[11px] text-[#75818A] mt-0.5">By {p.verified_by_name}</div>
                      )}
                    </td>
                    {hasPerm(user, 'verify_payments') && (
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                        {p.verification_status === 'RECORDED_UNVERIFIED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleVerify(p.id, 'VERIFIED')}
                              title="Verify payment"
                              className="h-8 px-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Verify</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleVerify(p.id, 'FLAGGED')}
                              title="Flag discrepancy"
                              className="h-8 px-2.5 border border-red-200 text-red-700 hover:bg-red-50 rounded text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setAdjPayment(p);
                          }}
                          title="Record controlled adjustment or reversal"
                          className="h-8 px-2.5 border border-[#E2E7E8] hover:border-[#172B3A] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Adjust</span>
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

      {/* Record Payment Modal */}
      <Modal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        title="Record Client Payment"
        subtitle="Saved as Recorded (Unverified) until reconciled against M-Pesa PayBill or Bank Statement by an Administrator."
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="pay-lease" className="block text-sm font-medium text-[#202B33] mb-1">
              Associated Lease *
            </label>
            <select
              id="pay-lease"
              value={leaseId}
              onChange={(e) => setLeaseId(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
            >
              {leases.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lease_ref} — {l.client_name} ({l.registration_number}) · Bal:{' '}
                  {formatKSh(l.financials.outstandingBalanceCents)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pay-amt" className="block text-sm font-medium text-[#202B33] mb-1">
                Amount Paid (KSh) *
              </label>
              <input
                id="pay-amt"
                type="number"
                min="1"
                required
                value={amountKsh}
                onChange={(e) => setAmountKsh(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="pay-method" className="block text-sm font-medium text-[#202B33] mb-1">
                Payment Channel *
              </label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'MPESA_PAYBILL' | 'BANK_TRANSFER')}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="MPESA_PAYBILL">M-Pesa PayBill</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </select>
            </div>
            <div>
              <label htmlFor="pay-ref" className="block text-sm font-medium text-[#202B33] mb-1">
                M-Pesa / Bank Transaction Reference *
              </label>
              <input
                id="pay-ref"
                required
                value={extRef}
                onChange={(e) => setExtRef(e.target.value)}
                placeholder="e.g. UJK921XYZ"
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num uppercase"
              />
            </div>
            <div>
              <label htmlFor="pay-date" className="block text-sm font-medium text-[#202B33] mb-1">
                Payment Date *
              </label>
              <input
                id="pay-date"
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="pay-notes" className="block text-sm font-medium text-[#202B33] mb-1">
                Notes
              </label>
              <input
                id="pay-notes"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Partial payment or settlement remarks..."
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>
          </div>

          {leases.length === 0 && (
            <div className="p-3 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Activate a lease under Bookings &amp; Leases before recording a client payment.
            </div>
          )}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRecordOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={leases.length === 0}
              className="h-11 px-5 bg-[#B87948] hover:bg-[#9f6538] text-white rounded-md text-sm font-medium disabled:opacity-50"
            >
              Submit Recording
            </button>
          </div>
        </form>
      </Modal>

      {/* Controlled Financial Adjustment Modal (Admin Only) */}
      <Modal
        open={Boolean(adjPayment)}
        onClose={() => setAdjPayment(null)}
        title={`Financial Adjustment — ${adjPayment?.payment_ref || ''}`}
        subtitle="Preserves original payment record and appends an audited ledger adjustment."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">{modalError}</div>
          )}
          <div>
            <label htmlFor="adj-type" className="block text-sm font-medium text-[#202B33] mb-1">
              Adjustment Type
            </label>
            <select
              id="adj-type"
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as 'CORRECTION' | 'REVERSAL' | 'DAMAGE_CHARGE')}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
            >
              <option value="CORRECTION">Amount Correction</option>
              <option value="REVERSAL">Full Payment Reversal</option>
              <option value="DAMAGE_CHARGE">Damage / Penalty Offset</option>
            </select>
          </div>
          <div>
            <label htmlFor="adj-delta" className="block text-sm font-medium text-[#202B33] mb-1">
              Adjustment Delta (KSh, negative reduces verified total)
            </label>
            <input
              id="adj-delta"
              type="number"
              required
              value={adjDeltaKsh}
              onChange={(e) => setAdjDeltaKsh(e.target.value)}
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="adj-reason" className="block text-sm font-medium text-[#202B33] mb-1">
              Audit Reason *
            </label>
            <textarea
              id="adj-reason"
              rows={2}
              required
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjPayment(null)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-11 px-5 bg-[#172B3A] text-white rounded-md text-sm font-medium"
            >
              Post Audited Adjustment
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
