/**
 * Phase 5: Verify Report page.
 * Allows users to upload a generated PDF report and its detached Ed25519 .sig file
 * to verify authenticity and detect any single-byte modification.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  FileCheck2,
  ShieldCheck,
  ShieldAlert,
  AlertCircle,
  Copy,
  Check,
  KeyRound,
  Upload,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import { formatBytes, formatTimestamp } from '../format';
import type { ReportPublicKeyInfo, ReportVerifyResponse } from '../types';

interface VerifyReportViewProps {
  onVerified?: () => void;
}

export function VerifyReportView({ onVerified }: VerifyReportViewProps) {
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const sigInputRef = useRef<HTMLInputElement>(null);

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [sigFile, setSigFile] = useState<File | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReportVerifyResponse | null>(null);

  const [pubKey, setPubKey] = useState<ReportPublicKeyInfo | null>(null);
  const [pubKeyLoading, setPubKeyLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<'fingerprint' | 'pem' | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<ReportPublicKeyInfo>('/api/reports/public-key')
      .then((info) => {
        if (active) setPubKey(info);
      })
      .catch(() => {
        if (active) {
          setPubKey({
            configured: false,
            algorithm: 'Ed25519',
            fingerprint: null,
            publicKeyPem: null,
          });
        }
      })
      .finally(() => {
        if (active) setPubKeyLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handlePdfChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setResult(null);
    setPdfFile(e.target.files?.[0] || null);
  }

  function handleSigChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    setResult(null);
    setSigFile(e.target.files?.[0] || null);
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!pdfFile || !sigFile) {
      setError('Select both the PDF report file and its detached .sig signature file.');
      return;
    }

    setVerifying(true);
    setError(null);
    setResult(null);
    try {
      const formData = new FormData();
      formData.append('pdf', pdfFile);
      formData.append('signature', sigFile);
      const res = await apiRequest<ReportVerifyResponse>('/api/reports/verify', {
        method: 'POST',
        body: formData,
      });
      setResult(res);
      onVerified?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to verify report signature.');
    } finally {
      setVerifying(false);
    }
  }

  function handleReset() {
    setPdfFile(null);
    setSigFile(null);
    setResult(null);
    setError(null);
    if (pdfInputRef.current) pdfInputRef.current.value = '';
    if (sigInputRef.current) sigInputRef.current.value = '';
  }

  async function handleCopy(field: 'fingerprint' | 'pem', value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((curr) => (curr === field ? null : curr)), 1800);
    } catch {
      // Clipboard API unavailable in restricted frames.
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF7]">Verify Report</h1>
        <p className="text-sm text-[#94A6C8] mt-1">
          Upload a ForensicChain PDF report and its detached Ed25519 <span className="font-mono">.sig</span>{' '}
          file to check whether the exact PDF bytes are authentic and unmodified.
        </p>
      </div>

      {!pubKeyLoading && pubKey && !pubKey.configured && (
        <div
          role="alert"
          className="p-4 bg-amber-950/40 border border-amber-500/40 rounded-lg text-xs text-amber-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
          <span>
            Report signing key is not configured yet. Add an Ed25519 private key as the{' '}
            <span className="font-mono font-semibold">REPORT_SIGNING_KEY</span> secret on the
            server and restart to enable report generation and verification.
          </span>
        </div>
      )}

      {/* Upload & Verify Card */}
      <section className="bg-[#0A1122] border border-[#162341] rounded-lg p-5 sm:p-6 space-y-5">
        <form onSubmit={handleVerify} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="verify-pdf-input"
                className="block text-xs font-medium text-[#E6EDF7]"
              >
                PDF Report File (<span className="font-mono">.pdf</span>)
              </label>
              <input
                ref={pdfInputRef}
                id="verify-pdf-input"
                type="file"
                accept=".pdf,application/pdf"
                onChange={handlePdfChange}
                className="w-full text-xs text-[#94A6C8] file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-[#162341] file:text-xs file:font-medium file:bg-[#0F1A33] file:text-[#E6EDF7] hover:file:bg-[#162341] border border-[#162341] rounded-md p-1.5 bg-[#070D1B]"
              />
              {pdfFile && (
                <p className="text-[11px] text-[#94A6C8] truncate">
                  Selected: <span className="text-[#E6EDF7] font-medium">{pdfFile.name}</span>{' '}
                  <span className="font-mono tabular-nums">({formatBytes(pdfFile.size)})</span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="verify-sig-input"
                className="block text-xs font-medium text-[#E6EDF7]"
              >
                Detached Signature File (<span className="font-mono">.sig</span>)
              </label>
              <input
                ref={sigInputRef}
                id="verify-sig-input"
                type="file"
                accept=".sig,application/octet-stream"
                onChange={handleSigChange}
                className="w-full text-xs text-[#94A6C8] file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-[#162341] file:text-xs file:font-medium file:bg-[#0F1A33] file:text-[#E6EDF7] hover:file:bg-[#162341] border border-[#162341] rounded-md p-1.5 bg-[#070D1B]"
              />
              {sigFile && (
                <p className="text-[11px] text-[#94A6C8] truncate">
                  Selected: <span className="text-[#E6EDF7] font-medium">{sigFile.name}</span>{' '}
                  <span className="font-mono tabular-nums">({formatBytes(sigFile.size)})</span>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={!pdfFile || !sigFile || verifying}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#162341] disabled:text-[#94A6C8] disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap"
            >
              <FileCheck2 className="w-4 h-4" />
              <span>{verifying ? 'Verifying...' : 'Verify report'}</span>
            </button>

            {(pdfFile || sigFile || result) && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-[#050914] hover:bg-[#0F1A33] text-[#94A6C8] hover:text-[#E6EDF7] border border-[#162341] text-xs font-medium rounded-md transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className="p-3.5 bg-red-950/50 border border-red-500/40 rounded-md flex items-start gap-2 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div
            role="status"
            className={`p-5 rounded-lg border space-y-4 ${
              result.valid
                ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-100'
                : 'bg-red-950/50 border-red-500/50 text-red-100'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {result.valid ? (
                  <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="w-6 h-6 text-red-400 shrink-0" />
                )}
                <div>
                  <h2
                    className={`text-lg font-bold tracking-tight ${
                      result.valid ? 'text-emerald-300' : 'text-red-300'
                    }`}
                  >
                    {result.status}
                  </h2>
                  <p className="text-xs opacity-90">
                    {result.valid
                      ? 'The Ed25519 signature matches the exact PDF bytes. No modifications detected.'
                      : result.reason || 'Signature verification failed.'}
                  </p>
                </div>
              </div>
              <time
                dateTime={result.verifiedAt}
                className="font-mono text-[11px] opacity-80 tabular-nums whitespace-nowrap"
              >
                {formatTimestamp(result.verifiedAt)}
              </time>
            </div>

            <div className="bg-[#050914]/70 border border-[#162341] rounded-md divide-y divide-[#162341] text-xs">
              <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                <span className="text-[#94A6C8]">PDF File</span>
                <span className="font-mono text-[#E6EDF7] break-all sm:text-right">
                  {result.pdfFileName}{' '}
                  <span className="text-[#94A6C8] tabular-nums">
                    ({formatBytes(result.pdfSizeBytes)})
                  </span>
                </span>
              </div>
              <div className="px-3.5 py-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                <span className="text-[#94A6C8]">Signature File</span>
                <span className="font-mono text-[#E6EDF7] break-all sm:text-right">
                  {result.sigFileName}{' '}
                  <span className="text-[#94A6C8] tabular-nums">
                    ({result.sigSizeBytes} bytes · {result.algorithm})
                  </span>
                </span>
              </div>
              <div className="px-3.5 py-2 space-y-1">
                <span className="text-[#94A6C8] block">Uploaded PDF SHA-256</span>
                <span className="font-mono text-[#E6EDF7] break-all block">
                  {result.pdfSha256}
                </span>
              </div>
              <div className="px-3.5 py-2 space-y-1">
                <span className="text-[#94A6C8] block">Server Public Key Fingerprint</span>
                <span className="font-mono text-[#E6EDF7] break-all block">
                  {result.publicKeyFingerprint}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Public Key Details (never shows private key) */}
      <section className="bg-[#0A1122] border border-[#162341] rounded-lg p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#94A6C8]" />
          <h2 className="text-sm font-semibold text-[#E6EDF7]">Server Ed25519 Public Key</h2>
        </div>
        <p className="text-xs text-[#94A6C8]">
          Derived automatically from the server-only signing secret. Only the public key is ever
          shared here so auditors can independently verify report signatures.
        </p>

        {pubKeyLoading ? (
          <div className="h-12 bg-[#162341]/40 rounded animate-pulse" />
        ) : pubKey?.configured && pubKey.fingerprint && pubKey.publicKeyPem ? (
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#94A6C8] font-medium">SHA-256 Fingerprint</span>
                <button
                  type="button"
                  onClick={() => handleCopy('fingerprint', pubKey.fingerprint!)}
                  className="inline-flex items-center gap-1 text-[#94A6C8] hover:text-[#E6EDF7]"
                >
                  {copiedField === 'fingerprint' ? (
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
              <p className="font-mono text-[#E6EDF7] bg-[#050914] border border-[#162341] rounded px-3 py-2 break-all">
                {pubKey.fingerprint}
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#94A6C8] font-medium">Public Key (PEM)</span>
                <button
                  type="button"
                  onClick={() => handleCopy('pem', pubKey.publicKeyPem!)}
                  className="inline-flex items-center gap-1 text-[#94A6C8] hover:text-[#E6EDF7]"
                >
                  {copiedField === 'pem' ? (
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
              <pre className="font-mono text-[11px] text-[#E6EDF7] bg-[#050914] border border-[#162341] rounded px-3 py-2.5 overflow-x-auto leading-relaxed">
                {pubKey.publicKeyPem.trim()}
              </pre>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#94A6C8] bg-[#050914] border border-[#162341] rounded px-3 py-2.5">
            No Ed25519 signing key is currently configured on the server.
          </p>
        )}
      </section>
    </div>
  );
}
