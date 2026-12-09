import { useEffect, useState } from 'react';
import { Download, Eye, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api/client';
import type {
  AuthUser,
  DecisionCategory,
  DecisionStatus,
  UnresolvedDecision,
} from '../types';
import { formatDateTime, hasPerm, humanizeCode, isReadOnlySupport } from '../utils/format';
import { StatusBadge } from '../components/StatusBadge';
import { Modal } from '../components/Modal';
import {
  UsersRbacPanel,
  type ManagedUser,
  type RbacMetadata,
} from '../components/governance/UsersRbacPanel';
import { DemoDataPanel } from '../components/governance/DemoDataPanel';

interface GovernancePageProps {
  user: AuthUser;
  onDemoReset: () => void;
}

interface AuditLogEntry {
  id: number;
  user_id: number | null;
  username_snapshot: string;
  user_role_snapshot: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_json: string | null;
  after_json: string | null;
  context_note: string | null;
  ip_address: string | null;
  created_at: string;
}

interface DecisionSummary {
  total: number;
  pending: number;
  inReview: number;
  approved: number;
  deferred: number;
}

function csvSafeCell(value: string | number | null | undefined): string {
  const s = String(value ?? '');
  const escaped = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${escaped.replace(/"/g, '""')}"`;
}

function prettyJson(raw: string | null): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function GovernancePage({ user, onDemoReset }: GovernancePageProps) {
  const canManageUsers = hasPerm(user, 'manage_users');
  const canViewAudit = hasPerm(user, 'view_audit_logs');
  const canManageDecisions = hasPerm(user, 'manage_decisions');
  const canManageDemo = hasPerm(user, 'manage_demo_data');
  const canResetDemo = hasPerm(user, 'reset_demo_data');

  const initialTab = canManageUsers
    ? 'USERS'
    : canViewAudit
    ? 'AUDIT'
    : 'DECISIONS';

  const [tab, setTab] = useState<'USERS' | 'AUDIT' | 'DECISIONS' | 'DEMO'>(initialTab);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [rbacData, setRbacData] = useState<RbacMetadata | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [auditEntityTypes, setAuditEntityTypes] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<UnresolvedDecision[]>([]);
  const [decisionSummary, setDecisionSummary] = useState<DecisionSummary>({
    total: 0,
    pending: 0,
    inReview: 0,
    approved: 0,
    deferred: 0,
  });
  const [loading, setLoading] = useState(true);

  // Audit filters & inspector
  const [auditSearch, setAuditSearch] = useState('');
  const [auditEntityFilter, setAuditEntityFilter] = useState('ALL');
  const [auditRoleFilter, setAuditRoleFilter] = useState('ALL');
  const [inspectedLog, setInspectedLog] = useState<AuditLogEntry | null>(null);

  // Decision filters & edit/create modals
  const [decisionStatusFilter, setDecisionStatusFilter] = useState<'ALL' | DecisionStatus>('ALL');
  const [decisionCategoryFilter, setDecisionCategoryFilter] = useState<'ALL' | DecisionCategory>('ALL');
  const [decisionSearch, setDecisionSearch] = useState('');
  const [decisionFeedback, setDecisionFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [editDecision, setEditDecision] = useState<UnresolvedDecision | null>(null);
  const [createDecisionOpen, setCreateDecisionOpen] = useState(false);
  const [dTopic, setDTopic] = useState('');
  const [dCategory, setDCategory] = useState<DecisionCategory>('OPERATIONS');
  const [dImpact, setDImpact] = useState('');
  const [dPlaceholder, setDPlaceholder] = useState('');
  const [dResolution, setDResolution] = useState('');
  const [dOwner, setDOwner] = useState('Administrators');
  const [dStatus, setDStatus] = useState<DecisionStatus>('PENDING_CONFIRMATION');
  const [decisionModalError, setDecisionModalError] = useState<string | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);

  const loadAuditLogs = async (
    searchVal = auditSearch,
    entityVal = auditEntityFilter,
    roleVal = auditRoleFilter
  ) => {
    if (!canViewAudit) return;
    const params = new URLSearchParams();
    if (searchVal.trim()) params.set('search', searchVal.trim());
    if (entityVal !== 'ALL') params.set('entityType', entityVal);
    if (roleVal !== 'ALL') params.set('role', roleVal);
    const qs = params.toString();
    const res = await apiRequest<{ logs: AuditLogEntry[]; entityTypes: string[] }>(
      `/audit-logs${qs ? `?${qs}` : ''}`
    );
    setLogs(res.logs);
    setAuditEntityTypes(res.entityTypes || []);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const promises: Array<Promise<unknown>> = [
        apiRequest<{ decisions: UnresolvedDecision[]; summary: DecisionSummary }>('/system/decisions').then((r) => {
          setDecisions(r.decisions);
          setDecisionSummary(r.summary);
        }),
        apiRequest<RbacMetadata>('/governance/rbac')
          .then((r) => setRbacData(r))
          .catch(() => setRbacData(null)),
      ];
      if (canViewAudit) {
        promises.push(loadAuditLogs());
      }
      if (canManageUsers && (user.role !== 'PLATFORM_DEVELOPER' || Boolean(user.supportSession))) {
        promises.push(
          apiRequest<{ users: ManagedUser[] }>('/users')
            .then((r) => setUsers(r.users))
            .catch(() => setUsers([]))
        );
      }
      await Promise.all(promises);
    } finally {
      setLoading(false);
    }
  };

  const demoToolsEnabled = Boolean(rbacData?.demoToolsEnabled);

  useEffect(() => {
    loadAll();
  }, [user.id, user.role, user.supportSession?.id, user.supportSession?.mode, canManageUsers, canViewAudit]);

  useEffect(() => {
    if (tab === 'DEMO' && !demoToolsEnabled) {
      setTab(canManageUsers ? 'USERS' : canViewAudit ? 'AUDIT' : 'DECISIONS');
    }
  }, [tab, demoToolsEnabled, canManageUsers, canViewAudit]);

  const handleExportAuditCsv = () => {
    const header = ['ID', 'Timestamp UTC', 'Username', 'Role', 'Action', 'Entity Type', 'Entity ID', 'IP Address', 'Context'];
    const lines = [
      header.map(csvSafeCell).join(','),
      ...logs.map((l) =>
        [
          l.id,
          l.created_at,
          l.username_snapshot,
          l.user_role_snapshot,
          l.action,
          l.entity_type,
          l.entity_id ?? '',
          l.ip_address ?? '',
          l.context_note ?? '',
        ]
          .map(csvSafeCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dragonkite-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const openEditDecisionModal = (d: UnresolvedDecision) => {
    setDecisionModalError(null);
    setEditDecision(d);
    setDTopic(d.topic);
    setDCategory(d.category);
    setDImpact(d.impact);
    setDPlaceholder(d.currentPlaceholder);
    setDResolution(d.proposedResolution || '');
    setDOwner(d.owner);
    setDStatus(d.status);
  };

  const openCreateDecisionModal = () => {
    setDecisionModalError(null);
    setDTopic('');
    setDCategory('OPERATIONS');
    setDImpact('');
    setDPlaceholder('');
    setDResolution('');
    setDOwner('Administrators');
    setDStatus('PENDING_CONFIRMATION');
    setCreateDecisionOpen(true);
  };

  const handleSaveDecisionUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDecision) return;
    setDecisionModalError(null);
    setDecisionBusy(true);
    try {
      await apiRequest(`/system/decisions/${editDecision.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          topic: dTopic,
          category: dCategory,
          impact: dImpact,
          currentPlaceholder: dPlaceholder,
          proposedResolution: dResolution,
          owner: dOwner,
          status: dStatus,
        }),
      });
      setEditDecision(null);
      setDecisionFeedback({
        type: 'ok',
        text: `Updated business rule #${editDecision.id} (${humanizeCode(dStatus)}) and logged in audit trail.`,
      });
      await loadAll();
    } catch (err) {
      setDecisionModalError(err instanceof Error ? err.message : 'Failed to update decision.');
    } finally {
      setDecisionBusy(false);
    }
  };

  const handleCreateDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    setDecisionModalError(null);
    setDecisionBusy(true);
    try {
      await apiRequest('/system/decisions', {
        method: 'POST',
        body: JSON.stringify({
          topic: dTopic,
          category: dCategory,
          impact: dImpact,
          currentPlaceholder: dPlaceholder,
          proposedResolution: dResolution,
          owner: dOwner,
          status: dStatus,
        }),
      });
      setCreateDecisionOpen(false);
      setDecisionFeedback({ type: 'ok', text: `Logged new governance decision "${dTopic}" in audit trail.` });
      await loadAll();
    } catch (err) {
      setDecisionModalError(err instanceof Error ? err.message : 'Failed to log decision.');
    } finally {
      setDecisionBusy(false);
    }
  };

  const filteredDecisions = decisions.filter((d) => {
    if (decisionStatusFilter !== 'ALL' && d.status !== decisionStatusFilter) return false;
    if (decisionCategoryFilter !== 'ALL' && d.category !== decisionCategoryFilter) return false;
    if (decisionSearch.trim()) {
      const q = decisionSearch.trim().toLowerCase();
      return (
        d.topic.toLowerCase().includes(q) ||
        d.impact.toLowerCase().includes(q) ||
        d.currentPlaceholder.toLowerCase().includes(q) ||
        (d.proposedResolution || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-3.5">
      {/* Governance Header */}
      <div className="bg-white border border-[#E2E7E8] rounded-md p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#B87948] shrink-0" />
            <h2 className="text-lg font-display font-bold text-[#172B3A] break-words">
              Security, Governance &amp; Business Decisions
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-[#75818A] mt-0.5">
            Role-based access controls, immutable audit trail, and business rule governance
            {demoToolsEnabled ? ', plus non-production demonstration dataset controls.' : '.'}
          </p>
        </div>

        <div className="text-xs text-[#536675] font-mono-num break-words shrink-0">
          {humanizeCode(user.role)} · {user.permissions.length} active permissions
        </div>
      </div>

      {/* Section Tabs */}
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-1.5 border-b border-[#E2E7E8] overflow-x-auto no-scrollbar">
        {(canManageUsers || rbacData) && (
          <button
            type="button"
            onClick={() => setTab('USERS')}
            className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
              tab === 'USERS' ? 'border-[#B87948] text-[#172B3A]' : 'border-transparent text-[#75818A]'
            }`}
          >
            Access &amp; RBAC {canManageUsers ? `(${users.length})` : ''}
          </button>
        )}
        {canViewAudit && (
          <button
            type="button"
            onClick={() => setTab('AUDIT')}
            className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
              tab === 'AUDIT' ? 'border-[#B87948] text-[#172B3A]' : 'border-transparent text-[#75818A]'
            }`}
          >
            Immutable Audit Trail ({logs.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('DECISIONS')}
          className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
            tab === 'DECISIONS' ? 'border-[#B87948] text-[#172B3A]' : 'border-transparent text-[#75818A]'
          }`}
        >
          Business Rules &amp; Decisions ({decisions.length})
        </button>
        {demoToolsEnabled && (canResetDemo || canManageDemo) && (
          <button
            type="button"
            onClick={() => setTab('DEMO')}
            className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap shrink-0 ${
              tab === 'DEMO' ? 'border-[#B87948] text-[#172B3A]' : 'border-transparent text-[#75818A]'
            }`}
          >
            Demonstration Data
          </button>
        )}
      </div>

      {loading ? (
        <div className="h-44 bg-white border border-[#E2E7E8] rounded-md animate-pulse" />
      ) : tab === 'USERS' ? (
        <UsersRbacPanel
          currentUser={user}
          users={users}
          rbacData={rbacData}
          onRefresh={loadAll}
          variant="governance"
          readOnly={isReadOnlySupport(user)}
        />
      ) : tab === 'AUDIT' && canViewAudit ? (
        <div className="space-y-3">
          {/* Audit Trail Filter Bar */}
          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 flex flex-col lg:flex-row lg:items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#75818A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void loadAuditLogs(e.currentTarget.value, auditEntityFilter, auditRoleFilter);
                  }
                }}
                placeholder="Search actor, action, entity ID, or context note..."
                className="w-full min-h-[40px] sm:h-9 pl-9 pr-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
              <select
                aria-label="Filter by entity type"
                value={auditEntityFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setAuditEntityFilter(next);
                  void loadAuditLogs(auditSearch, next, auditRoleFilter);
                }}
                className="min-h-[40px] sm:h-9 px-2.5 border border-[#E2E7E8] rounded-md text-base sm:text-xs bg-white text-[#202B33] min-w-0 w-full sm:w-auto"
              >
                <option value="ALL">All Entities</option>
                {auditEntityTypes.map((et) => (
                  <option key={et} value={et}>
                    {et}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by actor role"
                value={auditRoleFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setAuditRoleFilter(next);
                  void loadAuditLogs(auditSearch, auditEntityFilter, next);
                }}
                className="min-h-[40px] sm:h-9 px-2.5 border border-[#E2E7E8] rounded-md text-base sm:text-xs bg-white text-[#202B33] min-w-0 w-full sm:w-auto"
              >
                <option value="ALL">All Roles</option>
                <option value="ADMIN">Admin</option>
                <option value="EMPLOYEE">Employee</option>
                <option value="PLATFORM_DEVELOPER">Platform Developer</option>
                <option value="UNKNOWN">Unknown / Unauth</option>
              </select>

              <button
                type="button"
                onClick={() => void loadAuditLogs(auditSearch, auditEntityFilter, auditRoleFilter)}
                className="min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] bg-[#F7F8F6] hover:bg-[#E2E7E8]/60 rounded-md text-xs font-semibold text-[#172B3A] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>Filter</span>
              </button>

              <button
                type="button"
                onClick={handleExportAuditCsv}
                disabled={logs.length === 0}
                className="min-h-[40px] sm:h-9 px-3 border border-[#E2E7E8] bg-white hover:bg-[#F7F8F6] disabled:opacity-50 rounded-md text-xs font-semibold text-[#172B3A] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#B87948] shrink-0" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {logs.length === 0 ? (
              <div className="bg-white border border-[#E2E7E8] rounded-md p-5 text-xs text-[#75818A]">
                No audit log events match the active filter.
              </div>
            ) : (
              logs.map((l) => (
                <div key={l.id} className="bg-white border border-[#E2E7E8] rounded-md p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-num font-semibold text-[#172B3A] break-all min-w-0">{l.action}</span>
                    <span className="font-mono-num text-[#75818A] shrink-0">{formatDateTime(l.created_at)}</span>
                  </div>
                  <div className="text-[#536675] break-words">
                    Actor: <span className="font-mono-num font-semibold text-[#172B3A]">{l.username_snapshot}</span> (
                    {l.user_role_snapshot}) ·{' '}
                    <span className="font-mono-num">
                      {l.entity_type} {l.entity_id ? `#${l.entity_id}` : ''}
                    </span>
                  </div>
                  {l.context_note && <p className="text-[#202B33] pt-1 border-t border-[#E2E7E8] break-words">{l.context_note}</p>}
                  <button
                    type="button"
                    onClick={() => setInspectedLog(l)}
                    className="w-full min-h-[40px] border border-[#E2E7E8] rounded text-xs font-medium text-[#172B3A] bg-[#F7F8F6] inline-flex items-center justify-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#B87948] shrink-0" />
                    <span>Inspect Snapshot</span>
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-white border border-[#E2E7E8] rounded-md overflow-x-auto">
            {logs.length === 0 ? (
              <div className="p-5 text-xs text-[#75818A]">No audit log events match the active filter.</div>
            ) : (
              <table className="w-full min-w-[740px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E2E7E8] bg-[#F7F8F6] font-semibold text-[#536675]">
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">Actor &amp; Role</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3">Entity</th>
                    <th className="py-2.5 px-3">Context</th>
                    <th className="py-2.5 px-3 text-right">Snapshot</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E8]">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#F7F8F6]/60">
                      <td className="py-2 px-3 font-mono-num text-[#75818A] whitespace-nowrap">
                        {formatDateTime(l.created_at)}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="font-mono-num font-semibold text-[#172B3A]">{l.username_snapshot}</span>{' '}
                        <span className="text-[#75818A]">({l.user_role_snapshot})</span>
                      </td>
                      <td className="py-2 px-3 font-mono-num text-[#202B33] whitespace-nowrap">{l.action}</td>
                      <td className="py-2 px-3 font-mono-num text-[#536675] whitespace-nowrap">
                        {l.entity_type} {l.entity_id ? `#${l.entity_id}` : ''}
                      </td>
                      <td className="py-2 px-3 text-[#536675] max-w-md">{l.context_note || '—'}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setInspectedLog(l)}
                          className="h-8 px-2.5 border border-[#E2E7E8] hover:border-[#B87948] rounded text-xs font-medium text-[#172B3A] inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3 text-[#B87948]" />
                          <span>Inspect</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === 'DEMO' && demoToolsEnabled && (canResetDemo || canManageDemo) ? (
        <DemoDataPanel
          canManageDemo={canManageDemo}
          canResetDemo={canResetDemo}
          onDataChanged={() => {
            void loadAll();
            onDemoReset();
          }}
        />
      ) : (
        /* Business Rules & Outstanding Decisions */
        <div className="space-y-3">
          {decisionFeedback && (
            <div
              className={`p-3 rounded-md text-xs sm:text-sm border ${
                decisionFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {decisionFeedback.text}
            </div>
          )}

          {/* Decision Progress KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Total Rules</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#172B3A] mt-0.5">
                {decisionSummary.total}
              </div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Pending Sign-Off</div>
              <div className="text-xl font-display font-bold font-mono-num text-amber-700 mt-0.5">
                {decisionSummary.pending}
              </div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">In Review</div>
              <div className="text-xl font-display font-bold font-mono-num text-sky-800 mt-0.5">
                {decisionSummary.inReview}
              </div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3">
              <div className="text-xs text-[#75818A]">Approved</div>
              <div className="text-xl font-display font-bold font-mono-num text-emerald-700 mt-0.5">
                {decisionSummary.approved}
              </div>
            </div>
            <div className="bg-white border border-[#E2E7E8] rounded-md p-3 col-span-2 sm:col-span-2 lg:col-span-1">
              <div className="text-xs text-[#75818A]">Deferred</div>
              <div className="text-xl font-display font-bold font-mono-num text-[#536675] mt-0.5">
                {decisionSummary.deferred}
              </div>
            </div>
          </div>

          {/* Decision Filter Toolbar */}
          <div className="bg-white border border-[#E2E7E8] rounded-md p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#75818A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={decisionSearch}
                  onChange={(e) => setDecisionSearch(e.target.value)}
                  placeholder="Search decision topic, impact, or rule..."
                  className="w-full min-h-[40px] sm:h-9 pl-9 pr-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
                />
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                <select
                  aria-label="Filter by status"
                  value={decisionStatusFilter}
                  onChange={(e) => setDecisionStatusFilter(e.target.value as 'ALL' | DecisionStatus)}
                  className="min-h-[40px] sm:h-9 px-2.5 border border-[#E2E7E8] rounded-md text-base sm:text-xs bg-white text-[#202B33] min-w-0 w-full sm:w-auto"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING_CONFIRMATION">Pending Confirmation</option>
                  <option value="IN_REVIEW">In Review</option>
                  <option value="APPROVED">Approved</option>
                  <option value="DEFERRED">Deferred</option>
                </select>
                <select
                  aria-label="Filter by category"
                  value={decisionCategoryFilter}
                  onChange={(e) => setDecisionCategoryFilter(e.target.value as 'ALL' | DecisionCategory)}
                  className="min-h-[40px] sm:h-9 px-2.5 border border-[#E2E7E8] rounded-md text-base sm:text-xs bg-white text-[#202B33] min-w-0 w-full sm:w-auto"
                >
                  <option value="ALL">All Categories</option>
                  <option value="COMMERCIAL">Commercial</option>
                  <option value="FINANCIAL">Financial</option>
                  <option value="OPERATIONS">Operations</option>
                  <option value="LEGAL">Legal</option>
                  <option value="TECHNICAL">Technical</option>
                </select>
              </div>
            </div>
            {canManageDecisions && (
              <button
                type="button"
                onClick={openCreateDecisionModal}
                className="w-full lg:w-auto min-h-[40px] sm:h-9 px-3.5 bg-[#172B3A] hover:bg-[#223d52] text-white rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Log Business Rule</span>
              </button>
            )}
          </div>

          {filteredDecisions.length === 0 ? (
            <div className="bg-white border border-[#E2E7E8] rounded-md p-6 text-center space-y-2.5">
              <p className="text-sm text-[#536675]">
                {decisions.length === 0
                  ? 'No governance rules or unresolved business decisions have been logged yet.'
                  : 'No business decisions match the active filter criteria.'}
              </p>
              {decisions.length === 0 && canManageDecisions && (
                <button
                  type="button"
                  onClick={openCreateDecisionModal}
                  className="min-h-[40px] sm:h-9 px-3.5 bg-[#172B3A] hover:bg-[#223d52] text-white rounded-md text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Log First Business Rule</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredDecisions.map((d) => (
              <div key={d.id} className="bg-white border border-[#E2E7E8] rounded-md p-3.5 flex flex-col justify-between gap-2.5 min-w-0">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-[#75818A] break-words">
                        {humanizeCode(d.category)} · Owner: {d.owner}
                      </div>
                      <h4 className="text-sm font-semibold text-[#172B3A] mt-0.5 break-words">
                        {String(d.id).padStart(2, '0')}. {d.topic}
                      </h4>
                    </div>
                    <div className="shrink-0">
                      <StatusBadge status={d.status} />
                    </div>
                  </div>

                  <p className="text-xs text-[#536675] leading-relaxed break-words">{d.impact}</p>

                  <div className="text-xs text-[#202B33] bg-[#F7F8F6] border border-[#E2E7E8] rounded p-2 break-words">
                    <span className="font-semibold">Operational Rule / Placeholder: </span>
                    {d.currentPlaceholder}
                  </div>

                  {d.proposedResolution && (
                    <div className="text-xs text-[#172B3A] bg-emerald-50/60 border border-emerald-200 rounded p-2 break-words">
                      <span className="font-semibold">Recorded Resolution: </span>
                      {d.proposedResolution}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[#E2E7E8] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#75818A]">
                  <span className="break-words">
                    {d.decidedByName
                      ? `Signed off by ${d.decidedByName} · ${formatDateTime(d.decidedAt)}`
                      : d.updatedAt
                      ? `Updated ${formatDateTime(d.updatedAt)}`
                      : 'Awaiting owner confirmation'}
                  </span>
                  {canManageDecisions && (
                    <button
                      type="button"
                      onClick={() => openEditDecisionModal(d)}
                      className="min-h-[38px] sm:h-8 px-3 border border-[#E2E7E8] hover:border-[#B87948] rounded text-xs font-medium text-[#172B3A] bg-white w-full sm:w-auto shrink-0"
                    >
                      Review / Update
                    </button>
                  )}
                </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Audit Event Inspector Modal */}
      <Modal
        open={Boolean(inspectedLog)}
        onClose={() => setInspectedLog(null)}
        title={inspectedLog ? `Audit Event #${inspectedLog.id}: ${inspectedLog.action}` : 'Audit Snapshot'}
        subtitle="Append-only immutable audit snapshot captured at the time of execution."
        maxWidthClass="max-w-2xl"
      >
        {inspectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F7F8F6] border border-[#E2E7E8] rounded-md p-3">
              <div>
                <div className="text-[#75818A]">Timestamp (UTC)</div>
                <div className="font-mono-num font-semibold text-[#172B3A] mt-0.5">
                  {formatDateTime(inspectedLog.created_at)}
                </div>
              </div>
              <div>
                <div className="text-[#75818A]">Actor &amp; Role</div>
                <div className="font-mono-num font-semibold text-[#172B3A] mt-0.5">
                  @{inspectedLog.username_snapshot} ({inspectedLog.user_role_snapshot})
                </div>
              </div>
              <div>
                <div className="text-[#75818A]">Target Entity</div>
                <div className="font-mono-num font-semibold text-[#172B3A] mt-0.5">
                  {inspectedLog.entity_type} {inspectedLog.entity_id ? `#${inspectedLog.entity_id}` : ''}
                </div>
              </div>
              <div>
                <div className="text-[#75818A]">Client IP</div>
                <div className="font-mono-num text-[#172B3A] mt-0.5">{inspectedLog.ip_address || 'Local'}</div>
              </div>
            </div>

            {inspectedLog.context_note && (
              <div className="border border-[#E2E7E8] rounded-md p-3">
                <div className="font-semibold text-[#172B3A] mb-1">Context Note</div>
                <p className="text-[#536675]">{inspectedLog.context_note}</p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="border border-[#E2E7E8] rounded-md p-3 bg-[#F7F8F6]">
                <div className="font-semibold text-[#536675] mb-1.5">Before State</div>
                <pre className="font-mono-num text-[11px] text-[#202B33] whitespace-pre-wrap break-all overflow-x-auto">
                  {prettyJson(inspectedLog.before_json)}
                </pre>
              </div>
              <div className="border border-[#E2E7E8] rounded-md p-3 bg-[#F7F8F6]">
                <div className="font-semibold text-[#536675] mb-1.5">After State</div>
                <pre className="font-mono-num text-[11px] text-[#202B33] whitespace-pre-wrap break-all overflow-x-auto">
                  {prettyJson(inspectedLog.after_json)}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Review / Update Business Decision Modal */}
      <Modal
        open={Boolean(editDecision)}
        onClose={() => setEditDecision(null)}
        title={editDecision ? `Decision #${editDecision.id}: ${editDecision.topic}` : 'Review Business Decision'}
        subtitle="Every policy update or sign-off is logged in the immutable audit trail."
        maxWidthClass="max-w-lg"
      >
        {editDecision && (
          <form onSubmit={handleSaveDecisionUpdate} className="space-y-4">
            {decisionModalError && (
              <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">
                {decisionModalError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Status *</label>
                <select
                  value={dStatus}
                  onChange={(e) => setDStatus(e.target.value as DecisionStatus)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="PENDING_CONFIRMATION">Pending Confirmation</option>
                  <option value="IN_REVIEW">In Review</option>
                  <option value="APPROVED">Approved / Locked</option>
                  <option value="DEFERRED">Deferred</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#202B33] mb-1">Category *</label>
                <select
                  value={dCategory}
                  onChange={(e) => setDCategory(e.target.value as DecisionCategory)}
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
                >
                  <option value="COMMERCIAL">Commercial</option>
                  <option value="FINANCIAL">Financial</option>
                  <option value="OPERATIONS">Operations</option>
                  <option value="LEGAL">Legal</option>
                  <option value="TECHNICAL">Technical</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">Decision Owner *</label>
              <input
                required
                value={dOwner}
                onChange={(e) => setDOwner(e.target.value)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">Current Rule / Placeholder *</label>
              <textarea
                required
                rows={2}
                value={dPlaceholder}
                onChange={(e) => setDPlaceholder(e.target.value)}
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">
                Approved Policy / Resolution Notes
              </label>
              <textarea
                rows={3}
                value={dResolution}
                onChange={(e) => setDResolution(e.target.value)}
                placeholder="Record approved policy or implementation directive..."
                className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditDecision(null)}
                className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={decisionBusy}
                className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
              >
                {decisionBusy ? 'Saving...' : 'Save Decision'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Log New Business Rule Modal */}
      <Modal
        open={createDecisionOpen}
        onClose={() => setCreateDecisionOpen(false)}
        title="Log Governance Business Rule"
        subtitle="Add a new policy parameter requiring owner oversight and audit tracking."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateDecision} className="space-y-4">
          {decisionModalError && (
            <div className="p-3 rounded bg-red-50 border border-red-200 text-sm text-red-800">
              {decisionModalError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#202B33] mb-1">Topic / Rule Name *</label>
            <input
              required
              value={dTopic}
              onChange={(e) => setDTopic(e.target.value)}
              placeholder="e.g. Weekend surcharge rate for Executive SUVs"
              className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">Category *</label>
              <select
                value={dCategory}
                onChange={(e) => setDCategory(e.target.value as DecisionCategory)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="COMMERCIAL">Commercial</option>
                <option value="FINANCIAL">Financial</option>
                <option value="OPERATIONS">Operations</option>
                <option value="LEGAL">Legal</option>
                <option value="TECHNICAL">Technical</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#202B33] mb-1">Initial Status *</label>
              <select
                value={dStatus}
                onChange={(e) => setDStatus(e.target.value as DecisionStatus)}
                className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm bg-white"
              >
                <option value="PENDING_CONFIRMATION">Pending Confirmation</option>
                <option value="IN_REVIEW">In Review</option>
                <option value="APPROVED">Approved</option>
                <option value="DEFERRED">Deferred</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#202B33] mb-1">Operational Impact *</label>
            <textarea
              required
              rows={2}
              value={dImpact}
              onChange={(e) => setDImpact(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#202B33] mb-1">Current Operational Placeholder *</label>
            <textarea
              required
              rows={2}
              value={dPlaceholder}
              onChange={(e) => setDPlaceholder(e.target.value)}
              className="w-full p-3 border border-[#E2E7E8] rounded-md text-base sm:text-sm"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateDecisionOpen(false)}
              className="h-11 px-4 border border-[#E2E7E8] rounded-md text-sm font-medium text-[#536675]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={decisionBusy}
              className="h-11 px-5 bg-[#B87948] text-white rounded-md text-sm font-medium disabled:opacity-60"
            >
              {decisionBusy ? 'Saving...' : 'Log Rule'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
