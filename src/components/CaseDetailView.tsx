/**
 * Case detail view with 500 KB evidence upload, AES-256-GCM encryption indicator,
 * SHA-256 display, Verify Integrity check, admin-only Simulate Tampering,
 * Phase 3 admin access approval gating for Open, Download & Metadata/EXIF,
 * and Phase 4 chronological Case Timeline from the audit log.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Upload,
  ShieldCheck,
  ShieldAlert,
  Download,
  Copy,
  Check,
  AlertTriangle,
  AlertCircle,
  FileText,
  Lock,
  Eye,
  Clock,
  X,
  FileSearch,
  RefreshCw,
  History,
  MapPin,
  FileDown,
  KeyRound,
} from 'lucide-react';
import { apiRequest, ApiError, downloadEvidenceFile } from '../api';
import { formatBytes, formatTimestamp, shortHash } from '../format';
import type {
  AuditAction,
  AuthUser,
  CaseItem,
  CaseTimelineEvent,
  EvidenceItem,
  EvidenceMetadataResponse,
  EvidencePreviewResponse,
  GeneratedReportResponse,
  VerifyIntegrityResult,
} from '../types';

const MAX_FILE_BYTES = 500 * 1024; // 500 KB strict limit

const TIMELINE_ACTION_LABELS: Record<AuditAction, string> = {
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

function timelineActionClass(action: AuditAction): string {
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

interface CaseDetailViewProps {
  caseId: string;
  user: AuthUser;
  onBack: () => void;
  onDataChanged: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CaseDetailView({
  caseId,
  user,
  onBack,
  onDataChanged,
}: CaseDetailViewProps) {
  const [caseItem, setCaseItem] = useState<CaseItem | null>(null);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);

  // Verification & tamper simulation state
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, VerifyIntegrityResult>>({});
  const [confirmTamperItem, setConfirmTamperItem] = useState<EvidenceItem | null>(null);
  const [tamperingId, setTamperingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Admin access request & safe preview modal state
  const [requestAccessItem, setRequestAccessItem] = useState<EvidenceItem | null>(null);
  const [requestReason, setRequestReason] = useState('');
  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<EvidencePreviewResponse | null>(null);

  // Phase 4 case timeline & approval-gated metadata/EXIF state
  const [timelineEvents, setTimelineEvents] = useState<CaseTimelineEvent[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(true);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [metadataLoadingId, setMetadataLoadingId] = useState<string | null>(null);
  const [metadataModal, setMetadataModal] = useState<EvidenceMetadataResponse | null>(null);

  // Phase 5 Ed25519 signed PDF report state
  const [generatingReport, setGeneratingReport] = useState(false);
  const [reportModal, setReportModal] = useState<GeneratedReportResponse | null>(null);

  const hasActiveApproval = useMemo(
    () =>
      evidence.some(
        (ev) =>
          ev.myAccess?.status === 'APPROVED' &&
          ev.myAccess.expiresAt &&
          new Date(ev.myAccess.expiresAt).getTime() > nowMs
      ),
    [evidence, nowMs]
  );

  useEffect(() => {
    if (!hasActiveApproval) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasActiveApproval]);

  function getLiveAccess(item: EvidenceItem) {
    const acc = item.myAccess;
    if (!acc) return { status: 'NONE' as const, remainingSeconds: 0 };
    if (acc.status === 'APPROVED' && acc.expiresAt) {
      const rem = Math.ceil((new Date(acc.expiresAt).getTime() - nowMs) / 1000);
      if (rem <= 0) return { status: 'EXPIRED' as const, remainingSeconds: 0 };
      return { status: 'APPROVED' as const, remainingSeconds: rem };
    }
    return { status: acc.status, remainingSeconds: 0 };
  }

  async function loadCase() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ caseItem: CaseItem; evidence: EvidenceItem[] }>(
        `/api/cases/${encodeURIComponent(caseId)}`
      );
      setCaseItem(data.caseItem);
      setEvidence(data.evidence);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load case details.');
    } finally {
      setLoading(false);
    }
  }

  async function loadTimeline() {
    setTimelineLoading(true);
    setTimelineError(null);
    try {
      const data = await apiRequest<{ caseNumber: string; events: CaseTimelineEvent[] }>(
        `/api/cases/${encodeURIComponent(caseId)}/timeline`
      );
      setTimelineEvents(data.events);
    } catch (err) {
      setTimelineError(err instanceof ApiError ? err.message : 'Failed to load case timeline.');
    } finally {
      setTimelineLoading(false);
    }
  }

  function downloadBase64File(base64Data: string, fileName: string, mimeType: string) {
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }

  async function handleGenerateReport() {
    setGeneratingReport(true);
    setActionError(null);
    try {
      const res = await apiRequest<GeneratedReportResponse>(
        `/api/cases/${encodeURIComponent(caseId)}/report`,
        { method: 'POST' }
      );
      setReportModal(res);
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Failed to generate signed PDF report.'
      );
    } finally {
      setGeneratingReport(false);
    }
  }

  useEffect(() => {
    setVerifyResults({});
    setUploadMessage(null);
    setUploadError(null);
    setActionError(null);
    setPreviewData(null);
    setMetadataModal(null);
    setReportModal(null);
    loadCase();
    loadTimeline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    setUploadMessage(null);
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size === 0) {
      setUploadError('Selected file is empty.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError(
        `File is ${formatBytes(file.size)}. Maximum allowed size is 500 KB.`
      );
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setSelectedFile(file);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError('Choose a file under 500 KB to upload.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadMessage(null);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      const res = await apiRequest<{ evidenceItem: EvidenceItem }>(
        `/api/cases/${encodeURIComponent(caseId)}/evidence`,
        {
          method: 'POST',
          body: formData,
        }
      );
      const createdWithAccess: EvidenceItem = {
        ...res.evidenceItem,
        myAccess: {
          requestId: null,
          status: 'NONE',
          expiresAt: null,
          remainingSeconds: 0,
          reviewNote: null,
          reviewedByName: null,
        },
      };
      setEvidence((prev) => [createdWithAccess, ...prev]);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadMessage(
        `Uploaded "${res.evidenceItem.fileName}" and recorded its SHA-256 digest on the server.`
      );
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmitAccessRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!requestAccessItem) return;
    setRequestSubmitting(true);
    setRequestError(null);
    try {
      const res = await apiRequest<{
        request: { id: string; effectiveStatus: 'PENDING' };
      }>(`/api/evidence/${encodeURIComponent(requestAccessItem.id)}/access-requests`, {
        method: 'POST',
        body: JSON.stringify({ reason: requestReason.trim() }),
      });
      setEvidence((prev) =>
        prev.map((ev) =>
          ev.id === requestAccessItem.id
            ? {
                ...ev,
                myAccess: {
                  requestId: res.request.id,
                  status: 'PENDING',
                  expiresAt: null,
                  remainingSeconds: 0,
                  reviewNote: null,
                  reviewedByName: null,
                },
              }
            : ev
        )
      );
      setUploadMessage(
        `Access request submitted for "${requestAccessItem.fileName}". An administrator must approve it.`
      );
      setRequestAccessItem(null);
      setRequestReason('');
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setRequestError(err instanceof ApiError ? err.message : 'Failed to submit access request.');
    } finally {
      setRequestSubmitting(false);
    }
  }

  async function handleOpenPreview(item: EvidenceItem) {
    setOpeningId(item.id);
    setActionError(null);
    try {
      const res = await apiRequest<EvidencePreviewResponse>(
        `/api/evidence/${encodeURIComponent(item.id)}/preview`
      );
      setPreviewData(res);
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to open evidence.');
      if (err instanceof ApiError && err.status === 403) {
        loadCase();
        loadTimeline();
      }
    } finally {
      setOpeningId(null);
    }
  }

  async function handleOpenMetadata(item: EvidenceItem) {
    setMetadataLoadingId(item.id);
    setActionError(null);
    try {
      const res = await apiRequest<EvidenceMetadataResponse>(
        `/api/evidence/${encodeURIComponent(item.id)}/metadata`
      );
      setMetadataModal(res);
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Unable to load file metadata.');
      if (err instanceof ApiError && err.status === 403) {
        loadCase();
        loadTimeline();
      }
    } finally {
      setMetadataLoadingId(null);
    }
  }

  async function handleVerify(item: EvidenceItem) {
    setVerifyingId(item.id);
    setActionError(null);
    try {
      const result = await apiRequest<VerifyIntegrityResult>(
        `/api/evidence/${encodeURIComponent(item.id)}/verify`,
        { method: 'POST' }
      );
      setVerifyResults((prev) => ({ ...prev, [item.id]: result }));
      setEvidence((prev) =>
        prev.map((ev) =>
          ev.id === item.id
            ? {
                ...ev,
                lastVerifiedAt: result.verifiedAt,
                lastVerifyStatus: result.status,
              }
            : ev
        )
      );
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Integrity verification failed.');
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleConfirmTamper() {
    if (!confirmTamperItem) return;
    const item = confirmTamperItem;
    setTamperingId(item.id);
    setActionError(null);
    try {
      const res = await apiRequest<{ ok: boolean; tamperedCount: number }>(
        `/api/evidence/${encodeURIComponent(item.id)}/simulate-tamper`,
        { method: 'POST' }
      );
      setEvidence((prev) =>
        prev.map((ev) =>
          ev.id === item.id ? { ...ev, tamperedCount: res.tamperedCount } : ev
        )
      );
      setVerifyResults((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setConfirmTamperItem(null);
      setUploadMessage(
        `Tampering simulated on "${item.fileName}". Click "Verify integrity" to detect the altered byte.`
      );
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to simulate tampering.');
      setConfirmTamperItem(null);
    } finally {
      setTamperingId(null);
    }
  }

  async function handleDownload(item: EvidenceItem) {
    setActionError(null);
    try {
      await downloadEvidenceFile(item.id, item.fileName);
      loadTimeline();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Download failed.');
      if (err instanceof ApiError && err.status === 403) {
        loadCase();
        loadTimeline();
      }
    }
  }

  async function handleCopyHash(id: string, hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard API unavailable in restricted frames; silently ignore.
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-6 w-32 bg-[#162341]/50 rounded animate-pulse" />
        <div className="bg-[#0A1122] border border-[#162341] rounded-lg p-6 space-y-3">
          <div className="h-7 w-72 max-w-full bg-[#162341]/60 rounded animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-[#162341]/40 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !caseItem) {
    return (
      <div className="space-y-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#94A6C8] hover:text-[#E6EDF7]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Cases</span>
        </button>
        <div className="p-5 bg-red-950/50 border border-red-500/40 rounded-lg text-sm text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
          <span>{error || 'Case not found.'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#94A6C8] hover:text-[#E6EDF7] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Cases</span>
      </button>

      {/* Case summary header */}
      <section className="bg-[#0A1122] border border-[#162341] rounded-lg p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#94A6C8]">
              <span className="font-mono font-semibold text-[#E6EDF7] tabular-nums">
                {caseItem.caseNumber}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  caseItem.status === 'Open'
                    ? 'text-emerald-400 font-medium'
                    : caseItem.status === 'Under Review'
                      ? 'text-amber-400 font-medium'
                      : 'text-[#94A6C8] font-medium'
                }
              >
                {caseItem.status}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Incident date{' '}
                <span className="font-mono tabular-nums">{caseItem.incidentDate}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>Created by {caseItem.createdByName}</span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#E6EDF7] mt-2">
              {caseItem.title}
            </h1>
            <p className="text-sm text-[#94A6C8] leading-relaxed mt-2 max-w-3xl whitespace-pre-wrap">
              {caseItem.description}
            </p>
          </div>

          <button
            type="button"
            onClick={handleGenerateReport}
            disabled={generatingReport}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] disabled:cursor-not-allowed text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 self-start"
          >
            <FileDown className="w-4 h-4" />
            <span>{generatingReport ? 'Signing PDF...' : 'Generate report'}</span>
          </button>
        </div>
      </section>

      {/* Evidence Upload Panel */}
      <section className="bg-[#0A1122] border border-[#162341] rounded-lg p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF7]">Upload Evidence</h2>
            <p className="text-xs text-[#94A6C8] mt-0.5">
              Maximum file size: <span className="font-mono font-medium text-[#E6EDF7]">500 KB</span>. Files are
              hashed with SHA-256 and encrypted with AES-256-GCM (random IV) on the server before storage.
            </p>
          </div>
        </div>

        <form onSubmit={handleUpload} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFileChange}
            aria-label="Choose evidence file"
            className="flex-1 text-sm text-[#94A6C8] file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-[#162341] file:text-xs file:font-medium file:bg-[#0F1A33] file:text-[#E6EDF7] hover:file:bg-[#162341] border border-[#162341] rounded-md p-1.5 bg-[#070D1B]"
          />
          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading...' : 'Upload & Hash'}</span>
          </button>
        </form>

        {selectedFile && (
          <p className="text-xs text-[#94A6C8] mt-2.5">
            Ready to upload: <span className="font-medium text-[#E6EDF7]">{selectedFile.name}</span>{' '}
            <span className="font-mono tabular-nums">({formatBytes(selectedFile.size)})</span>
          </p>
        )}

        {uploadError && (
          <div
            role="alert"
            className="mt-3 p-3 bg-red-950/50 border border-red-500/40 rounded-md flex items-start gap-2 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
            <span>{uploadError}</span>
          </div>
        )}

        {uploadMessage && (
          <div
            role="status"
            className="mt-3 p-3 bg-emerald-950/50 border border-emerald-500/40 rounded-md flex items-start gap-2 text-xs text-emerald-200"
          >
            <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
            <span>{uploadMessage}</span>
          </div>
        )}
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

      {/* Evidence List */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-base font-semibold text-[#E6EDF7]">
            Stored Evidence{' '}
            <span className="font-mono text-sm font-normal text-[#94A6C8] tabular-nums ml-1">
              ({evidence.length})
            </span>
          </h2>
          <p className="text-xs text-[#94A6C8]">
            {user.role === 'admin'
              ? 'Admins review access requests and cannot request, open, or download evidence.'
              : 'Opening, viewing metadata, or downloading requires admin approval (expires after 15 minutes).'}
          </p>
        </div>

        {evidence.length === 0 ? (
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg px-6 py-12 text-center">
            <FileText className="w-7 h-7 text-[#94A6C8]/50 mx-auto mb-2.5" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-[#E6EDF7]">No evidence uploaded yet</p>
            <p className="text-xs text-[#94A6C8] mt-1">
              Upload a file above to compute and record its baseline SHA-256 fingerprint.
            </p>
          </div>
        ) : (
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg divide-y divide-[#162341]">
            {evidence.map((item) => {
              const latestResult = verifyResults[item.id];
              const displayStatus = latestResult?.status ?? item.lastVerifyStatus;
              const isVerifying = verifyingId === item.id;
              const liveAccess = getLiveAccess(item);

              return (
                <article key={item.id} className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h3 className="text-sm font-semibold text-[#E6EDF7] break-all">
                          {item.fileName}
                        </h3>
                        {displayStatus === 'MATCH' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            MATCH
                          </span>
                        )}
                        {displayStatus === 'TAMPERED' && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-400">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            TAMPERED
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#94A6C8]">
                        <span className="font-mono tabular-nums">{formatBytes(item.sizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{item.mimeType}</span>
                        <span aria-hidden="true">·</span>
                        <span>Uploaded by {item.uploadedByName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(item.uploadedAt)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={item.isEncrypted ? 'text-emerald-400' : 'text-amber-400'}>
                          {item.isEncrypted ? 'AES-256-GCM encrypted' : 'Unencrypted (legacy)'}
                        </span>
                      </div>

                      {/* Access approval state text (officers only; admins review requests) */}
                      {user.role !== 'admin' && (
                        <div className="text-xs pt-0.5">
                          {liveAccess.status === 'APPROVED' && (
                            <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              Access approved
                              {item.myAccess?.reviewedByName
                                ? ` by ${item.myAccess.reviewedByName}`
                                : ''}{' '}
                              · expires in{' '}
                              <span className="font-mono tabular-nums">
                                {formatCountdown(liveAccess.remainingSeconds)}
                              </span>
                            </span>
                          )}
                          {liveAccess.status === 'PENDING' && (
                            <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              Access request pending admin approval
                            </span>
                          )}
                          {liveAccess.status === 'REJECTED' && (
                            <span className="text-red-400">
                              Last request rejected
                              {item.myAccess?.reviewNote ? `: "${item.myAccess.reviewNote}"` : ''}
                            </span>
                          )}
                          {liveAccess.status === 'EXPIRED' && (
                            <span className="text-[#94A6C8]">
                              Previous 15-minute access approval expired — request again to open or
                              download
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Item Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleVerify(item)}
                        disabled={isVerifying}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{isVerifying ? 'Checking...' : 'Verify integrity'}</span>
                      </button>

                      {user.role !== 'admin' && (
                        liveAccess.status === 'APPROVED' ? (
                          <>
                            <button
                              onClick={() => handleOpenPreview(item)}
                              disabled={openingId === item.id}
                              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#050914] hover:bg-[#0F1A33] text-emerald-300 border border-emerald-500/40 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{openingId === item.id ? 'Opening...' : 'Open'}</span>
                            </button>

                            <button
                              onClick={() => handleOpenMetadata(item)}
                              disabled={metadataLoadingId === item.id}
                              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#050914] hover:bg-[#0F1A33] text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                            >
                              <FileSearch className="w-3.5 h-3.5" />
                              <span>
                                {metadataLoadingId === item.id ? 'Reading...' : 'Metadata & EXIF'}
                              </span>
                            </button>

                            <button
                              onClick={() => handleDownload(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#050914] hover:bg-[#0F1A33] text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download</span>
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => {
                              setRequestError(null);
                              setRequestReason('');
                              setRequestAccessItem(item);
                            }}
                            disabled={liveAccess.status === 'PENDING'}
                            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#050914] hover:bg-[#0F1A33] disabled:opacity-60 disabled:cursor-not-allowed text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                          >
                            <Lock className="w-3.5 h-3.5 text-amber-400" />
                            <span>
                              {liveAccess.status === 'PENDING'
                                ? 'Awaiting approval'
                                : 'Request access'}
                            </span>
                          </button>
                        )
                      )}

                      {user.role === 'admin' && (
                        <button
                          onClick={() => setConfirmTamperItem(item)}
                          disabled={tamperingId === item.id}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-red-950/40 hover:bg-red-950/80 text-red-300 border border-red-500/40 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Simulate tampering</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Recorded SHA-256 Digest */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#94A6C8]">
                        Recorded SHA-256 Hash
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyHash(item.id, item.sha256Hash)}
                        className="inline-flex items-center gap-1 text-xs text-[#94A6C8] hover:text-[#E6EDF7] whitespace-nowrap"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span className="text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="font-mono text-xs text-[#E6EDF7] bg-[#050914] border border-[#162341] rounded px-3 py-2 break-all">
                      {item.sha256Hash}
                    </p>
                  </div>

                  {/* Inline Verification Comparison Result */}
                  {latestResult && (
                    <div
                      className={`p-3.5 rounded-md border text-xs space-y-2 ${
                        latestResult.status === 'MATCH'
                          ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                          : 'bg-red-950/50 border-red-500/40 text-red-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold inline-flex items-center gap-1.5">
                          {latestResult.status === 'MATCH' ? (
                            <>
                              <ShieldCheck className="w-4 h-4 text-emerald-400" />
                              Integrity check: MATCH — Stored bytes match the original upload.
                            </>
                          ) : (
                            <>
                              <ShieldAlert className="w-4 h-4 text-red-400" />
                              {latestResult.reason === 'GCM_AUTH_FAILED'
                                ? 'Integrity check: TAMPERED — AES-256-GCM authentication failed (ciphertext or tag altered).'
                                : 'Integrity check: TAMPERED — Stored bytes do not match the original hash.'}
                            </>
                          )}
                        </span>
                        <span className="font-mono text-[11px] opacity-80 whitespace-nowrap">
                          {formatTimestamp(latestResult.verifiedAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px]">
                        <div className="break-all">
                          <span className="font-sans font-medium mr-1.5">Original:</span>
                          {latestResult.originalHash}
                        </div>
                        <div className="break-all">
                          <span className="font-sans font-medium mr-1.5">Recalculated:</span>
                          {latestResult.computedHash}
                        </div>
                      </div>
                    </div>
                  )}

                  {!latestResult && item.lastVerifiedAt && (
                    <p className="text-xs text-[#94A6C8]">
                      Last verified{' '}
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(item.lastVerifiedAt)}
                      </span>
                      {' · '}Result:{' '}
                      <span
                        className={
                          item.lastVerifyStatus === 'MATCH'
                            ? 'text-emerald-400 font-medium'
                            : 'text-red-400 font-medium'
                        }
                      >
                        {item.lastVerifyStatus}
                      </span>
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Phase 4: Chronological Case Timeline */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF7] inline-flex items-center gap-2">
              <History className="w-4 h-4 text-[#94A6C8]" />
              <span>Case Timeline</span>
              <span className="font-mono text-sm font-normal text-[#94A6C8] tabular-nums">
                ({timelineEvents.length})
              </span>
            </h2>
            <p className="text-xs text-[#94A6C8] mt-0.5">
              Chronological record from the append-only audit log (oldest to newest).
            </p>
          </div>
          <button
            type="button"
            onClick={loadTimeline}
            disabled={timelineLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0A1122] hover:bg-[#0F1A33] disabled:opacity-60 text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${timelineLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {timelineError ? (
          <div
            role="alert"
            className="p-4 bg-red-950/50 border border-red-500/40 rounded-lg text-xs text-red-200 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{timelineError}</span>
          </div>
        ) : timelineLoading && timelineEvents.length === 0 ? (
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg p-5 space-y-3">
            <div className="h-4 w-48 bg-[#162341]/60 rounded animate-pulse" />
            <div className="h-4 w-80 max-w-full bg-[#162341]/40 rounded animate-pulse" />
          </div>
        ) : timelineEvents.length === 0 ? (
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg px-6 py-10 text-center">
            <History className="w-6 h-6 text-[#94A6C8]/50 mx-auto mb-2" strokeWidth={1.5} />
            <p className="text-sm font-medium text-[#E6EDF7]">No timeline events recorded yet</p>
            <p className="text-xs text-[#94A6C8] mt-1">
              Events for this case will appear here automatically in time order.
            </p>
          </div>
        ) : (
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg divide-y divide-[#162341]">
            {timelineEvents.map((ev) => (
              <div
                key={ev.id}
                className="p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-mono text-[#94A6C8] tabular-nums">#{ev.seq}</span>
                    <span aria-hidden="true" className="text-[#94A6C8]">
                      ·
                    </span>
                    <span className={timelineActionClass(ev.action)}>
                      {TIMELINE_ACTION_LABELS[ev.action] || ev.action}
                    </span>
                    <span aria-hidden="true" className="text-[#94A6C8]">
                      ·
                    </span>
                    <span className="font-mono text-[#94A6C8] break-all">{ev.targetId}</span>
                  </div>
                  <p className="text-xs text-[#E6EDF7]/90 leading-relaxed break-words">
                    {ev.details}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#94A6C8]">
                    <span>
                      By <span className="text-[#E6EDF7] font-medium">{ev.actorUsername}</span> (
                      {ev.actorRole})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums" title={ev.entryHash}>
                      Log hash {shortHash(ev.entryHash)}
                    </span>
                  </div>
                </div>
                <time
                  dateTime={ev.timestamp}
                  className="font-mono text-[11px] text-[#94A6C8] tabular-nums whitespace-nowrap shrink-0"
                >
                  {formatTimestamp(ev.timestamp)}
                </time>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Request Access Modal */}
      {requestAccessItem && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-access-title"
        >
          <form
            onSubmit={handleSubmitAccessRequest}
            className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-md p-6 space-y-4"
          >
            <div>
              <h3 id="request-access-title" className="text-base font-semibold text-[#E6EDF7]">
                Request Evidence Access
              </h3>
              <p className="text-xs text-[#94A6C8] mt-1.5 leading-relaxed">
                An administrator must approve access to{' '}
                <span className="font-semibold text-[#E6EDF7]">{requestAccessItem.fileName}</span>.
                Once approved, you can open, view metadata, or download it for 15 minutes.
              </p>
            </div>

            <div>
              <label
                htmlFor="accessReason"
                className="block text-xs font-medium text-[#94A6C8] mb-1.5"
              >
                Reason for access
              </label>
              <textarea
                id="accessReason"
                rows={3}
                required
                minLength={5}
                maxLength={500}
                value={requestReason}
                onChange={(e) => setRequestReason(e.target.value)}
                placeholder="Explain why you need to open or download this evidence file."
                className="w-full px-3 py-2 text-xs bg-[#070D1B] border border-[#162341] rounded-md text-[#E6EDF7] placeholder:text-[#94A6C8]/65 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/40 focus:border-[#1D4ED8] resize-y"
              />
            </div>

            {requestError && (
              <div
                role="alert"
                className="p-3 bg-red-950/50 border border-red-500/40 rounded-md flex items-start gap-2 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
                <span>{requestError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setRequestAccessItem(null)}
                className="px-4 py-2 text-xs font-medium text-[#94A6C8] hover:text-[#E6EDF7] hover:bg-[#0F1A33] rounded-md transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={requestSubmitting || requestReason.trim().length < 5}
                className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] rounded-md transition-colors"
              >
                {requestSubmitting ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Safe Plain-Text Preview Modal */}
      {previewData && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-modal-title"
        >
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#162341] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3
                  id="preview-modal-title"
                  className="text-sm font-semibold text-[#E6EDF7] truncate"
                >
                  {previewData.fileName}
                </h3>
                <p className="text-xs text-[#94A6C8] mt-0.5">
                  <span className="font-mono">{formatBytes(previewData.sizeBytes)}</span>
                  {' · '}
                  <span className="font-mono">{previewData.mimeType}</span>
                  {' · '}Approval expires{' '}
                  <span className="font-mono tabular-nums">
                    {formatTimestamp(previewData.expiresAt)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                aria-label="Close preview"
                className="p-1.5 text-[#94A6C8] hover:text-[#E6EDF7] rounded-md hover:bg-[#0F1A33]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-auto flex-1">
              {previewData.isText && previewData.previewText !== null ? (
                <pre className="font-mono text-xs text-[#E6EDF7] bg-[#050914] border border-[#162341] rounded-md p-4 whitespace-pre-wrap break-words leading-relaxed">
                  {previewData.previewText}
                </pre>
              ) : (
                <p className="text-sm text-[#94A6C8]">
                  Inline text preview is not available for this binary file type ({previewData.mimeType}).
                  Use the Download button while your 15-minute approval is active.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Phase 4: Metadata & EXIF Modal */}
      {metadataModal && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="metadata-modal-title"
        >
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#162341] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3
                  id="metadata-modal-title"
                  className="text-sm font-semibold text-[#E6EDF7] truncate"
                >
                  Metadata &amp; EXIF — {metadataModal.metadata.fileName}
                </h3>
                <p className="text-xs text-[#94A6C8] mt-0.5">
                  Approval expires{' '}
                  <span className="font-mono tabular-nums">
                    {formatTimestamp(metadataModal.expiresAt)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMetadataModal(null)}
                aria-label="Close metadata dialog"
                className="p-1.5 text-[#94A6C8] hover:text-[#E6EDF7] rounded-md hover:bg-[#0F1A33]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-auto flex-1 space-y-5 text-xs">
              {/* File Summary */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#E6EDF7]">File Summary</h4>
                <div className="bg-[#050914] border border-[#162341] rounded-md divide-y divide-[#162341]">
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">File Name</span>
                    <span className="font-mono text-[#E6EDF7] break-all sm:text-right">
                      {metadataModal.metadata.fileName}
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">Extension / MIME</span>
                    <span className="font-mono text-[#E6EDF7] sm:text-right">
                      {metadataModal.metadata.extension || 'none'} ·{' '}
                      {metadataModal.metadata.mimeType}
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">Detected Signature</span>
                    <span className="font-mono text-[#E6EDF7] sm:text-right">
                      {metadataModal.metadata.detectedSignature}
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">Size</span>
                    <span className="font-mono text-[#E6EDF7] tabular-nums sm:text-right">
                      {formatBytes(metadataModal.metadata.sizeBytes)} (
                      {metadataModal.metadata.sizeBytes.toLocaleString()} bytes)
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">Storage Protection</span>
                    <span
                      className={`sm:text-right font-medium ${
                        metadataModal.metadata.isEncrypted ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {metadataModal.metadata.isEncrypted
                        ? metadataModal.metadata.encryptionAlg || 'AES-256-GCM'
                        : 'Unencrypted (legacy)'}
                    </span>
                  </div>
                  <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[#94A6C8]">Uploaded By</span>
                    <span className="text-[#E6EDF7] sm:text-right">
                      {metadataModal.metadata.uploadedByName} (
                      {metadataModal.metadata.uploadedByUsername}) ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(metadataModal.metadata.uploadedAt)}
                      </span>
                    </span>
                  </div>
                  <div className="px-3.5 py-2 space-y-1">
                    <span className="text-[#94A6C8] block">Recorded SHA-256</span>
                    <span className="font-mono text-[#E6EDF7] break-all block">
                      {metadataModal.metadata.sha256Hash}
                    </span>
                  </div>
                </div>
              </div>

              {/* Text Stats */}
              {metadataModal.metadata.textStats && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#E6EDF7]">Text Statistics</h4>
                  <div className="bg-[#050914] border border-[#162341] rounded-md grid grid-cols-3 divide-x divide-[#162341]">
                    <div className="p-3">
                      <p className="text-[#94A6C8]">Lines</p>
                      <p className="font-mono text-sm font-semibold text-[#E6EDF7] tabular-nums mt-0.5">
                        {metadataModal.metadata.textStats.lineCount.toLocaleString()}
                      </p>
                    </div>
                    <div className="p-3">
                      <p className="text-[#94A6C8]">Words</p>
                      <p className="font-mono text-sm font-semibold text-[#E6EDF7] tabular-nums mt-0.5">
                        {metadataModal.metadata.textStats.wordCount.toLocaleString()}
                      </p>
                    </div>
                    <div className="p-3">
                      <p className="text-[#94A6C8]">Characters</p>
                      <p className="font-mono text-sm font-semibold text-[#E6EDF7] tabular-nums mt-0.5">
                        {metadataModal.metadata.textStats.charCount.toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Image Info */}
              {metadataModal.metadata.imageInfo && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#E6EDF7]">Image Properties</h4>
                  <div className="bg-[#050914] border border-[#162341] rounded-md divide-y divide-[#162341]">
                    <div className="px-3.5 py-2 flex justify-between gap-4">
                      <span className="text-[#94A6C8]">Format</span>
                      <span className="font-mono text-[#E6EDF7]">
                        {metadataModal.metadata.imageInfo.format}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex justify-between gap-4">
                      <span className="text-[#94A6C8]">Dimensions</span>
                      <span className="font-mono text-[#E6EDF7] tabular-nums">
                        {metadataModal.metadata.imageInfo.width !== null &&
                        metadataModal.metadata.imageInfo.height !== null
                          ? `${metadataModal.metadata.imageInfo.width} × ${metadataModal.metadata.imageInfo.height} px`
                          : 'Unknown'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* GPS Coordinates (numeric only; no external requests) */}
              {metadataModal.metadata.gps && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#E6EDF7] inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-amber-400" />
                    <span>Embedded GPS Coordinates</span>
                  </h4>
                  <div className="bg-[#050914] border border-[#162341] rounded-md divide-y divide-[#162341]">
                    <div className="px-3.5 py-2 flex justify-between gap-4">
                      <span className="text-[#94A6C8]">Latitude</span>
                      <span className="font-mono text-[#E6EDF7] tabular-nums">
                        {metadataModal.metadata.gps.latitude}
                      </span>
                    </div>
                    <div className="px-3.5 py-2 flex justify-between gap-4">
                      <span className="text-[#94A6C8]">Longitude</span>
                      <span className="font-mono text-[#E6EDF7] tabular-nums">
                        {metadataModal.metadata.gps.longitude}
                      </span>
                    </div>
                    {metadataModal.metadata.gps.altitude !== null && (
                      <div className="px-3.5 py-2 flex justify-between gap-4">
                        <span className="text-[#94A6C8]">Altitude</span>
                        <span className="font-mono text-[#E6EDF7] tabular-nums">
                          {metadataModal.metadata.gps.altitude} m
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* EXIF Metadata Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#E6EDF7]">EXIF Metadata</h4>
                {metadataModal.metadata.exifPresent &&
                metadataModal.metadata.exifFields.length > 0 ? (
                  <div className="bg-[#050914] border border-[#162341] rounded-md overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <tbody className="divide-y divide-[#162341]">
                        {metadataModal.metadata.exifFields.map((field) => (
                          <tr key={field.label}>
                            <th
                              scope="row"
                              className="px-3.5 py-2 text-[#94A6C8] font-medium whitespace-nowrap w-2/5 align-top"
                            >
                              {field.label}
                            </th>
                            <td className="px-3.5 py-2 font-mono text-[#E6EDF7] break-all align-top">
                              {field.value}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[#94A6C8] bg-[#050914] border border-[#162341] rounded-md px-3.5 py-3">
                    No EXIF metadata embedded in this file.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Tamper Simulation Confirmation Modal */}
      {confirmTamperItem && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tamper-modal-title"
        >
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h3 id="tamper-modal-title" className="text-base font-semibold text-[#E6EDF7]">
                  Simulate File Tampering?
                </h3>
                <p className="text-xs text-[#94A6C8] mt-1.5 leading-relaxed">
                  This admin demo action flips 1 byte of the stored{' '}
                  {confirmTamperItem.isEncrypted ? 'encrypted ciphertext' : 'legacy file'}{' '}
                  <span className="font-semibold text-[#E6EDF7]">
                    {confirmTamperItem.fileName}
                  </span>{' '}
                  in MongoDB while keeping the original recorded SHA-256 hash unchanged. This event
                  will be permanently written to the audit log.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmTamperItem(null)}
                className="px-4 py-2 text-xs font-medium text-[#94A6C8] hover:text-[#E6EDF7] hover:bg-[#0F1A33] rounded-md transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmTamper}
                disabled={tamperingId === confirmTamperItem.id}
                className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-500 disabled:bg-red-900 disabled:text-red-200 rounded-md transition-colors"
              >
                {tamperingId === confirmTamperItem.id ? 'Simulating...' : 'Alter 1 Byte (Demo)'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Phase 5: Signed Report Ready Modal */}
      {reportModal && (
        <div
          className="fixed inset-0 z-50 bg-[#050914]/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-modal-title"
        >
          <div className="bg-[#0A1122] border border-[#162341] rounded-lg w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#162341] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3
                  id="report-modal-title"
                  className="text-sm font-semibold text-[#E6EDF7] flex items-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Signed Report Ready</span>
                </h3>
                <p className="text-xs text-[#94A6C8] mt-0.5">
                  Generated{' '}
                  <span className="font-mono tabular-nums">
                    {formatTimestamp(reportModal.generatedAt)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportModal(null)}
                aria-label="Close report dialog"
                className="p-1.5 text-[#94A6C8] hover:text-[#E6EDF7] rounded-md hover:bg-[#0F1A33]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-[#94A6C8] leading-relaxed">
                Download both files below and keep them together. Upload them on the{' '}
                <span className="text-[#E6EDF7] font-medium">Verify report</span> page anytime to
                confirm the exact PDF bytes have not been altered.
              </p>

              <div className="bg-[#050914] border border-[#162341] rounded-md divide-y divide-[#162341]">
                <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                  <span className="text-[#94A6C8]">PDF File</span>
                  <span className="font-mono text-[#E6EDF7] break-all sm:text-right">
                    {reportModal.fileName}{' '}
                    <span className="text-[#94A6C8] tabular-nums">
                      ({formatBytes(reportModal.pdfSizeBytes)})
                    </span>
                  </span>
                </div>
                <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                  <span className="text-[#94A6C8]">Signature File</span>
                  <span className="font-mono text-[#E6EDF7] break-all sm:text-right">
                    {reportModal.sigFileName}{' '}
                    <span className="text-[#94A6C8] tabular-nums">
                      ({reportModal.signatureSizeBytes} bytes · {reportModal.algorithm})
                    </span>
                  </span>
                </div>
                <div className="px-3.5 py-2 space-y-1">
                  <span className="text-[#94A6C8] block">PDF SHA-256 Digest</span>
                  <span className="font-mono text-[#E6EDF7] break-all block">
                    {reportModal.pdfSha256}
                  </span>
                </div>
                <div className="px-3.5 py-2 space-y-1">
                  <span className="text-[#94A6C8] inline-flex items-center gap-1">
                    <KeyRound className="w-3 h-3" />
                    <span>Ed25519 Public Key Fingerprint</span>
                  </span>
                  <span className="font-mono text-[#E6EDF7] break-all block">
                    {reportModal.publicKeyFingerprint}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    downloadBase64File(
                      reportModal.pdfBase64,
                      reportModal.fileName,
                      'application/pdf'
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBase64File(
                      reportModal.signatureBase64,
                      reportModal.sigFileName,
                      'application/octet-stream'
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#050914] hover:bg-[#0F1A33] text-emerald-300 border border-emerald-500/40 text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Download .sig</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

