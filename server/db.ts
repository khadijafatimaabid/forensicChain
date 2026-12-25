/**
 * ForensicChain - MongoDB Atlas connection & collection access (server-side only).
 * Reads MONGODB_URI exclusively from process.env. Never hardcode connection strings.
 */

import bcrypt from 'bcryptjs';
import { MongoClient, type Collection, type Db, type ObjectId } from 'mongodb';

export type UserRole = 'admin' | 'officer';
export type UserStatus = 'pending' | 'active';

export interface UserDoc {
  _id?: ObjectId;
  username: string;
  displayName: string;
  badgeNumber: string;
  role: UserRole;
  /** Newly registered officers start 'pending' and cannot sign in until activated by admin. */
  status?: UserStatus;
  passwordHash: string;
  createdAt: string;
  activatedAt?: string | null;
  activatedByUsername?: string | null;
}

export interface SessionDoc {
  _id?: ObjectId;
  tokenHash: string;
  userId: string;
  username: string;
  displayName: string;
  badgeNumber: string;
  role: UserRole;
  createdAt: Date;
  expiresAt: Date;
}

export type CaseStatus = 'Open' | 'Under Review' | 'Closed';

export interface CaseDoc {
  _id?: ObjectId;
  caseNumber: string;
  title: string;
  description: string;
  status: CaseStatus;
  incidentDate: string;
  /** Username of the officer/user who owns this case (defaults to createdByUsername for legacy cases). */
  ownerUsername?: string;
  createdByUsername: string;
  createdByName: string;
  createdAt: string;
}

export interface EvidenceDoc {
  _id?: ObjectId;
  caseId: string;
  caseNumber: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Legacy (pre-Phase 2) unencrypted file bytes stored as base64. */
  dataBase64?: string;
  /** Phase 2 AES-256-GCM encrypted file payload fields. */
  isEncrypted?: boolean;
  encryptionAlg?: string;
  ivBase64?: string;
  authTagBase64?: string;
  ciphertextBase64?: string;
  /** Original SHA-256 hash of the plaintext file recorded at upload time. Never modified after upload. */
  sha256Hash: string;
  uploadedByUsername: string;
  uploadedByName: string;
  uploadedAt: string;
  lastVerifiedAt: string | null;
  lastVerifyStatus: 'MATCH' | 'TAMPERED' | null;
  tamperedCount: number;
}

