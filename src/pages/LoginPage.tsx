import { useState } from 'react';
import { Lock, Shield, ArrowRight } from 'lucide-react';
import { apiRequest, setSessionToken } from '../api/client';
import type { AuthUser } from '../types';

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Harold (Administrator)',
    roleDesc: 'Full business, financial, ownership & profitability access',
    username: 'harold',
    pass: 'HaroldDemo!2026',
  },
  {
    label: 'Victor (Administrator)',
    roleDesc: 'Co-owner full administrative & financial access',
    username: 'victor',
    pass: 'VictorDemo!2026',
  },
  {
    label: 'Grace (Operations Employee)',
    roleDesc: 'Fleet, clients, bookings, leases & payment recording only',
    username: 'grace',
    pass: 'EmployeeDemo!2026',
  },
  {
    label: 'System Developer (Technical)',
    roleDesc: 'Audit logs, technical diagnostics & unresolved decisions',
    username: 'devops',
    pass: 'DevOpsDemo!2026',
  },
];

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const performLogin = async (loginUsername: string, loginPassword: string) => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser; sessionToken?: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
      });
      if (res.sessionToken) {
        setSessionToken(res.sessionToken);
      }
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(username, password);
  };

  return (
    <div className="min-h-screen w-full bg-[#F7F8F6] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left: Platform Context & Role Isolation Summary */}
        <div className="lg:col-span-7 bg-[#172B3A] text-white rounded-lg p-6 sm:p-10 flex flex-col justify-between border border-[#172B3A]">
          <div>
            <div className="text-xs font-medium tracking-wide text-[#B87948] uppercase">
              Centralised Leasing Operations
            </div>
            <h1 className="text-2xl sm:text-3xl font-display font-bold mt-2 text-white leading-tight">
              HV Fleet &amp; Leasing Management System
            </h1>
            <p className="text-sm sm:text-base text-white/80 mt-4 leading-relaxed max-w-xl">
              Integrated vehicle register, client histories, conflict-checked bookings, active leases,
              M-Pesa and bank payment verification, confidential ownership accounting, and audit accountability.
            </p>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="p-4 rounded-md bg-white/5 border border-white/10">
                <div className="font-semibold text-white">Operational Precision</div>
                <p className="text-xs text-white/75 mt-1 leading-relaxed">
                  Overdue vehicles stay unavailable until actual return and inspection are recorded.
                </p>
              </div>
              <div className="p-4 rounded-md bg-white/5 border border-white/10">
                <div className="font-semibold text-white">Confidential Isolation</div>
                <p className="text-xs text-white/75 mt-1 leading-relaxed">
                  Owner contracts, financing obligations, and net vehicle contribution remain strictly backend-restricted to Harold &amp; Victor.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-white/15 flex items-center gap-2 text-xs text-white/70">
            <Shield className="w-4 h-4 text-[#B87948] shrink-0" />
            <span>Protected by role-based access control, CSRF verification, and immutable audit trails.</span>
          </div>
        </div>

        {/* Right: Sign In Form + Demonstration Role Selector */}
        <div className="lg:col-span-5 bg-white border border-[#E2E7E8] rounded-lg p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-[#172B3A]">
              <Lock className="w-4 h-4 text-[#B87948]" />
              <h2 className="text-xl font-display font-bold">Authorised Sign In</h2>
            </div>
            <p className="text-xs sm:text-sm text-[#75818A] mt-1">
              Enter your assigned account credentials to access your workspace.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-sm font-medium text-[#202B33] mb-1">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. harold"
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm text-[#202B33] focus:border-[#B87948] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-[#202B33] mb-1">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-11 px-3 border border-[#E2E7E8] rounded-md text-sm text-[#202B33] focus:border-[#B87948] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 px-4 bg-[#B87948] hover:bg-[#a1673a] disabled:opacity-60 text-white rounded-md text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <span>{submitting ? 'Verifying Credentials...' : 'Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>

          <div className="mt-6 pt-5 border-t border-[#E2E7E8]">
            <div className="text-xs font-semibold text-[#536675] mb-2">
              Quick Sign-In Demonstration Accounts (Click to Enter)
            </div>
            <div className="grid grid-cols-1 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword(acc.pass);
                    void performLogin(acc.username, acc.pass);
                  }}
                  className="text-left p-2.5 rounded-md border border-[#E2E7E8] hover:border-[#B87948] hover:bg-[#F7F8F6] disabled:opacity-60 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#172B3A]">{acc.label}</span>
                    <span className="text-[11px] font-mono-num text-[#536675]">{acc.username}</span>
                  </div>
                  <div className="text-[11px] text-[#75818A] mt-0.5">{acc.roleDesc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
