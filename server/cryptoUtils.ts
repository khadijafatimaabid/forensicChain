/**
 * ForensicChain - Cryptographic helper utilities (server-side only).
 * Used for SHA-256 evidence hashing, AES-256-GCM evidence encryption at rest,
 * audit log hash chaining, and session token generation/hashing.
 */

import crypto from 'node:crypto';

/** Constant-size genesis hash used as prevHash for audit log entry #1. */
export const GENESIS_HASH = '0'.repeat(64);

/** AES-256-GCM parameters (NIST SP 800-38D recommended sizes). */
export const ENCRYPTION_ALGORITHM = 'AES-256-GCM';
const IV_LENGTH_BYTES = 12; // 96-bit random nonce per file
const AUTH_TAG_LENGTH_BYTES = 16; // 128-bit GCM authentication tag

/** Compute a lowercase hex SHA-256 digest of a Buffer or UTF-8 string. */
export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Generate a cryptographically random opaque session token (64 hex chars). */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Parse EVIDENCE_KEY from process.env strictly as a 64-character hex string (32 bytes).
 * Never hardcode, log, or return the key value.
 */
function parseEvidenceKey(raw: string | undefined): Buffer | null {
  const trimmed = raw?.trim();
  if (!trimmed || !/^[0-9a-fA-F]{64}$/.test(trimmed)) return null;
  return Buffer.from(trimmed, 'hex');
}

/** Check whether a valid 64-character hex EVIDENCE_KEY secret is configured on the server. */
export function isEvidenceKeyConfigured(): boolean {
  return parseEvidenceKey(process.env.EVIDENCE_KEY) !== null;
}

/** Return the validated 32-byte AES-256 key, or throw if missing/invalid. */
export function getEvidenceKey(): Buffer {
  const key = parseEvidenceKey(process.env.EVIDENCE_KEY);
  if (!key) {
    throw new Error('EVIDENCE_KEY secret is missing or is not a valid 64-character hex string.');
  }
  return key;
}

export interface EncryptedPayload {
  encryptionAlg: typeof ENCRYPTION_ALGORITHM;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}

/**
 * Encrypt raw evidence file bytes using AES-256-GCM with a unique random 12-byte IV.
 * Returns base64-encoded ciphertext, IV, and 16-byte authentication tag.
 */
export function encryptEvidenceBuffer(plaintext: Buffer): EncryptedPayload {
  const key = getEvidenceKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptionAlg: ENCRYPTION_ALGORITHM,
    ivBase64: iv.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    ciphertextBase64: ciphertext.toString('base64'),
  };
}

/**
 * Decrypt AES-256-GCM evidence payload back into original file bytes.
 * Throws automatically if the key is wrong or if ciphertext, IV, or auth tag was altered.
 */
export function decryptEvidenceBuffer(payload: {
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}): Buffer {
  const key = getEvidenceKey();
  const iv = Buffer.from(payload.ivBase64, 'base64');
  const authTag = Buffer.from(payload.authTagBase64, 'base64');
  const ciphertext = Buffer.from(payload.ciphertextBase64, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Deterministic canonical string for an audit log entry.
 * Hashing this exact format ensures verification reproduces the exact digest.
 */
export function computeAuditEntryHash(input: {
  seq: number;
  timestamp: string;
  action: string;
  actorUsername: string;
  actorRole: string;
  targetType: string;
  targetId: string;
  details: string;
  prevHash: string;
}): string {
  const canonicalPayload = JSON.stringify({
    seq: input.seq,
    timestamp: input.timestamp,
    action: input.action,
    actorUsername: input.actorUsername,
    actorRole: input.actorRole,
    targetType: input.targetType,
    targetId: input.targetId,
    details: input.details,
    prevHash: input.prevHash,
  });
  return sha256Hex(canonicalPayload);
}

/** Constant-time string comparison to avoid timing side-channels. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// ------------------------------------------------------------------
// Phase 5: Ed25519 Report Signing & Verification (server-side only)
// ------------------------------------------------------------------

/** RFC 8410 ASN.1 PKCS#8 header wrapping a raw 32-byte Ed25519 private seed. */
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
export const ED25519_SIGNATURE_LENGTH_BYTES = 64;

/**
 * Parse REPORT_SIGNING_KEY from process.env into an Ed25519 KeyObject.
 * Supports:
 *  - PKCS#8 PEM (with literal newlines or escaped "\\n" sequences)
 *  - Base64-encoded PKCS#8 PEM or DER
 *  - 64-character hex string (raw 32-byte Ed25519 private seed)
 * Never logs, prints, or returns the private key material.
 */
function parseReportPrivateKey(raw: string | undefined): crypto.KeyObject | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip accidental surrounding quotes from secret panels.
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Convert escaped "\n" sequences (common in single-line env vars) to real newlines.
  const normalizedPem = cleaned.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').trim();

  const candidates: Array<() => crypto.KeyObject> = [];

  if (normalizedPem.includes('BEGIN PRIVATE KEY')) {
    candidates.push(() =>
      crypto.createPrivateKey({ key: normalizedPem, format: 'pem', type: 'pkcs8' })
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    candidates.push(() => {
      const der = Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(cleaned, 'hex')]);
      return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    });
  }

  // Attempt base64-encoded PKCS#8 PEM or DER (strip whitespace first).
  const compact = cleaned.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]+$/.test(compact) && compact.length >= 44) {
    const decoded = Buffer.from(compact, 'base64');
    const decodedText = decoded.toString('utf8').trim();
    if (decodedText.includes('BEGIN PRIVATE KEY')) {
      candidates.push(() =>
        crypto.createPrivateKey({ key: decodedText, format: 'pem', type: 'pkcs8' })
      );
    }
    candidates.push(() =>
      crypto.createPrivateKey({ key: decoded, format: 'der', type: 'pkcs8' })
    );
  }

  for (const build of candidates) {
    try {
      const keyObj = build();
      if (keyObj.type === 'private' && keyObj.asymmetricKeyType === 'ed25519') {
        return keyObj;
      }
    } catch {
      // Try next supported representation without logging sensitive input.
    }
  }

  return null;
}

