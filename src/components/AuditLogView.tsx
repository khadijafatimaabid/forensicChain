/**
 * Read-only, append-only Audit Log view with SHA-256 hash-chain verification.
 * Intentionally provides NO edit or delete controls.
 */

import React, { useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Link2,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import { formatTimestamp, shortHash } from '../format';
import type { AuditAction, AuditLogEntry, ChainVerifyResult } from '../types';

interface AuditLogViewProps {
  entries: AuditLogEntry[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

const ACTION_LABELS: Record<AuditAction, string> = {
  LOGIN_SUCCESS: 'Sign in',
  LOGIN_FAILED: 'Failed sign in',
  LOGOUT: 'Sign out',
  CASE_CREATED: 'Case created',
  EVIDENCE_UPLOADED: 'Evidence uploaded',
  INTEGRITY_VERIFIED: 'Integrity verified',
  TAMPER_SIMULATED: 'Tampering simulated',
};

function actionTextClass(action: AuditAction): string {
  if (action === 'TAMPER_SIMULATED' || action === 'LOGIN_FAILED') {
    return 'text-red-700 font-medium';
  }
  if (action === 'INTEGRITY_VERIFIED') {
    return 'text-emerald-700 font-medium';
  }
  return 'text-slate-900 font-medium';
}

export function AuditLogView({
  entries,
  loading,
  error,
  onRefresh,
}: AuditLogViewProps) {
  const [verifying, setVerifying] = useState(false);
  const [chainResult, setChainResult] = useState<ChainVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);

  async function handleVerifyChain() {
    setVerifying(true);
    setVerifyError(null);
    try {
      const result = await apiRequest<ChainVerifyResult>('/api/audit-logs/verify', {
        method: 'POST',
      });
      setChainResult(result);
      if (result.brokenAt) {
        setExpandedSeq(result.brokenAt.seq);
      }
    } catch (err) {
      setVerifyError(err instanceof ApiError ? err.message : 'Unable to verify audit log chain.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Audit Log</h1>
          <p className="text-sm text-slate-600 mt-1">
            Append-only chain of custody log. Each entry includes the previous entry's SHA-256 hash.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-sm font-medium rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleVerifyChain}
            disabled={verifying}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap"
          >
            <Link2 className="w-4 h-4" />
            <span>{verifying ? 'Verifying...' : 'Verify log chain'}</span>
          </button>
        </div>
      </div>

      {/* Chain verification result banner */}
      {verifyError && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{verifyError}</span>
        </div>
      )}

      {chainResult && chainResult.valid && (
        <div
          role="status"
          className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm text-emerald-950"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Chain integrity: VALID ({chainResult.totalEntries}{' '}
                {chainResult.totalEntries === 1 ? 'entry' : 'entries'} verified)
              </p>
              <p className="text-xs text-emerald-800 mt-0.5">
                Every entry sequence, previous hash link, and SHA-256 digest matches cleanly.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-emerald-800 whitespace-nowrap">
            {formatTimestamp(chainResult.verifiedAt)}
          </span>
        </div>
      )}

      {chainResult && !chainResult.valid && chainResult.brokenAt && (
        <div
          role="alert"
          className="p-5 bg-red-50 border border-red-200 rounded-lg space-y-3 text-red-950"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold">
                Chain integrity: BROKEN at Entry #{chainResult.brokenAt.seq}
              </p>
              <p className="text-xs text-red-800 mt-1">{chainResult.brokenAt.reason}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] bg-white/80 border border-red-200 rounded p-3 break-all">
            <div>
              <span className="font-sans font-semibold mr-1.5">Expected prevHash:</span>
              {chainResult.brokenAt.expectedPrevHash}
            </div>
            <div>
              <span className="font-sans font-semibold mr-1.5">Stored prevHash:</span>
              {chainResult.brokenAt.actualPrevHash}
            </div>
            <div>
              <span className="font-sans font-semibold mr-1.5">Expected entryHash:</span>
              {chainResult.brokenAt.expectedEntryHash}
            </div>
            <div>
              <span className="font-sans font-semibold mr-1.5">Stored entryHash:</span>
              {chainResult.brokenAt.actualEntryHash}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Read-only audit trail table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-200">
            {[1, 2, 3, 4].map((r) => (
              <div key={r} className="p-4 flex items-center justify-between gap-4">
                <div className="h-4 w-56 max-w-full bg-slate-100 rounded animate-pulse" />
                <div className="h-4 w-28 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-slate-900">No audit entries yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Logins, case creation, uploads, verifications, and tamper simulations are recorded here automatically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {entries.map((entry) => {
              const isBroken = chainResult?.brokenAt?.seq === entry.seq;
              const isExpanded = expandedSeq === entry.seq;

              return (
                <div
                  key={entry.id}
                  className={isBroken ? 'bg-red-50/70' : 'hover:bg-slate-50/70 transition-colors'}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedSeq(isExpanded ? null : entry.seq)}
                    className="w-full text-left px-4 sm:px-5 py-3.5 flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums w-10 shrink-0 ${
                          isBroken ? 'text-red-700' : 'text-slate-500'
                        }`}
                      >
                        #{entry.seq}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className={actionTextClass(entry.action)}>
                            {ACTION_LABELS[entry.action] || entry.action}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono text-slate-700">{entry.targetId}</span>
                          {isBroken && (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              BROKEN LINK
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 truncate">{entry.details}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between lg:justify-end gap-4 pl-13 lg:pl-0 shrink-0 text-xs text-slate-500">
                      <span className="whitespace-nowrap">
                        {entry.actorUsername} ({entry.actorRole})
                      </span>
                      <span className="font-mono tabular-nums whitespace-nowrap hidden sm:inline">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 hidden xl:inline">
                        {shortHash(entry.entryHash, 8, 6)}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-4 sm:px-5 pb-4 pt-1 lg:pl-[72px] space-y-2 text-xs">
                      <p className="text-slate-700 leading-relaxed">{entry.details}</p>
                      <p className="text-slate-500 sm:hidden font-mono tabular-nums">
                        {formatTimestamp(entry.timestamp)}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] bg-slate-50 border border-slate-200 rounded p-3 break-all">
                        <div>
                          <span className="font-sans font-medium text-slate-500 mr-2">
                            Previous hash:
                          </span>
                          <span className="text-slate-800">{entry.prevHash}</span>
                        </div>
                        <div>
                          <span className="font-sans font-medium text-slate-500 mr-2">
                            Entry SHA-256:
                          </span>
                          <span className="text-slate-900">{entry.entryHash}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Records in this log cannot be edited or deleted through the application. Clicking
        &ldquo;Verify log chain&rdquo; asks the server to recompute every hash from entry #1 to the
        latest entry.
      </p>
    </div>
  );
}
