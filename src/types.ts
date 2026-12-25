/** Shared frontend TypeScript models matching the Express API responses. */

export type UserRole = 'admin' | 'officer';
export type UserStatus = 'pending' | 'active';

export interface AuthUser {
  username: string;
  displayName: string;
  badgeNumber: string;
  role: UserRole;
}

export interface ManagedUserItem {
  id: string;
  username: string;
  displayName: string;
  badgeNumber: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  activatedAt: string | null;
  activatedByUsername: string | null;
}

export type CaseStatus = 'Open' | 'Under Review' | 'Closed';

export interface CaseItem {
  id: string;
  caseNumber: string;
  title: string;
  description: string;
  status: CaseStatus;
  incidentDate: string;
  createdByUsername: string;
  createdByName: string;
  createdAt: string;
  evidenceCount?: number;
  tamperedCount?: number;
}

export type AccessRequestEffectiveStatus = 'PENDING' | 'APPROVED' | 'EXPIRED' | 'REJECTED';

export interface EvidenceAccessSummary {
  requestId: string | null;
  status: 'NONE' | AccessRequestEffectiveStatus;
  expiresAt: string | null;
  remainingSeconds: number;
  reviewNote: string | null;
  reviewedByName: string | null;
}

export interface AccessRequestItem {
  id: string;
  evidenceId: string;
  caseId: string;
  caseNumber: string;
  fileName: string;
  requestedByUsername: string;
  requestedByName: string;
  requestedByRole: UserRole;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  effectiveStatus: AccessRequestEffectiveStatus;
  requestedAt: string;
  reviewedByUsername: string | null;
  reviewedByName: string | null;
  reviewedByRole: UserRole | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  remainingSeconds: number;
}

export interface EvidencePreviewResponse {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isText: boolean;
  previewText: string | null;
  expiresAt: string;
}

export interface CaseTimelineEvent {
  id: string;
  seq: number;
  timestamp: string;
  action: AuditAction;
  actorUsername: string;
  actorRole: string;
  targetType: 'auth' | 'case' | 'evidence';
  targetId: string;
  details: string;
  entryHash: string;
}

export interface EvidenceMetadataResponse {
  expiresAt: string;
  metadata: {
    fileName: string;
    extension: string;
    mimeType: string;
    detectedSignature: string;
    sizeBytes: number;
    sha256Hash: string;
    isEncrypted: boolean;
    encryptionAlg: string | null;
    uploadedByName: string;
    uploadedByUsername: string;
    uploadedAt: string;
    textStats: {
      lineCount: number;
      wordCount: number;
      charCount: number;
    } | null;
    imageInfo: {
      width: number | null;
      height: number | null;
      format: string;
    } | null;
    exifPresent: boolean;
    exifFields: Array<{ label: string; value: string }>;
    gps: {
      latitude: number;
      longitude: number;
      altitude: number | null;
    } | null;
  };
}

export interface EvidenceItem {
  id: string;
  caseId: string;
  caseNumber: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string;
  isEncrypted?: boolean;
  encryptionAlg?: string | null;
  uploadedByUsername: string;
  uploadedByName: string;
  uploadedAt: string;
  lastVerifiedAt: string | null;
  lastVerifyStatus: 'MATCH' | 'TAMPERED' | null;
  tamperedCount: number;
  myAccess?: EvidenceAccessSummary;
}

export interface VerifyIntegrityResult {
  id: string;
  status: 'MATCH' | 'TAMPERED';
  originalHash: string;
  computedHash: string;
  verifiedAt: string;
  reason?: string;
}

export type AuditAction =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'CASE_CREATED'
  | 'EVIDENCE_UPLOADED'
  | 'INTEGRITY_VERIFIED'
  | 'TAMPER_SIMULATED'
  | 'ACCESS_REQUESTED'
  | 'ACCESS_APPROVED'
  | 'ACCESS_REJECTED'
  | 'EVIDENCE_ACCESSED'
  | 'ACCESS_DENIED'
  | 'REPORT_GENERATED'
  | 'REPORT_VERIFIED'
  | 'USER_REGISTERED'
  | 'USER_ACTIVATED';

export interface AuditLogEntry {
  id: string;
  seq: number;
  timestamp: string;
  action: AuditAction;
  actorUsername: string;
  actorRole: string;
  targetType: 'auth' | 'case' | 'evidence';
  targetId: string;
  details: string;
  prevHash: string;
  entryHash: string;
}

export interface ChainVerifyResult {
  valid: boolean;
  totalEntries: number;
  verifiedAt: string;
  brokenAt: {
    seq: number;
    expectedSeq: number;
    reason: string;
    expectedPrevHash: string;
    actualPrevHash: string;
    expectedEntryHash: string;
    actualEntryHash: string;
  } | null;
}

export interface HealthStatus {
  configured: boolean;
  connected: boolean;
  encryptionConfigured?: boolean;
  signingConfigured?: boolean;
  error?: string;
}

export interface GeneratedReportResponse {
  fileName: string;
  sigFileName: string;
  pdfSizeBytes: number;
  pdfSha256: string;
  signatureSizeBytes: number;
  algorithm: 'Ed25519';
  publicKeyFingerprint: string;
  generatedAt: string;
  pdfBase64: string;
  signatureBase64: string;
}

export interface ReportVerifyResponse {
  valid: boolean;
  status: 'VALID' | 'INVALID';
  reason: string | null;
  pdfFileName: string;
  sigFileName: string;
  pdfSizeBytes: number;
  pdfSha256: string;
  sigSizeBytes: number;
  algorithm: 'Ed25519';
  publicKeyFingerprint: string;
  verifiedAt: string;
}

export interface ReportPublicKeyInfo {
  configured: boolean;
  algorithm: 'Ed25519';
  fingerprint: string | null;
  publicKeyPem: string | null;
}