/** Check whether a valid Ed25519 REPORT_SIGNING_KEY secret is configured on the server. */
export function isReportSigningKeyConfigured(): boolean {
  return parseReportPrivateKey(process.env.REPORT_SIGNING_KEY) !== null;
}

function getReportPrivateKey(): crypto.KeyObject {
  const key = parseReportPrivateKey(process.env.REPORT_SIGNING_KEY);
  if (!key) {
    throw new Error(
      'REPORT_SIGNING_KEY secret is missing or is not a valid Ed25519 private key.'
    );
  }
  return key;
}

export interface ReportPublicKeyInfo {
  algorithm: 'Ed25519';
  fingerprint: string;
  publicKeyPem: string;
}

/** Derive the public key and SHA-256 SPKI fingerprint from REPORT_SIGNING_KEY (safe to expose). */
export function getReportPublicKeyInfo(): ReportPublicKeyInfo {
  const privateKey = getReportPrivateKey();
  const publicKey = crypto.createPublicKey(privateKey);
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  return {
    algorithm: 'Ed25519',
    fingerprint: sha256Hex(spkiDer),
    publicKeyPem,
  };
}

/** Sign the exact PDF byte buffer using Ed25519 and return the 64-byte raw detached signature. */
export function signReportBuffer(pdfBuffer: Buffer): {
  signature: Buffer;
  publicKeyInfo: ReportPublicKeyInfo;
} {
  const privateKey = getReportPrivateKey();
  const signature = crypto.sign(null, pdfBuffer, privateKey);
  const publicKey = crypto.createPublicKey(privateKey);
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();

  return {
    signature,
    publicKeyInfo: {
      algorithm: 'Ed25519',
      fingerprint: sha256Hex(spkiDer),
      publicKeyPem,
    },
  };
}

/** Verify a detached 64-byte Ed25519 signature against the exact uploaded PDF bytes. */
export function verifyReportSignature(
  pdfBuffer: Buffer,
  signatureBuffer: Buffer
): {
  valid: boolean;
  reason?: string;
  publicKeyInfo: ReportPublicKeyInfo;
} {
  const privateKey = getReportPrivateKey();
  const publicKey = crypto.createPublicKey(privateKey);
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const publicKeyInfo: ReportPublicKeyInfo = {
    algorithm: 'Ed25519',
    fingerprint: sha256Hex(spkiDer),
    publicKeyPem,
  };

  if (signatureBuffer.length !== ED25519_SIGNATURE_LENGTH_BYTES) {
    return {
      valid: false,
      reason: `Signature file must be exactly ${ED25519_SIGNATURE_LENGTH_BYTES} bytes (received ${signatureBuffer.length} bytes).`,
      publicKeyInfo,
    };
  }

  const valid = crypto.verify(null, pdfBuffer, publicKey, signatureBuffer);
  return {
    valid,
    reason: valid
      ? undefined
      : 'Cryptographic signature does not match the uploaded PDF bytes under this server’s Ed25519 public key.',
    publicKeyInfo,
  };
}

