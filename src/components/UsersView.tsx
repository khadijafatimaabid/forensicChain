/**
 * Admin-only Users management page.
 * Allows administrators to review newly registered officer accounts and activate pending users.
 */

import React, { useMemo, useState } from 'react';
import { Users, RefreshCw, CheckCircle2, AlertCircle, UserCheck } from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import { formatTimestamp } from '../format';
import type { ManagedUserItem } from '../types';

interface UsersViewProps {
  users: ManagedUserItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onUserActivated: () => void;
}

export function UsersView({
  users,
  loading,
  error,
  onRefresh,
  onUserActivated,
}: UsersViewProps) {
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const stats = useMemo(() => {
    const pending = users.filter((u) => u.status === 'pending').length;
    const active = users.filter((u) => u.status === 'active').length;
    return { total: users.length, pending, active };
  }, [users]);

  async function handleActivate(target: ManagedUserItem) {
    setActivatingId(target.id);
    setActionError(null);
    setActionMessage(null);
    try {
      await apiRequest<{ user: ManagedUserItem }>(
        `/api/users/${encodeURIComponent(target.id)}/activate`,
        { method: 'POST' }
      );
      setActionMessage(
        `Activated account "${target.displayName}" (${target.username}). They can now sign in as an officer.`
      );
      onUserActivated();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to activate user account.');
    } finally {
      setActivatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF7]">Users</h1>
          <p className="text-sm text-[#94A6C8] mt-1">
            Review registered officer accounts. Pending accounts cannot sign in until activated by
            an administrator.
          </p>
        </div>

        <button
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-[#0A1122] hover:bg-[#0F1A33] border border-[#162341] text-[#E6EDF7] text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Summary Metrics */}
      <section className="grid grid-cols-3 bg-[#0A1122] border border-[#162341] rounded-lg divide-x divide-[#162341]">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-[#94A6C8]">Total Users</p>
          <p className="text-2xl font-bold font-mono text-[#E6EDF7] tabular-nums mt-1">
            {stats.total}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-[#94A6C8]">Pending Activation</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              stats.pending > 0 ? 'text-amber-400' : 'text-[#E6EDF7]'
            }`}
          >
            {stats.pending}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-[#94A6C8]">Active</p>
          <p className="text-2xl font-bold font-mono text-emerald-400 tabular-nums mt-1">
            {stats.active}
          </p>
        </div>
      </section>

      {actionError && (
        <div
          role="alert"
          className="p-3.5 bg-red-950/50 border border-red-500/40 rounded-lg flex items-center gap-2 text-xs text-red-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
          <span>{actionError}</span>
        </div>
      )}

      {actionMessage && (
        <div
          role="status"
          className="p-3.5 bg-emerald-950/50 border border-emerald-500/40 rounded-lg flex items-center gap-2 text-xs text-emerald-200"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          <span>{actionMessage}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 bg-red-950/50 border border-red-500/40 rounded-lg flex items-center gap-2 text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-[#0A1122] border border-[#162341] rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#162341]">
            {[1, 2, 3].map((r) => (
              <div key={r} className="p-5 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-52 max-w-full bg-[#162341]/50 rounded animate-pulse" />
                  <div className="h-3 w-72 max-w-full bg-[#162341]/40 rounded animate-pulse" />
                </div>
                <div className="h-8 w-24 bg-[#162341]/40 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : users.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Users className="w-8 h-8 text-[#94A6C8]/50 mx-auto mb-3" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-[#E6EDF7]">No user accounts found</p>
          </div>
        ) : (
          <div className="divide-y divide-[#162341]">
            {users.map((u) => (
              <article
                key={u.id}
                className="p-5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="font-semibold text-[#E6EDF7]">{u.displayName}</span>
                    <span aria-hidden="true" className="text-[#162341]">
                      ·
                    </span>
                    <span
                      className={
                        u.status === 'pending'
                          ? 'text-xs font-semibold text-amber-400 uppercase'
                          : 'text-xs font-semibold text-emerald-400 uppercase'
                      }
                    >
                      {u.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#94A6C8]">
                    <span className="font-mono text-[#E6EDF7]">{u.username}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{u.badgeNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{u.role}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Registered{' '}
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(u.createdAt)}
                      </span>
                    </span>
                  </div>

                  {u.status === 'active' && u.activatedAt && (
                    <p className="text-[11px] text-[#94A6C8]">
                      Activated{' '}
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(u.activatedAt)}
                      </span>
                      {u.activatedByUsername ? ` by ${u.activatedByUsername}` : ''}
                    </p>
                  )}
                </div>

                {u.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => handleActivate(u)}
                    disabled={activatingId === u.id}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>{activatingId === u.id ? 'Activating...' : 'Activate'}</span>
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