export type AccessRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AccessRequestDoc {
  _id?: ObjectId;
  evidenceId: string;
  caseId: string;
  caseNumber: string;
  fileName: string;
  requestedByUsername: string;
  requestedByName: string;
  requestedByRole: UserRole;
  reason: string;
  status: AccessRequestStatus;
  requestedAt: string;
  reviewedByUsername: string | null;
  reviewedByName: string | null;
  reviewedByRole: UserRole | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  /** ISO expiry timestamp set to reviewedAt + 15 minutes when APPROVED. */
  expiresAt: string | null;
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

export interface AuditLogDoc {
  _id?: ObjectId;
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

const DB_NAME = (process.env.MONGODB_DB_NAME || 'forensicchain').trim() || 'forensicchain';

let clientPromise: Promise<MongoClient> | null = null;
let initializedDb: Db | null = null;
let seedPromise: Promise<void> | null = null;

/** Check whether MONGODB_URI secret has been provided to the server environment. */
export function isMongoConfigured(): boolean {
  const uri = process.env.MONGODB_URI?.trim();
  return Boolean(uri && (uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://')));
}

/**
 * Return the connected MongoDB Database instance.
 * Creates indexes and seeds demo accounts once on initial connection.
 */
export async function getDb(): Promise<Db> {
  if (!isMongoConfigured()) {
    throw new Error('MONGODB_URI is not configured on the server.');
  }

  if (initializedDb) {
    return initializedDb;
  }

  if (!clientPromise) {
    const uri = process.env.MONGODB_URI!.trim();
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
    });
    clientPromise = client.connect().catch((err) => {
      // Reset promise so a subsequent request can retry after config/network fixes.
      clientPromise = null;
      throw err;
    });
  }

  const client = await clientPromise;
  const db = client.db(DB_NAME);

  if (!seedPromise) {
    seedPromise = initializeSchemaAndSeed(db).catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  await seedPromise;

  initializedDb = db;
  return db;
}

/** Create unique/query indexes and seed the 3 demo accounts if users is empty. */
async function initializeSchemaAndSeed(db: Db): Promise<void> {
  const users = db.collection<UserDoc>('users');
  const sessions = db.collection<SessionDoc>('sessions');
  const cases = db.collection<CaseDoc>('cases');
  const evidence = db.collection<EvidenceDoc>('evidence');
  const auditLogs = db.collection<AuditLogDoc>('audit_logs');
  const accessRequests = db.collection<AccessRequestDoc>('access_requests');

  await Promise.all([
    users.createIndex({ username: 1 }, { unique: true }),
    sessions.createIndex({ tokenHash: 1 }, { unique: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    cases.createIndex({ caseNumber: 1 }, { unique: true }),
    cases.createIndex({ ownerUsername: 1, createdAt: -1 }),
    cases.createIndex({ createdAt: -1 }),
    evidence.createIndex({ caseId: 1, uploadedAt: -1 }),
    auditLogs.createIndex({ seq: 1 }, { unique: true }),
    accessRequests.createIndex({ evidenceId: 1, requestedByUsername: 1, status: 1 }),
    accessRequests.createIndex({ requestedAt: -1 }),
  ]);

  const existingCount = await users.countDocuments();
  if (existingCount === 0) {
    const now = new Date().toISOString();
    // Passwords can be overridden via server Secrets; demo values are hashed immediately with bcrypt (cost 12).
    const demoUsers: Array<{
      username: string;
      displayName: string;
      badgeNumber: string;
      role: UserRole;
      password: string;
    }> = [
      {
        username: 'admin',
        displayName: 'Admin',
        badgeNumber: 'ADM-001',
        role: 'admin',
        password: process.env.DEMO_ADMIN_PASSWORD || 'FC-Admin#2026!',
      },
      {
        username: 'officer.sara',
        displayName: 'Sara Malik',
        badgeNumber: 'OFC-104',
        role: 'officer',
        password: process.env.DEMO_OFFICER1_PASSWORD || 'FC-Sara#2026!',
      },
      {
        username: 'officer.omar',
        displayName: 'Omar Farooq',
        badgeNumber: 'OFC-108',
        role: 'officer',
        password: process.env.DEMO_OFFICER2_PASSWORD || 'FC-Omar#2026!',
      },
    ];

    const docs: UserDoc[] = await Promise.all(
      demoUsers.map(async (u) => ({
        username: u.username,
        displayName: u.displayName,
        badgeNumber: u.badgeNumber,
        role: u.role,
        status: 'active',
        passwordHash: await bcrypt.hash(u.password, 12),
        createdAt: now,
        activatedAt: now,
        activatedByUsername: 'system',
      }))
    );

    await users.insertMany(docs, { ordered: false }).catch(() => {
      // Ignore duplicate key race if two requests hit startup concurrently.
    });
  }

  // Idempotent migrations (NEVER touch audit_logs so the SHA-256 hash chain stays intact):
  // 1. Ensure existing cases have ownerUsername set to their original creator.
  // 2. Rename any stored "Dr. Nadia Rahman" display name to "Admin".
  await Promise.all([
    cases.updateMany(
      { $or: [{ ownerUsername: { $exists: false } }, { ownerUsername: { $type: 'null' } }, { ownerUsername: '' }] },
      [{ $set: { ownerUsername: '$createdByUsername' } }]
    ),
    users.updateMany(
      { $or: [{ username: 'admin', displayName: { $ne: 'Admin' } }, { displayName: 'Dr. Nadia Rahman' }] },
      { $set: { displayName: 'Admin' } }
    ),
    sessions.updateMany(
      { $or: [{ username: 'admin', displayName: { $ne: 'Admin' } }, { displayName: 'Dr. Nadia Rahman' }] },
      { $set: { displayName: 'Admin' } }
    ),
    cases.updateMany(
      { createdByName: 'Dr. Nadia Rahman' },
      { $set: { createdByName: 'Admin' } }
    ),
    evidence.updateMany(
      { uploadedByName: 'Dr. Nadia Rahman' },
      { $set: { uploadedByName: 'Admin' } }
    ),
    accessRequests.updateMany(
      { reviewedByName: 'Dr. Nadia Rahman' },
      { $set: { reviewedByName: 'Admin' } }
    ),
    accessRequests.updateMany(
      { requestedByName: 'Dr. Nadia Rahman' },
      { $set: { requestedByName: 'Admin' } }
    ),
  ]);
}

export async function collections() {
  const db = await getDb();
  return {
    users: db.collection<UserDoc>('users') as Collection<UserDoc>,
    sessions: db.collection<SessionDoc>('sessions') as Collection<SessionDoc>,
    cases: db.collection<CaseDoc>('cases') as Collection<CaseDoc>,
    evidence: db.collection<EvidenceDoc>('evidence') as Collection<EvidenceDoc>,
    auditLogs: db.collection<AuditLogDoc>('audit_logs') as Collection<AuditLogDoc>,
    accessRequests: db.collection<AccessRequestDoc>('access_requests') as Collection<AccessRequestDoc>,
  };
}
