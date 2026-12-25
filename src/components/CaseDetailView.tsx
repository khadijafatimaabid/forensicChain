/**
 * Case detail view with 500 KB evidence upload, SHA-256 display,
 * Verify Integrity check (MATCH / TAMPERED), download, and admin-only Simulate Tampering demo control.
 */

import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { apiRequest, ApiError, downloadEvidenceFile } from '../api';
import { formatBytes, formatTimestamp } from '../format';
import type {
  AuthUser,
  CaseItem,
  EvidenceItem,
  VerifyIntegrityResult,
} from '../types';

const MAX_FILE_BYTES = 500 * 1024; // 500 KB strict limit

interface CaseDetailViewProps {
  caseId: string;
  user: AuthUser;
  onBack: () => void;
  onDataChanged: () => void;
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

  async function loadCase() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ caseItem: CaseItem; evidence: EvidenceItem[] }>(
        `/api/cases/${encodeURIComponent(caseId)}`
      );
      setCaseItem(data.caseItem);
      setEvidence(data.evidence);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load case details.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setVerifyResults({});
    setUploadMessage(null);
    setUploadError(null);
    setActionError(null);
    loadCase();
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
      setEvidence((prev) => [res.evidenceItem, ...prev]);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadMessage(
        `Uploaded "${res.evidenceItem.fileName}" and recorded its SHA-256 digest on the server.`
      );
      onDataChanged();
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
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
      // Clear cached match readout so the user clicks Verify Integrity to confirm detection.
      setVerifyResults((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setConfirmTamperItem(null);
      setUploadMessage(
        `Tampering simulated on "${item.fileName}". Click "Verify integrity" to detect the altered byte.`
      );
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
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Download failed.');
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
        <div className="h-6 w-32 bg-[#1F2F5C]/50 rounded animate-pulse" />
        <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg p-6 space-y-3">
          <div className="h-7 w-72 max-w-full bg-[#1F2F5C]/60 rounded animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-[#1F2F5C]/40 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !caseItem) {
    return (
      <div className="space-y-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#9FB0D0] hover:text-[#E6EDF7]"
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
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#9FB0D0] hover:text-[#E6EDF7] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Cases</span>
      </button>

      {/* Case summary header */}
      <section className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9FB0D0]">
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
                  : 'text-[#9FB0D0] font-medium'
            }
          >
            {caseItem.status}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Incident date <span className="font-mono tabular-nums">{caseItem.incidentDate}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span>Created by {caseItem.createdByName}</span>
        </div>

        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#E6EDF7] mt-2">
          {caseItem.title}
        </h1>
        <p className="text-sm text-[#9FB0D0] leading-relaxed mt-2 max-w-3xl whitespace-pre-wrap">
          {caseItem.description}
        </p>
      </section>

      {/* Evidence Upload Panel */}
      <section className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF7]">Upload Evidence</h2>
            <p className="text-xs text-[#9FB0D0] mt-0.5">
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
            className="flex-1 text-sm text-[#9FB0D0] file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-[#1F2F5C] file:text-xs file:font-medium file:bg-[#162449] file:text-[#E6EDF7] hover:file:bg-[#1F2F5C] border border-[#1F2F5C] rounded-md p-1.5 bg-[#0A1128]"
          />
          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#1F2F5C] disabled:text-[#9FB0D0] disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading...' : 'Upload & Hash'}</span>
          </button>
        </form>

        {selectedFile && (
          <p className="text-xs text-[#9FB0D0] mt-2.5">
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
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#E6EDF7]">
            Stored Evidence{' '}
            <span className="font-mono text-sm font-normal text-[#9FB0D0] tabular-nums ml-1">
              ({evidence.length})
            </span>
          </h2>
        </div>

        {evidence.length === 0 ? (
          <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg px-6 py-12 text-center">
            <FileText className="w-7 h-7 text-[#9FB0D0]/50 mx-auto mb-2.5" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-[#E6EDF7]">No evidence uploaded yet</p>
            <p className="text-xs text-[#9FB0D0] mt-1">
              Upload a file above to compute and record its baseline SHA-256 fingerprint.
            </p>
          </div>
        ) : (
          <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg divide-y divide-[#1F2F5C]">
            {evidence.map((item) => {
              const latestResult = verifyResults[item.id];
              const displayStatus = latestResult?.status ?? item.lastVerifyStatus;
              const isVerifying = verifyingId === item.id;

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

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9FB0D0]">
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
                    </div>

                    {/* Item Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleVerify(item)}
                        disabled={isVerifying}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#1F2F5C] disabled:text-[#9FB0D0] text-white text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{isVerifying ? 'Checking...' : 'Verify integrity'}</span>
                      </button>

                      <button
                        onClick={() => handleDownload(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#0A1128] hover:bg-[#162449] text-[#E6EDF7] border border-[#1F2F5C] text-xs font-medium rounded-md transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>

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
                      <span className="text-xs font-medium text-[#9FB0D0]">
                        Recorded SHA-256 Hash
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyHash(item.id, item.sha256Hash)}
                        className="inline-flex items-center gap-1 text-xs text-[#9FB0D0] hover:text-[#E6EDF7] whitespace-nowrap"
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
                    <p className="font-mono text-xs text-[#E6EDF7] bg-[#0A1128] border border-[#1F2F5C] rounded px-3 py-2 break-all">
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
                    <p className="text-xs text-[#9FB0D0]">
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

      {/* Admin Tamper Simulation Confirmation Modal */}
      {confirmTamperItem && (
        <div
          className="fixed inset-0 z-50 bg-[#0A1128]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tamper-modal-title"
        >
          <div className="bg-[#111C3A] border border-[#1F2F5C] rounded-lg w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h3 id="tamper-modal-title" className="text-base font-semibold text-[#E6EDF7]">
                  Simulate File Tampering?
                </h3>
                <p className="text-xs text-[#9FB0D0] mt-1.5 leading-relaxed">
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
                className="px-4 py-2 text-xs font-medium text-[#9FB0D0] hover:text-[#E6EDF7] hover:bg-[#162449] rounded-md transition-colors"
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
    </div>
  );
}
