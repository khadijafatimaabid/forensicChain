/**
 * Login screen for ForensicChain.
 * Keeps credentials strictly private (no demo passwords shown or hinted in the UI).
 */

import React, { useState } from 'react';
import { Lock, Shield, AlertCircle, Database } from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { AuthUser, HealthStatus } from '../types';

interface LoginViewProps {
  health: HealthStatus | null;
  onLoginSuccess: (token: string, user: AuthUser) => void;
  onOpenRegister: () => void;
}

export function LoginView({ health, onLoginSuccess, onOpenRegister }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError('Enter both your username and password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      onLoginSuccess(res.token, res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0A1128] flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="w-full max-w-md mx-auto my-auto">
        <div className="mb-8">
          <div className="flex items-center gap-2.5 text-[#E6EDF7] mb-3">
            <Shield className="w-6 h-6 shrink-0 text-[#2563EB]" strokeWidth={1.75} />
            <h1 className="text-xl font-bold tracking-tight">ForensicChain</h1>
          </div>
          <p className="text-sm text-[#9FB0D0] leading-relaxed">
            Digital evidence and chain of custody ledger. Sign in with your assigned account to
            manage cases, verify file hashes, and inspect the audit trail.
          </p>
        </div>

        {health && !health.configured && (
          <div
            role="alert"
            className="mb-5 p-4 bg-amber-950/50 border border-amber-500/40 rounded-lg flex items-start gap-3 text-sm text-amber-200"
          >
            <Database className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-300">MongoDB Atlas connection required</p>
              <p className="text-amber-200/90 mt-0.5 text-xs leading-relaxed">
                Add the <span className="font-mono font-medium">MONGODB_URI</span> secret in your
                environment settings and restart the server before signing in.
              </p>
            </div>
          </div>
        )}

        {health && health.configured && !health.connected && (
          <div
            role="alert"
            className="mb-5 p-4 bg-red-950/50 border border-red-500/40 rounded-lg flex items-start gap-3 text-sm text-red-200"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
            <div>
              <p className="font-semibold text-red-300">Database connection failed</p>
              <p className="text-red-200/90 mt-0.5 text-xs leading-relaxed">
                {health.error || 'Verify MONGODB_URI and MongoDB Atlas Network Access rules.'}
              </p>
            </div>
          </div>
        )}

        <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg p-6 sm:p-7">
          <h2 className="text-base font-semibold text-[#E6EDF7] mb-5">Sign in</h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
              >
                Username
              </label>
              <input
                id="username"
                name="username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                required
                className="w-full px-3.5 py-2.5 text-sm bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/50 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-medium text-[#9FB0D0] mb-1.5"
              >
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                required
                className="w-full px-3.5 py-2.5 text-sm bg-[#0A1128] border border-[#1F2F5C] rounded-md text-[#E6EDF7] placeholder:text-[#9FB0D0]/50 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-colors"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 bg-red-950/50 border border-red-500/40 rounded-md flex items-start gap-2.5 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (health !== null && !health.configured)}
              className="w-full py-2.5 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#1F2F5C] disabled:text-[#9FB0D0] disabled:cursor-not-allowed text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-[#1F2F5C] text-center">
            <button
              type="button"
              onClick={onOpenRegister}
              className="text-xs font-medium text-[#2563EB] hover:text-[#60A5FA] transition-colors"
            >
              Need an officer account? Register
            </button>
          </div>
        </div>

        <p className="mt-5 text-xs text-[#9FB0D0] text-center">
          Passwords are verified server-side with bcrypt. All sign-in attempts are recorded in the
          audit log.
        </p>
      </div>

      <footer className="text-center text-xs text-[#9FB0D0]/70 pt-6">
        ForensicChain · Evidence Integrity Ledger
      </footer>
    </div>
  );
}
