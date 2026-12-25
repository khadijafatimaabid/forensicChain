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
