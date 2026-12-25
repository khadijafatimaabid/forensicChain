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
}

export function LoginView({ health, onLoginSuccess }: LoginViewProps) {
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
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="w-full max-w-md mx-auto my-auto">
        <div className="mb-8">
          <div className="flex items-center gap-2.5 text-slate-900 mb-3">
            <Shield className="w-6 h-6 shrink-0" strokeWidth={1.75} />
            <h1 className="text-xl font-bold tracking-tight">ForensicChain</h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Digital evidence and chain of custody ledger. Sign in with your assigned account to
            manage cases, verify file hashes, and inspect the audit trail.
          </p>
        </div>

        {health && !health.configured && (
          <div
            role="alert"
            className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-3 text-sm text-amber-900"
          >
            <Database className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">MongoDB Atlas connection required</p>
              <p className="text-amber-800 mt-0.5 text-xs leading-relaxed">
                Add the <span className="font-mono font-medium">MONGODB_URI</span> secret in your
                environment settings and restart the server before signing in.
              </p>
            </div>
          </div>
        )}

        {health && health.configured && !health.connected && (
          <div
            role="alert"
            className="mb-5 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-sm text-red-900"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-700" />
            <div>
              <p className="font-semibold">Database connection failed</p>
              <p className="text-red-800 mt-0.5 text-xs leading-relaxed">
                {health.error || 'Verify MONGODB_URI and MongoDB Atlas Network Access rules.'}
              </p>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-7">
          <h2 className="text-base font-semibold text-slate-900 mb-5">Sign in</h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="block text-xs font-medium text-slate-700 mb-1.5"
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
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-medium text-slate-700 mb-1.5"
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
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (health !== null && !health.configured)}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 disabled:cursor-not-allowed text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
            </button>
          </form>
        </div>

        <p className="mt-5 text-xs text-slate-500 text-center">
          Passwords are verified server-side with bcrypt. All sign-in attempts are recorded in the
          audit log.
        </p>
      </div>

      <footer className="text-center text-xs text-slate-400 pt-6">
        ForensicChain · Evidence Integrity Ledger
      </footer>
    </div>
  );
}
