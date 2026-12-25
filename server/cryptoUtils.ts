/**
 * ForensicChain - Cryptographic helper utilities (server-side only).
 * Used for SHA-256 evidence hashing, audit log hash chaining,
 * and session token generation/hashing.
 */

import crypto from 'node:crypto';

/** Constant-size genesis hash used as prevHash for audit log entry #1. */
export const GENESIS_HASH = '0'.repeat(64);

/** Compute a lowercase hex SHA-256 digest of a Buffer or UTF-8 string. */
export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Generate a cryptographically random opaque session token (64 hex chars). */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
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
