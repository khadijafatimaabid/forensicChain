/**
 * Admin-Only Access Requests view.
 * Only administrators can approve or reject evidence access requests (15-minute expiry).
 * Officers can track the status of their requests here.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  AlertCircle,
  UserCheck,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import { formatTimestamp } from '../format';
import type {
  AccessRequestEffectiveStatus,
  AccessRequestItem,
  AuthUser,
} from '../types';

interface AccessRequestsViewProps {
  requests: AccessRequestItem[];
  loading: boolean;
  error: string | null;
  user: AuthUser;
  onRefresh: () => void;
  onOpenCase: (caseId: string) => void;
  onRequestUpdated: () => void;
}

type RequestFilter = 'All' | 'Pending Review' | 'My Requests' | 'Approved' | 'Closed';

const ADMIN_FILTER_OPTIONS: RequestFilter[] = [
  'All',
  'Pending Review',
  'Approved',
  'Closed',
];

const OFFICER_FILTER_OPTIONS: RequestFilter[] = [
  'All',
  'My Requests',
  'Approved',
  'Closed',
];

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function effectiveStatusClass(status: AccessRequestEffectiveStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'text-emerald-400 font-semibold';
    case 'PENDING':
      return 'text-amber-400 font-semibold';
    case 'REJECTED':
      return 'text-red-400 font-semibold';
    case 'EXPIRED':
      return 'text-[#94A6C8] font-medium';
  }
}

export function AccessRequestsView({
  requests,
  loading,
  error,
  user,
  onRefresh,
  onOpenCase,
  onRequestUpdated,
}: AccessRequestsViewProps) {
  const [filter, setFilter] = useState<RequestFilter>('All');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reviewTarget, setReviewTarget] = useState<{
    item: AccessRequestItem;
    decision: 'approve' | 'reject';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // Tick every second only when an approved access window is active so countdown stays accurate.
  const hasActiveApproval = useMemo(
    () => requests.some((r) => r.status === 'APPROVED' && r.expiresAt && new Date(r.expiresAt).getTime() > nowMs),
    [requests, nowMs]
  );

  useEffect(() => {
    if (!hasActiveApproval) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasActiveApproval]);

  function getLiveStatus(item: AccessRequestItem): {
    status: AccessRequestEffectiveStatus;
    remainingSeconds: number;
  } {
    if (item.status === 'APPROVED' && item.expiresAt) {
      const rem = Math.ceil((new Date(item.expiresAt).getTime() - nowMs) / 1000);
      if (rem <= 0) return { status: 'EXPIRED', remainingSeconds: 0 };
      return { status: 'APPROVED', remainingSeconds: rem };
    }
    return { status: item.effectiveStatus, remainingSeconds: 0 };
  }

  const filteredRequests = useMemo(() => {
    return requests.filter((item) => {
      const live = getLiveStatus(item);
      if (filter === 'Pending Review') {
        return live.status === 'PENDING' && item.requestedByUsername !== user.username;
      }
      if (filter === 'My Requests') {
        return item.requestedByUsername === user.username;
      }
      if (filter === 'Approved') {
        return live.status === 'APPROVED';
      }
      if (filter === 'Closed') {
        return live.status === 'REJECTED' || live.status === 'EXPIRED';
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, filter, user.username, nowMs]);

  async function handleConfirmReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;
    setSubmitting(true);
    setActionError(null);
    setActionMessage(null);

    try {
      const endpoint =
        reviewTarget.decision === 'approve'
          ? `/api/access-requests/${encodeURIComponent(reviewTarget.item.id)}/approve`
          : `/api/access-requests/${encodeURIComponent(reviewTarget.item.id)}/reject`;

      await apiRequest<{ request: AccessRequestItem }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ note: reviewNote.trim() }),
      });

      setActionMessage(
        reviewTarget.decision === 'approve'
          ? `Approved access to "${reviewTarget.item.fileName}" for ${reviewTarget.item.requestedByName} (expires in 15 minutes).`
          : `Rejected access request for "${reviewTarget.item.fileName}".`
      );
      setReviewTarget(null);
      setReviewNote('');
      onRequestUpdated();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to save review decision.');
      setReviewTarget(null);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF7]">Access Requests</h1>
          <p className="text-sm text-[#94A6C8] mt-1">
            Admin approval is required to open, view metadata, or download evidence. Approvals
            expire after 15 minutes.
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

      {/* Filter Tabs */}
      <div
        role="tablist"
        aria-label="Filter access requests"
        className="inline-flex items-center gap-1 p-1 bg-[#0A1122] border border-[#162341] rounded-md overflow-x-auto max-w-full"
      >
        {(user.role === 'admin' ? ADMIN_FILTER_OPTIONS : OFFICER_FILTER_OPTIONS).map((option) => (
          <button
            key={option}
            role="tab"
            aria-selected={filter === option}
            onClick={() => setFilter(option)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              filter === option
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#94A6C8] hover:text-[#E6EDF7] hover:bg-[#0F1A33]'
            }`}
          >
            {option}
          </button>
        ))}
      </div>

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
                  <div className="h-4 w-56 max-w-full bg-[#162341]/50 rounded animate-pulse" />
                  <div className="h-3 w-72 max-w-full bg-[#162341]/40 rounded animate-pulse" />
                </div>
                <div className="h-8 w-24 bg-[#162341]/40 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <UserCheck className="w-8 h-8 text-[#94A6C8]/50 mx-auto mb-3" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-[#E6EDF7]">No access requests found</p>
            <p className="text-xs text-[#94A6C8] mt-1 max-w-sm mx-auto">
              Officers can open any case and click &ldquo;Request access&rdquo; on an evidence item
              to request admin approval.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#162341]">
            {filteredRequests.map((item) => {
              const live = getLiveStatus(item);
              const isOwnRequest = item.requestedByUsername === user.username;
              const canReview = user.role === 'admin' && live.status === 'PENDING' && !isOwnRequest;

              return (
                <article key={item.id} className="p-5 sm:p-6 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <button
                          type="button"
                          onClick={() => onOpenCase(item.caseId)}
                          className="font-mono font-semibold text-[#60A5FA] hover:underline"
                        >
                          {item.caseNumber}
                        </button>
                        <span aria-hidden="true" className="text-[#162341]">·</span>
                        <span className="font-semibold text-[#E6EDF7] break-all">
                          {item.fileName}
                        </span>
                        <span aria-hidden="true" className="text-[#162341]">·</span>
                        <span className={effectiveStatusClass(live.status)}>
                          {live.status}
                        </span>
                        {live.status === 'APPROVED' && (
                          <span className="inline-flex items-center gap-1 font-mono text-emerald-400 tabular-nums">
                            <Clock className="w-3.5 h-3.5" />
                            {formatCountdown(live.remainingSeconds)} left
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[#E6EDF7]/90 leading-relaxed">
                        Reason: {item.reason}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#94A6C8]">
                        <span>
                          Requested by {item.requestedByName} ({item.requestedByUsername})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(item.requestedAt)}
                        </span>
                      </div>

                      {item.reviewedByName && (
                        <p className="text-xs text-[#94A6C8]">
                          {item.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                          <span className="text-[#E6EDF7]">{item.reviewedByName}</span>
                          {item.reviewedAt && (
                            <>
                              {' '}on{' '}
                              <span className="font-mono tabular-nums">
                                {formatTimestamp(item.reviewedAt)}
                              </span>
                            </>
                          )}
                          {item.reviewNote ? ` — "${item.reviewNote}"` : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canReview && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewNote('');
                              setReviewTarget({ item, decision: 'approve' });
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve (15 min)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewNote('');
                              setReviewTarget({ item, decision: 'reject' });
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 bg-red-950/40 hover:bg-red-950/80 text-red-300 border border-red-500/40 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}

                      {live.status === 'PENDING' && !canReview && (
                        <span className="text-xs text-amber-400">
                          Awaiting admin approval
                        </span>
                      )}

                      {live.status === 'APPROVED' && isOwnRequest && (
                        <button
                          type="button"
                          onClick={() => onOpenCase(item.caseId)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#050914] hover:bg-[#0F1A33] text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                        >
                          <span>Go to Evidence</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Review Confirmation Modal */}
      {reviewTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
        >
          <form
            onSubmit={handleConfirmReview}
            className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-md p-6 space-y-4"
          >
            <div>
              <h3 id="review-modal-title" className="text-base font-semibold text-[#E6EDF7]">
                {reviewTarget.decision === 'approve'
                  ? 'Approve Evidence Access?'
                  : 'Reject Evidence Access?'}
              </h3>
              <p className="text-xs text-[#94A6C8] mt-1.5 leading-relaxed">
                {reviewTarget.decision === 'approve'
                  ? `Grants ${reviewTarget.item.requestedByName} permission to open and download "${reviewTarget.item.fileName}" for 15 minutes.`
                  : `Denies ${reviewTarget.item.requestedByName}'s request to access "${reviewTarget.item.fileName}".`}
              </p>
            </div>

            <div>
              <label
                htmlFor="reviewNote"
                className="block text-xs font-medium text-[#94A6C8] mb-1.5"
              >
                Review Note (optional)
              </label>
              <textarea
                id="reviewNote"
                rows={3}
                maxLength={300}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Add a brief note for the audit log"
                className="w-full px-3 py-2 text-xs bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] resize-y"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 text-xs font-medium text-[#94A6C8] hover:text-[#E6EDF7] hover:bg-[#0F1A33] rounded-md transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-4 py-2 text-xs font-medium text-white rounded-md transition-colors ${
                  reviewTarget.decision === 'approve'
                    ? 'bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341]'
                    : 'bg-red-600 hover:bg-red-500 disabled:bg-red-900'
                }`}
              >
                {submitting
                  ? 'Saving...'
                  : reviewTarget.decision === 'approve'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
