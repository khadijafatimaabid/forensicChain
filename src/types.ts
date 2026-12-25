/** Shared frontend TypeScript models matching the Express API responses. */

export type UserRole = 'admin' | 'officer';

export interface AuthUser {
  username: string;
  displayName: string;
  badgeNumber: string;
  role: UserRole;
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
  | 'TAMPER_SIMULATED';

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
  error?: string;
}
