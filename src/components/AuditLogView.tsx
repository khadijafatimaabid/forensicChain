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
  ACCESS_REQUESTED: 'Access requested',
  ACCESS_APPROVED: 'Access approved',
  ACCESS_REJECTED: 'Access rejected',
  EVIDENCE_ACCESSED: 'Evidence accessed',
  ACCESS_DENIED: 'Access denied',
  REPORT_GENERATED: 'Report generated',
  REPORT_VERIFIED: 'Report verified',
  USER_REGISTERED: 'Account registered',
  USER_ACTIVATED: 'Account activated',
};

function actionTextClass(action: AuditAction): string {
  if (
    action === 'TAMPER_SIMULATED' ||
    action === 'LOGIN_FAILED' ||
    action === 'ACCESS_REJECTED' ||
    action === 'ACCESS_DENIED'
  ) {
    return 'text-red-400 font-medium';
  }
  if (
    action === 'INTEGRITY_VERIFIED' ||
    action === 'ACCESS_APPROVED' ||
    action === 'REPORT_VERIFIED' ||
    action === 'USER_ACTIVATED'
  ) {
    return 'text-emerald-400 font-medium';
  }
  if (action === 'ACCESS_REQUESTED' || action === 'USER_REGISTERED') {
    return 'text-amber-400 font-medium';
  }
  return 'text-[#E6EDF7] font-medium';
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
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF7]">Audit Log</h1>
          <p className="text-sm text-[#94A6C8] mt-1">
            Append-only chain of custody log. Each entry includes the previous entry's SHA-256 hash.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-[#0A1122] hover:bg-[#0F1A33] border border-[#162341] text-[#E6EDF7] text-sm font-medium rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleVerifyChain}
            disabled={verifying}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap"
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
          className="p-4 bg-red-950/50 border border-red-500/40 rounded-lg flex items-center gap-2 text-sm text-red-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
          <span>{verifyError}</span>
        </div>
      )}

      {chainResult && chainResult.valid && (
        <div
          role="status"
          className="p-4 bg-emerald-950/50 border border-emerald-500/40 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm text-emerald-200"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-emerald-300">
                Chain integrity: VALID ({chainResult.totalEntries}{' '}
                {chainResult.totalEntries === 1 ? 'entry' : 'entries'} verified)
              </p>
              <p className="text-xs text-emerald-200/90 mt-0.5">
                Every entry sequence, previous hash link, and SHA-256 digest matches cleanly.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-emerald-300 whitespace-nowrap">
            {formatTimestamp(chainResult.verifiedAt)}
          </span>
        </div>
      )}

      {chainResult && !chainResult.valid && chainResult.brokenAt && (
        <div
          role="alert"
          className="p-5 bg-red-950/50 border border-red-500/40 rounded-lg space-y-3 text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-300">
                Chain integrity: BROKEN at Entry #{chainResult.brokenAt.seq}
              </p>
              <p className="text-xs text-red-200/90 mt-1">{chainResult.brokenAt.reason}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] bg-[#050914] border border-red-500/40 rounded p-3 break-all">
            <div>
              <span className="font-sans font-semibold text-red-300 mr-1.5">Expected prevHash:</span>
              {chainResult.brokenAt.expectedPrevHash}
            </div>
            <div>
              <span className="font-sans font-semibold text-red-300 mr-1.5">Stored prevHash:</span>
              {chainResult.brokenAt.actualPrevHash}
            </div>
            <div>
              <span className="font-sans font-semibold text-red-300 mr-1.5">Expected entryHash:</span>
              {chainResult.brokenAt.expectedEntryHash}
            </div>
            <div>
              <span className="font-sans font-semibold text-red-300 mr-1.5">Stored entryHash:</span>
              {chainResult.brokenAt.actualEntryHash}
            </div>
          </div>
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

      {/* Read-only audit trail table */}
      <div className="bg-[#0A1122] border border-[#162341] rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#162341]">
            {[1, 2, 3, 4].map((r) => (
              <div key={r} className="p-4 flex items-center justify-between gap-4">
                <div className="h-4 w-56 max-w-full bg-[#162341]/50 rounded animate-pulse" />
                <div className="h-4 w-28 bg-[#162341]/40 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#E6EDF7]">No audit entries yet</p>
            <p className="text-xs text-[#94A6C8] mt-1">
              Logins, case creation, uploads, verifications, and tamper simulations are recorded here automatically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#162341]">
            {entries.map((entry) => {
              const isBroken = chainResult?.brokenAt?.seq === entry.seq;
              const isExpanded = expandedSeq === entry.seq;

              return (
                <div
                  key={entry.id}
                  className={
                    isBroken
                      ? 'bg-red-950/40'
                      : 'hover:bg-[#0F1A33] transition-colors'
                  }
                >
                  <button
                    type="button"
                    onClick={() => setExpandedSeq(isExpanded ? null : entry.seq)}
                    className="w-full text-left px-4 sm:px-5 py-3.5 flex flex-col lg:flex-row lg:items-center gap-2 lg:gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums w-10 shrink-0 ${
                          isBroken ? 'text-red-400' : 'text-[#94A6C8]'
                        }`}
                      >
                        #{entry.seq}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className={actionTextClass(entry.action)}>
                            {ACTION_LABELS[entry.action] || entry.action}
                          </span>
                          <span aria-hidden="true" className="text-[#162341]">·</span>
                          <span className="font-mono text-[#E6EDF7]/90">{entry.targetId}</span>
                          {isBroken && (
                            <span className="inline-flex items-center gap-1 text-red-400 font-semibold">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              BROKEN LINK
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#94A6C8] mt-0.5 truncate">{entry.details}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between lg:justify-end gap-4 pl-13 lg:pl-0 shrink-0 text-xs text-[#94A6C8]">
                      <span className="whitespace-nowrap">
                        {entry.actorUsername} ({entry.actorRole})
                      </span>
                      <span className="font-mono tabular-nums whitespace-nowrap hidden sm:inline">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                      <span className="font-mono text-[11px] text-[#94A6C8]/70 hidden xl:inline">
                        {shortHash(entry.entryHash, 8, 6)}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-[#94A6C8] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#94A6C8] shrink-0" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-4 sm:px-5 pb-4 pt-1 lg:pl-[72px] space-y-2 text-xs">
                      <p className="text-[#E6EDF7]/90 leading-relaxed">{entry.details}</p>
                      <p className="text-[#94A6C8] sm:hidden font-mono tabular-nums">
                        {formatTimestamp(entry.timestamp)}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px] bg-[#050914] border border-[#162341] rounded p-3 break-all">
                        <div>
                          <span className="font-sans font-medium text-[#94A6C8] mr-2">
                            Previous hash:
                          </span>
                          <span className="text-[#E6EDF7]">{entry.prevHash}</span>
                        </div>
                        <div>
                          <span className="font-sans font-medium text-[#94A6C8] mr-2">
                            Entry SHA-256:
                          </span>
                          <span className="text-[#E6EDF7]">{entry.entryHash}</span>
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

      <p className="text-xs text-[#94A6C8]">
        Records in this log cannot be edited or deleted through the application. Clicking
        &ldquo;Verify log chain&rdquo; asks the server to recompute every hash from entry #1 to the
        latest entry.
      </p>
    </div>
  );
}
