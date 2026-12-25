/**
 * Public Officer Registration screen for ForensicChain.
 * New accounts are always created with role "officer" and status "pending" on the server,
 * and cannot sign in until an administrator activates them.
 */

import React, { useState } from 'react';
import { Shield, UserPlus, AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { HealthStatus } from '../types';

interface RegisterViewProps {
  health: HealthStatus | null;
  onBackToLogin: () => void;
}

export function RegisterView({ health, onBackToLogin }: RegisterViewProps) {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    const trimmedName = fullName.trim();
    const trimmedUser = username.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setError('Enter your full name (at least 2 characters).');
      return;
    }

    if (!/^[a-z0-9._-]{3,40}$/.test(trimmedUser)) {
      setError(
        'Username must be 3–40 characters and use only letters, numbers, dots, underscores, or hyphens.'
      );
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Password and confirm password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      // Never send a role or status field — the server always forces role='officer' & status='pending'.
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: trimmedName,
          username: trimmedUser,
          password,
          confirmPassword,
        }),
      });
      setSuccessMessage(
        res.message ||
          'Registration submitted. Your account is pending admin activation before you can sign in.'
      );
      setFullName('');
      setUsername('');
      setPassword('');
      setConfirmPassword('');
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
    <div className="min-h-screen bg-[#050914] flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="w-full max-w-md mx-auto my-auto">
        <div className="mb-8">
          <div className="flex items-center gap-2.5 text-[#E6EDF7] mb-3">
            <Shield className="w-6 h-6 shrink-0 text-[#3B82F6]" strokeWidth={1.75} />
            <h1 className="text-xl font-bold tracking-tight">ForensicChain</h1>
          </div>
          <p className="text-sm text-[#94A6C8] leading-relaxed">
            Register an officer account. New accounts remain pending and cannot sign in until an
            administrator activates them.
          </p>
        </div>

        <div className="bg-[#0A1122] border border-[#162341] rounded-lg p-6 sm:p-7">
          <h2 className="text-base font-semibold text-[#E6EDF7] mb-5">Register</h2>

          {successMessage ? (
            <div className="space-y-4">
              <div
                role="status"
                className="p-4 bg-emerald-950/50 border border-emerald-500/40 rounded-md flex items-start gap-2.5 text-xs text-emerald-200 leading-relaxed"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                <span>{successMessage}</span>
              </div>

              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full py-2.5 px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to sign in</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="reg-full-name"
                  className="block text-xs font-medium text-[#94A6C8] mb-1.5"
                >
                  Full name
                </label>
                <input
                  id="reg-full-name"
                  type="text"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter full name"
                  required
                  maxLength={100}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-username"
                  className="block text-xs font-medium text-[#94A6C8] mb-1.5"
                >
                  Username
                </label>
                <input
                  id="reg-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. officer.ali"
                  required
                  maxLength={40}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-xs font-medium text-[#94A6C8] mb-1.5"
                >
                  Password (minimum 8 characters)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  required
                  minLength={8}
                  maxLength={200}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-confirm-password"
                  className="block text-xs font-medium text-[#94A6C8] mb-1.5"
                >
                  Confirm password
                </label>
                <input
                  id="reg-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  required
                  minLength={8}
                  maxLength={200}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] transition-colors"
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
                className="w-full py-2.5 px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] disabled:cursor-not-allowed text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>{submitting ? 'Submitting...' : 'Create account'}</span>
              </button>
            </form>
          )}

          {!successMessage && (
            <div className="mt-5 pt-4 border-t border-[#162341] text-center">
              <button
                type="button"
                onClick={onBackToLogin}
                className="text-xs font-medium text-[#94A6C8] hover:text-[#E6EDF7] inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Already have an account? Sign in</span>
              </button>
            </div>
          )}
        </div>

        <p className="mt-5 text-xs text-[#94A6C8] text-center">
          New registrations always receive the officer role and are hashed with bcrypt on the
          server.
        </p>
      </div>

      <footer className="text-center text-xs text-[#94A6C8]/70 pt-6">
        ForensicChain · Evidence Integrity Ledger
      </footer>
    </div>
  );
}
