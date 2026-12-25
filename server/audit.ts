/**
 * ForensicChain - Append-only hash-chained Audit Log (server-side only).
 *
 * Each audit entry links cryptographically to the entry before it:
 *   entryHash = SHA-256(JSON({ seq, timestamp, action, actorUsername, actorRole,
 *                              targetType, targetId, details, prevHash }))
 *
 * If ANY historical entry is edited, reordered, or deleted directly in MongoDB,
 * verifyAuditChain() detects and reports the exact sequence number where the chain breaks.
 */

import { computeAuditEntryHash, GENESIS_HASH, safeEqualHex } from './cryptoUtils.ts';
import { collections, type AuditAction, type AuditLogDoc } from './db.ts';

/** Simple async mutex so concurrent requests append strictly sequential entries. */
let writeQueue: Promise<unknown> = Promise.resolve();

export interface NewAuditEntry {
  action: AuditAction;
  actorUsername: string;
  actorRole: string;
  targetType: 'auth' | 'case' | 'evidence';
  targetId: string;
  details: string;
}

/** Append an immutable audit log entry linked to the previous entry's hash. */
export function appendAuditLog(entry: NewAuditEntry): Promise<AuditLogDoc> {
  const run = async (): Promise<AuditLogDoc> => {
    const { auditLogs } = await collections();

    // Fetch the most recent entry (highest seq) to link prevHash.
    const latest = await auditLogs.find().sort({ seq: -1 }).limit(1).next();
    const seq = latest ? latest.seq + 1 : 1;
    const prevHash = latest ? latest.entryHash : GENESIS_HASH;
    const timestamp = new Date().toISOString();

    const payload = {
      seq,
      timestamp,
      action: entry.action,
      actorUsername: entry.actorUsername,
      actorRole: entry.actorRole,
      targetType: entry.targetType,
      targetId: entry.targetId,
      details: entry.details,
      prevHash,
    };

    const entryHash = computeAuditEntryHash(payload);
    const doc: AuditLogDoc = { ...payload, entryHash };

    await auditLogs.insertOne(doc);
    return doc;
  };

  const result = writeQueue.then(run, run);
  // Keep the queue alive even if an earlier write fails.
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export interface BrokenLinkInfo {
  seq: number;
  expectedSeq: number;
  reason: string;
  expectedPrevHash: string;
  actualPrevHash: string;
  expectedEntryHash: string;
  actualEntryHash: string;
}

export interface ChainVerificationResult {
  valid: boolean;
  totalEntries: number;
  verifiedAt: string;
  brokenAt: BrokenLinkInfo | null;
}

/**
 * Walk every audit log entry from sequence 1 to N and recompute both:
 *   1. Link continuity (entry.seq === expectedSeq && entry.prevHash === previous.entryHash)
 *   2. Entry integrity (SHA-256 of entry fields === stored entry.entryHash)
 */
export async function verifyAuditChain(): Promise<ChainVerificationResult> {
  const { auditLogs } = await collections();
  const entries = await auditLogs.find().sort({ seq: 1 }).toArray();
  const verifiedAt = new Date().toISOString();

  let expectedPrevHash = GENESIS_HASH;
  let expectedSeq = 1;

  for (const entry of entries) {
    const recomputedHash = computeAuditEntryHash({
      seq: entry.seq,
      timestamp: entry.timestamp,
      action: entry.action,
      actorUsername: entry.actorUsername,
      actorRole: entry.actorRole,
      targetType: entry.targetType,
      targetId: entry.targetId,
      details: entry.details,
      prevHash: entry.prevHash,
    });

    if (entry.seq !== expectedSeq) {
      return {
        valid: false,
        totalEntries: entries.length,
        verifiedAt,
        brokenAt: {
          seq: entry.seq,
          expectedSeq,
          reason: `Sequence gap detected: expected entry #${expectedSeq} but found #${entry.seq} (possible deletion or reordering).`,
          expectedPrevHash,
          actualPrevHash: entry.prevHash,
          expectedEntryHash: recomputedHash,
          actualEntryHash: entry.entryHash,
        },
      };
    }

    if (!safeEqualHex(entry.prevHash, expectedPrevHash)) {
      return {
        valid: false,
        totalEntries: entries.length,
        verifiedAt,
        brokenAt: {
          seq: entry.seq,
          expectedSeq,
          reason: `Previous hash mismatch at entry #${entry.seq} (chain link broken).`,
          expectedPrevHash,
          actualPrevHash: entry.prevHash,
          expectedEntryHash: recomputedHash,
          actualEntryHash: entry.entryHash,
        },
      };
    }

    if (!safeEqualHex(entry.entryHash, recomputedHash)) {
      return {
        valid: false,
        totalEntries: entries.length,
        verifiedAt,
        brokenAt: {
          seq: entry.seq,
          expectedSeq,
          reason: `Entry hash mismatch at entry #${entry.seq} (entry contents were altered).`,
          expectedPrevHash,
          actualPrevHash: entry.prevHash,
          expectedEntryHash: recomputedHash,
          actualEntryHash: entry.entryHash,
        },
      };
    }

    expectedPrevHash = entry.entryHash;
    expectedSeq += 1;
  }

  return {
    valid: true,
    totalEntries: entries.length,
    verifiedAt,
    brokenAt: null,
  };
}
