import { useEffect, useState } from 'react';
import { Lock, RefreshCw, ShieldCheck, UserCog } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AuthUser } from '../types';
import type { NavTab } from '../components/Layout';
import {
  UsersRbacPanel,
  type ManagedUser,
  type RbacMetadata,
} from '../components/governance/UsersRbacPanel';

interface StaffAccessPageProps {
  user: AuthUser;
  onNavigate: (tab: NavTab) => void;
}

export function StaffAccessPage({ user, onNavigate }: StaffAccessPageProps) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [rbacData, setRbacData] = useState<RbacMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const devNeedsSupportSession = user.role === 'PLATFORM_DEVELOPER' && !user.supportSession;
  const devReadOnly = user.role === 'PLATFORM_DEVELOPER' && user.supportSession?.mode === 'READ_ONLY';

  const loadData = async () => {
    if (devNeedsSupportSession) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [usersRes, rbacRes] = await Promise.all([
        apiRequest<{ users: ManagedUser[] }>('/users'),
        apiRequest<RbacMetadata>('/governance/rbac').catch(() => null),
      ]);
      setUsers(usersRes.users);
      setRbacData(rbacRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [user.id, user.role, user.supportSession?.id, user.supportSession?.mode]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="bg-[#111214] text-white border border-[#F59E0B]/30 rounded-lg p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
            <UserCog className="w-5 h-5 text-[#F59E0B]" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#F59E0B] tracking-wide">
              Dragonkite Kenya Ltd · Access Administration
            </div>
            <h2 className="text-xl font-display font-bold text-white mt-0.5">Staff &amp; Access</h2>
            <p className="text-xs sm:text-sm text-white/75 mt-0.5 leading-relaxed">
              Manage employee accounts, role assignments, password resets, and active status while preserving operational audit history.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading || devNeedsSupportSession}
            className="min-h-[38px] px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#F59E0B] ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('governance')}
            className="min-h-[38px] px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>Audit Trail</span>
          </button>
        </div>
      </section>

      {devNeedsSupportSession ? (
        <div className="bg-white border border-[#E3E1DC] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#111214]">Support Access Session Required</h3>
              <p className="text-xs text-[#52555E] mt-1 leading-relaxed">
                Platform Developer access to company staff records requires an active audited Support Access Session. Start a session in Platform Control to inspect or troubleshoot staff accounts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('platform-control')}
            className="min-h-[40px] px-4 rounded-md bg-[#111214] hover:bg-[#23262B] text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Open Platform Control
          </button>
        </div>
      ) : (
        <>
          {devReadOnly && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>
                <strong>Read-Only Support Session:</strong> You can inspect company staff records, while creating, editing, resetting passwords, or deactivating accounts requires{' '}
                <span className="font-mono-num font-semibold">Full Troubleshooting</span> mode.
              </span>
              <button
                type="button"
                onClick={() => onNavigate('platform-control')}
                className="text-xs font-semibold text-[#B45309] hover:underline whitespace-nowrap self-start sm:self-auto"
              >
                Manage Support Session &rarr;
              </button>
            </div>
          )}

          {error ? (
            <div className="bg-red-50 border border-red-200 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-red-900">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadData()}
                className="min-h-[36px] px-3 rounded bg-white border border-red-200 text-xs font-semibold text-red-900 whitespace-nowrap self-start sm:self-auto"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 bg-white border border-[#E3E1DC] rounded-md animate-pulse" />
                ))}
              </div>
              <div className="h-56 bg-white border border-[#E3E1DC] rounded-md animate-pulse" />
            </div>
          ) : (
            <UsersRbacPanel
              currentUser={user}
              users={users}
              rbacData={rbacData}
              onRefresh={loadData}
              variant="staff"
              readOnly={devReadOnly}
            />
          )}
        </>
      )}
    </div>
  );
}
