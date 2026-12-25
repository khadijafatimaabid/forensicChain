/**
 * ForensicChain - Node.js / Express Backend Server (Phase 1)
 *
 * Security design:
 *  - All MongoDB Atlas access lives exclusively on this server (MONGODB_URI secret).
 *  - Passwords are stored and verified using bcrypt (cost 12).
 *  - Sessions use random opaque Bearer tokens stored hashed (SHA-256) in MongoDB.
 *  - File uploads are capped at 500 KB, stored in MongoDB, and hashed with SHA-256 server-side.
 *  - Every protected endpoint validates authentication and role permissions on the server.
 *  - Audit logs are strictly append-only (no update/delete routes exist).
 */

import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { appendAuditLog, verifyAuditChain } from './server/audit.ts';
import {
  decryptEvidenceBuffer,
  encryptEvidenceBuffer,
  generateSessionToken,
  getReportPublicKeyInfo,
  isEvidenceKeyConfigured,
  isReportSigningKeyConfigured,
  safeEqualHex,
  sha256Hex,
  signReportBuffer,
  verifyReportSignature,
} from './server/cryptoUtils.ts';
import { extractEvidenceMetadata } from './server/metadata.ts';
import { generateCaseReportPdf } from './server/reportPdf.ts';
import {
  collections,
  getDb,
  isMongoConfigured,
  type AccessRequestDoc,
  type CaseDoc,
  type CaseStatus,
  type EvidenceDoc,
  type SessionDoc,
} from './server/db.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_SIZE_BYTES = 500 * 1024; // 500 KB strict limit
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // 12 hours
const APPROVAL_DURATION_MS = 15 * 60 * 1000; // 15-minute dual-approval window
const VALID_CASE_STATUSES: CaseStatus[] = ['Open', 'Under Review', 'Closed'];

// Attach authenticated session to Express Request objects.
interface AuthenticatedRequest extends Request {
  session?: SessionDoc;
}

// Configure multer in memory storage so uploaded bytes never touch the local disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

// Separate in-memory multer parser for Phase 5 report verification (PDF + .sig).
const MAX_REPORT_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_SIG_FILE_BYTES = 4 * 1024; // 4 KB cap (Ed25519 raw signature is exactly 64 bytes)
const reportVerifyUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_REPORT_PDF_BYTES,
    files: 2,
  },
});

/** Sanitize a filename before sending it in Content-Disposition header. */
function safeDownloadName(rawName: string): string {
  const base = path.basename(rawName).replace(/[\r\n"\\/:*?<>|]/g, '_').trim();
  return base.slice(0, 180) || 'evidence.bin';
}

/** Validate a non-empty string input with strict length bounds (blocks NoSQL object injection). */
function readStringField(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

/** Guard route handler when MONGODB_URI is missing so the user receives a clear message. */
function requireMongo(_req: Request, res: Response, next: NextFunction): void {
  if (!isMongoConfigured()) {
    res.status(503).json({
      error: 'MongoDB Atlas is not configured yet. Add the MONGODB_URI secret in Settings -> Secrets and restart the server.',
      code: 'MONGODB_NOT_CONFIGURED',
    });
    return;
  }
  next();
}

/** Authenticate incoming Bearer token against hashed session records in MongoDB. */
async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length > 256) {
      res.status(401).json({ error: 'Invalid session token.' });
      return;
    }

    const tokenHash = sha256Hex(token);
    const { sessions } = await collections();
    const session = await sessions.findOne({ tokenHash });

    if (!session || session.expiresAt.getTime() <= Date.now()) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    req.session = session;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Unable to verify session.' });
  }
}

/** Restrict a route to users with the admin role. */
function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.session || req.session.role !== 'admin') {
    res.status(403).json({ error: 'Admin permission is required for this action.' });
    return;
  }
  next();
}

/** Replace legacy admin full name strictly on serialized display outputs (never modifies audit_logs). */
function normalizeAdminDisplay(text: string): string {
  return text.replace(/Dr\.?\s+Nadia\s+Rahman/gi, 'Admin');
}

/** Determine whether a session user owns a case (admins may inspect all cases). */
function canAccessCase(caseDoc: CaseDoc, session: SessionDoc): boolean {
  if (session.role === 'admin') return true;
  const owner = caseDoc.ownerUsername || caseDoc.createdByUsername;
  return owner === session.username;
}

/**
 * Enforce case ownership for officers. Returns 404 (not 403) so cross-user case IDs
 * cannot be probed, and writes an ACCESS_DENIED entry to the audit log.
 */
async function ensureCaseAccessOr404(
  caseDoc: CaseDoc,
  session: SessionDoc,
  res: Response,
  actionLabel: string
): Promise<boolean> {
  if (canAccessCase(caseDoc, session)) return true;
  await appendAuditLog({
    action: 'ACCESS_DENIED',
    actorUsername: session.username,
    actorRole: session.role,
    targetType: 'case',
    targetId: caseDoc.caseNumber,
    details: `Blocked ${actionLabel}: officer does not own this case.`,
  }).catch(() => {});
  res.status(404).json({ error: 'Case not found.' });
  return false;
}

/**
 * Enforce parent-case ownership for evidence routes. Returns 404 and logs ACCESS_DENIED
 * if the requesting officer does not own the parent case.
 */
async function ensureEvidenceOwnershipOr404(
  item: Pick<EvidenceDoc, 'caseId' | 'caseNumber' | 'fileName'>,
  session: SessionDoc,
  res: Response,
  actionLabel: string
): Promise<boolean> {
  if (session.role === 'admin') return true;
  if (!ObjectId.isValid(item.caseId)) {
    res.status(404).json({ error: 'Evidence item not found.' });
    return false;
  }
  const { cases } = await collections();
  const parentCase = await cases.findOne({ _id: new ObjectId(item.caseId) });
  if (!parentCase || !canAccessCase(parentCase, session)) {
    await appendAuditLog({
      action: 'ACCESS_DENIED',
      actorUsername: session.username,
      actorRole: session.role,
      targetType: 'evidence',
      targetId: `${item.caseNumber}/${item.fileName}`,
      details: `Blocked ${actionLabel}: officer does not own this case.`,
    }).catch(() => {});
    res.status(404).json({ error: 'Evidence item not found.' });
    return false;
  }
  return true;
}

/** Compute effective status and remaining seconds for an access request using server time. */
function serializeAccessRequest(doc: AccessRequestDoc, nowMs = Date.now()) {
  let effectiveStatus: 'PENDING' | 'APPROVED' | 'EXPIRED' | 'REJECTED' = doc.status;
  let remainingSeconds = 0;

  if (doc.status === 'APPROVED' && doc.expiresAt) {
    const expiresMs = new Date(doc.expiresAt).getTime();
    if (expiresMs <= nowMs) {
      effectiveStatus = 'EXPIRED';
    } else {
      remainingSeconds = Math.ceil((expiresMs - nowMs) / 1000);
    }
  }

  return {
    id: doc._id!.toHexString(),
    evidenceId: doc.evidenceId,
    caseId: doc.caseId,
    caseNumber: doc.caseNumber,
    fileName: doc.fileName,
    requestedByUsername: doc.requestedByUsername,
    requestedByName: normalizeAdminDisplay(doc.requestedByName),
    requestedByRole: doc.requestedByRole,
    reason: doc.reason,
    status: doc.status,
    effectiveStatus,
    requestedAt: doc.requestedAt,
    reviewedByUsername: doc.reviewedByUsername,
    reviewedByName: doc.reviewedByName ? normalizeAdminDisplay(doc.reviewedByName) : null,
    reviewedByRole: doc.reviewedByRole,
    reviewNote: doc.reviewNote,
    reviewedAt: doc.reviewedAt,
    expiresAt: doc.expiresAt,
    remainingSeconds,
  };
}

/** Find an active (approved and not expired) admin approval for a user + evidence item. */
async function findActiveApproval(
  evidenceId: string,
  username: string
): Promise<AccessRequestDoc | null> {
  const { accessRequests } = await collections();
  const nowIso = new Date().toISOString();
  return accessRequests.findOne(
    {
      evidenceId,
      requestedByUsername: username,
      status: 'APPROVED',
      expiresAt: { $gt: nowIso },
    },
    { sort: { reviewedAt: -1 } }
  );
}

/** Decrypt AES-256-GCM evidence bytes (or return legacy plaintext bytes). */
function readEvidencePlaintext(
  item: EvidenceDoc
): { buffer: Buffer } | { status: number; error: string; code?: string } {
  if (item.isEncrypted) {
    if (!isEvidenceKeyConfigured()) {
      return {
        status: 503,
        error:
          'EVIDENCE_KEY secret is missing or invalid. Add the key in Settings -> Secrets to decrypt this file.',
        code: 'EVIDENCE_KEY_MISSING',
      };
    }
    if (!item.ciphertextBase64 || !item.ivBase64 || !item.authTagBase64) {
      return { status: 500, error: 'Encrypted evidence record is incomplete.' };
    }
    try {
      const buffer = decryptEvidenceBuffer({
        ivBase64: item.ivBase64,
        authTagBase64: item.authTagBase64,
        ciphertextBase64: item.ciphertextBase64,
      });
      return { buffer };
    } catch {
      return {
        status: 409,
        error:
          'AES-256-GCM decryption failed: stored ciphertext or authentication tag was altered, or EVIDENCE_KEY does not match.',
      };
    }
  }
  return { buffer: Buffer.from(item.dataBase64 || '', 'base64') };
}

/** Allow safe in-app plain-text preview only for non-executable text MIME types. */
function isPreviewableTextMime(mimeType: string, fileName: string): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith('text/plain') ||
    lowerMime.startsWith('text/csv') ||
    lowerMime.startsWith('text/log') ||
    lowerMime === 'application/json' ||
    lowerMime === 'application/xml' ||
    lowerMime === 'text/xml'
  ) {
    return true;
  }
  return /\.(txt|log|csv|json|xml|md)$/i.test(fileName);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Baseline security headers (avoid X-Frame-Options because AI Studio renders in an iframe).
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.json({ limit: '100kb' }));

  // ------------------------------------------------------------------
  // 1. Database readiness check (never leaks secrets or URI)
  // ------------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    const encryptionConfigured = isEvidenceKeyConfigured();
    const signingConfigured = isReportSigningKeyConfigured();
    if (!isMongoConfigured()) {
      res.json({ configured: false, connected: false, encryptionConfigured, signingConfigured });
      return;
    }
    try {
      const db = await getDb();
      await db.command({ ping: 1 });
      res.json({ configured: true, connected: true, encryptionConfigured, signingConfigured });
    } catch (err) {
      console.error('MongoDB health ping failed:', err instanceof Error ? err.message : err);
      res.status(503).json({
        configured: true,
        connected: false,
        encryptionConfigured,
        signingConfigured,
        error: 'Unable to reach MongoDB Atlas. Check MONGODB_URI and Atlas Network Access rules.',
      });
    }
  });

  // ------------------------------------------------------------------
  // 2. Authentication (bcrypt passwords + opaque MongoDB sessions)
  // ------------------------------------------------------------------
  app.post('/api/auth/login', requireMongo, async (req, res) => {
    try {
      const usernameRaw = readStringField(req.body?.username, 64);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!usernameRaw || !password || password.length > 200) {
        res.status(400).json({ error: 'Enter both username and password.' });
        return;
      }

      const username = usernameRaw.toLowerCase();
      const { users, sessions } = await collections();
      const user = await users.findOne({ username });

      const validPassword = user ? await bcrypt.compare(password, user.passwordHash) : false;

      if (!user || !validPassword) {
        await appendAuditLog({
          action: 'LOGIN_FAILED',
          actorUsername: username,
          actorRole: 'unknown',
          targetType: 'auth',
          targetId: username,
          details: 'Invalid username or password attempt.',
        });
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      // Newly registered accounts remain pending until an administrator activates them.
      if (user.status === 'pending') {
        await appendAuditLog({
          action: 'ACCESS_DENIED',
          actorUsername: user.username,
          actorRole: user.role,
          targetType: 'auth',
          targetId: user.username,
          details: 'Blocked sign-in attempt: account is pending admin activation.',
        });
        res.status(403).json({
          error:
            'Your account is pending admin activation. Please wait for an administrator to activate it.',
          code: 'ACCOUNT_PENDING',
        });
        return;
      }

      const rawToken = generateSessionToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);

      await sessions.insertOne({
        tokenHash: sha256Hex(rawToken),
        userId: user._id!.toHexString(),
        username: user.username,
        displayName: user.displayName,
        badgeNumber: user.badgeNumber,
        role: user.role,
        createdAt: now,
        expiresAt,
      });

      await appendAuditLog({
        action: 'LOGIN_SUCCESS',
        actorUsername: user.username,
        actorRole: user.role,
        targetType: 'auth',
        targetId: user.username,
        details: `${user.displayName} (${user.badgeNumber}) signed in.`,
      });

      res.json({
        token: rawToken,
        user: {
          username: user.username,
          displayName: user.displayName,
          badgeNumber: user.badgeNumber,
          role: user.role,
        },
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Sign-in failed on the server.' });
    }
  });

  app.get('/api/auth/me', requireMongo, requireAuth, (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    res.json({
      user: {
        username: s.username,
        displayName: s.displayName,
        badgeNumber: s.badgeNumber,
        role: s.role,
      },
    });
  });

  app.post('/api/auth/logout', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const s = req.session!;
      const { sessions } = await collections();
      await sessions.deleteOne({ tokenHash: s.tokenHash });

      await appendAuditLog({
        action: 'LOGOUT',
        actorUsername: s.username,
        actorRole: s.role,
        targetType: 'auth',
        targetId: s.username,
        details: `${s.displayName} signed out.`,
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('Logout error:', err);
      res.status(500).json({ error: 'Sign-out failed.' });
    }
  });

  // Public officer self-registration. Role is ALWAYS 'officer' and status starts 'pending'.
  app.post('/api/auth/register', requireMongo, async (req, res) => {
    try {
      const fullName = readStringField(req.body?.fullName, 100);
      const usernameRaw = readStringField(req.body?.username, 40);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const confirmPassword =
        typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

      if (!fullName || fullName.length < 2) {
        res.status(400).json({ error: 'Enter your full name (2–100 characters).' });
        return;
      }

      if (!usernameRaw) {
        res.status(400).json({ error: 'Enter a valid username (3–40 characters).' });
        return;
      }

      const username = usernameRaw.toLowerCase();
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
        res.status(400).json({
          error:
            'Username must be 3–40 characters and contain only letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }

      if (password.length < 8 || password.length > 200) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      if (password !== confirmPassword) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }

      const { users } = await collections();
      const existing = await users.findOne({ username });
      if (existing) {
        await appendAuditLog({
          action: 'ACCESS_DENIED',
          actorUsername: username,
          actorRole: 'anonymous',
          targetType: 'auth',
          targetId: username,
          details: 'Rejected registration attempt: username is already taken.',
        });
        res.status(409).json({ error: 'That username is already registered.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 12);
      const now = new Date().toISOString();
      const badgeNumber = `OFC-${crypto.randomInt(1000, 9999)}`;

      // Explicitly ignore any role or status submitted by the browser.
      await users.insertOne({
        username,
        displayName: fullName,
        badgeNumber,
        role: 'officer',
        status: 'pending',
        passwordHash,
        createdAt: now,
        activatedAt: null,
        activatedByUsername: null,
      });

      await appendAuditLog({
        action: 'USER_REGISTERED',
        actorUsername: username,
        actorRole: 'officer',
        targetType: 'auth',
        targetId: username,
        details: `Registered new officer account "${fullName}" (${badgeNumber}) with status pending admin activation.`,
      });

      res.status(201).json({
        ok: true,
        message:
          'Registration submitted. Your account is pending admin activation and cannot sign in yet.',
      });
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: number }).code === 11000
      ) {
        res.status(409).json({ error: 'That username is already registered.' });
        return;
      }
      console.error('Register error:', err);
      res.status(500).json({ error: 'Registration failed on the server.' });
    }
  });

  // ------------------------------------------------------------------
  // 2b. Admin-only User Account Management (list & activate pending officers)
  // ------------------------------------------------------------------
  app.get('/api/users', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    if (s.role !== 'admin') {
      await appendAuditLog({
        action: 'ACCESS_DENIED',
        actorUsername: s.username,
        actorRole: s.role,
        targetType: 'auth',
        targetId: 'users',
        details: 'Blocked non-admin attempt to view user accounts.',
      }).catch(() => {});
      res.status(403).json({ error: 'Admin permission is required to view user accounts.' });
      return;
    }

    try {
      const { users } = await collections();
      const docs = await users
        .find({}, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray();

      const serialized = docs.map((u) => ({
        id: u._id!.toHexString(),
        username: u.username,
        displayName: u.displayName,
        badgeNumber: u.badgeNumber,
        role: u.role,
        status: (u.status === 'pending' ? 'pending' : 'active') as 'pending' | 'active',
        createdAt: u.createdAt,
        activatedAt: u.activatedAt || null,
        activatedByUsername: u.activatedByUsername || null,
      }));

      // Keep pending accounts at the top for quick admin review.
      serialized.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      res.json({ users: serialized });
    } catch (err) {
      console.error('List users error:', err);
      res.status(500).json({ error: 'Failed to load user accounts.' });
    }
  });

  app.post(
    '/api/users/:id/activate',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      const userId = req.params.id;
      if (s.role !== 'admin') {
        await appendAuditLog({
          action: 'ACCESS_DENIED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'auth',
          targetId: userId,
          details: 'Blocked non-admin attempt to activate a user account.',
        }).catch(() => {});
        res.status(403).json({ error: 'Admin permission is required to activate user accounts.' });
        return;
      }

      if (!ObjectId.isValid(userId)) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      try {
        const { users } = await collections();
        const existing = await users.findOne(
          { _id: new ObjectId(userId) },
          { projection: { passwordHash: 0 } }
        );
        if (!existing) {
          res.status(404).json({ error: 'User account not found.' });
          return;
        }
        if (existing.status !== 'pending') {
          res.status(409).json({ error: 'This account is already active.' });
          return;
        }

        const activatedAt = new Date().toISOString();
        const updated = await users.findOneAndUpdate(
          { _id: existing._id, status: 'pending' },
          {
            $set: {
              status: 'active',
              activatedAt,
              activatedByUsername: s.username,
            },
          },
          { returnDocument: 'after', projection: { passwordHash: 0 } }
        );

        if (!updated) {
          res.status(409).json({ error: 'Account is no longer pending.' });
          return;
        }

        await appendAuditLog({
          action: 'USER_ACTIVATED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'auth',
          targetId: updated.username,
          details: `Activated officer account "${updated.displayName}" (${updated.badgeNumber}).`,
        });

        res.json({
          user: {
            id: updated._id!.toHexString(),
            username: updated.username,
            displayName: updated.displayName,
            badgeNumber: updated.badgeNumber,
            role: updated.role,
            status: 'active' as const,
            createdAt: updated.createdAt,
            activatedAt: updated.activatedAt || activatedAt,
            activatedByUsername: updated.activatedByUsername || s.username,
          },
        });
      } catch (err) {
        console.error('Activate user error:', err);
        res.status(500).json({ error: 'Failed to activate user account.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 3. Cases (create, list, view detail with evidence summary)
  // ------------------------------------------------------------------
  app.get('/api/cases', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const s = req.session!;
      const { cases, evidence } = await collections();

      // Officers see only cases they own; admins see all cases.
      const caseFilter =
        s.role === 'admin'
          ? {}
          : {
              $or: [
                { ownerUsername: s.username },
                { ownerUsername: { $exists: false }, createdByUsername: s.username },
              ],
            };

      const caseList = await cases.find(caseFilter).sort({ createdAt: -1 }).limit(200).toArray();
      const caseIds = caseList.map((c) => c._id!.toHexString());

      // Count evidence items strictly for the visible cases.
      const counts = caseIds.length
        ? await evidence
            .aggregate<{ _id: string; count: number; tampered: number }>([
              { $match: { caseId: { $in: caseIds } } },
              {
                $group: {
                  _id: '$caseId',
                  count: { $sum: 1 },
                  tampered: {
                    $sum: { $cond: [{ $eq: ['$lastVerifyStatus', 'TAMPERED'] }, 1, 0] },
                  },
                },
              },
            ])
            .toArray()
        : [];

      const countMap = new Map(counts.map((c) => [c._id, c]));

      res.json({
        cases: caseList.map((c) => {
          const id = c._id!.toHexString();
          const stats = countMap.get(id);
          return {
            id,
            caseNumber: c.caseNumber,
            title: c.title,
            description: c.description,
            status: c.status,
            incidentDate: c.incidentDate,
            ownerUsername: c.ownerUsername || c.createdByUsername,
            createdByUsername: c.createdByUsername,
            createdByName: normalizeAdminDisplay(c.createdByName),
            createdAt: c.createdAt,
            evidenceCount: stats?.count ?? 0,
            tamperedCount: stats?.tampered ?? 0,
          };
        }),
      });
    } catch (err) {
      console.error('List cases error:', err);
      res.status(500).json({ error: 'Failed to load cases.' });
    }
  });

  app.post('/api/cases', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const caseNumber = readStringField(req.body?.caseNumber, 40);
      const title = readStringField(req.body?.title, 120);
      const description = readStringField(req.body?.description, 2000);
      const incidentDate = readStringField(req.body?.incidentDate, 20);
      const statusRaw = typeof req.body?.status === 'string' ? req.body.status.trim() : 'Open';

      if (!caseNumber || !/^[A-Za-z0-9_-]+$/.test(caseNumber)) {
        res.status(400).json({
          error: 'Case number is required and may only contain letters, numbers, hyphens, and underscores.',
        });
        return;
      }
      if (!title) {
        res.status(400).json({ error: 'Case title is required (max 120 characters).' });
        return;
      }
      if (!description) {
        res.status(400).json({ error: 'Case description is required (max 2000 characters).' });
        return;
      }
      if (!incidentDate || !/^\d{4}-\d{2}-\d{2}$/.test(incidentDate)) {
        res.status(400).json({ error: 'Incident date must be in YYYY-MM-DD format.' });
        return;
      }
      if (!VALID_CASE_STATUSES.includes(statusRaw as CaseStatus)) {
        res.status(400).json({ error: 'Invalid case status.' });
        return;
      }

      const { cases } = await collections();
      const s = req.session!;
      const now = new Date().toISOString();

      const duplicate = await cases.findOne({ caseNumber: caseNumber.toUpperCase() });
      if (duplicate) {
        res.status(409).json({ error: `Case number "${caseNumber.toUpperCase()}" already exists.` });
        return;
      }

      const doc = {
        caseNumber: caseNumber.toUpperCase(),
        title,
        description,
        status: statusRaw as CaseStatus,
        incidentDate,
        ownerUsername: s.username,
        createdByUsername: s.username,
        createdByName: s.displayName,
        createdAt: now,
      };

      const insertResult = await cases.insertOne(doc);
      const id = insertResult.insertedId.toHexString();

      await appendAuditLog({
        action: 'CASE_CREATED',
        actorUsername: s.username,
        actorRole: s.role,
        targetType: 'case',
        targetId: doc.caseNumber,
        details: `Created case "${doc.title}" (${doc.status}, incident date ${doc.incidentDate}).`,
      });

      res.status(201).json({
        caseItem: {
          id,
          ...doc,
          evidenceCount: 0,
          tamperedCount: 0,
        },
      });
    } catch (err) {
      console.error('Create case error:', err);
      res.status(500).json({ error: 'Failed to create case.' });
    }
  });

  app.get('/api/cases/:id', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      if (!ObjectId.isValid(id)) {
        res.status(400).json({ error: 'Invalid case ID.' });
        return;
      }

      const s = req.session!;
      const { cases, evidence, accessRequests } = await collections();
      const found = await cases.findOne({ _id: new ObjectId(id) });
      if (!found) {
        res.status(404).json({ error: 'Case not found.' });
        return;
      }

      if (!(await ensureCaseAccessOr404(found, s, res, 'case detail view'))) return;

      // Exclude raw and encrypted file bytes from the listing response to keep payloads fast.
      const evidenceDocs = await evidence
        .find(
          { caseId: id },
          {
            projection: {
              dataBase64: 0,
              ciphertextBase64: 0,
              ivBase64: 0,
              authTagBase64: 0,
            },
          }
        )
        .sort({ uploadedAt: -1 })
        .toArray();

      // Load the current user's latest access request per evidence item in this case.
      const evidenceIds = evidenceDocs.map((e) => e._id!.toHexString());
      const myRequests = evidenceIds.length
        ? await accessRequests
            .find({
              evidenceId: { $in: evidenceIds },
              requestedByUsername: s.username,
            })
            .sort({ requestedAt: -1 })
            .toArray()
        : [];

      const nowMs = Date.now();
      const accessByEvidence = new Map<string, ReturnType<typeof serializeAccessRequest>>();
      for (const reqDoc of myRequests) {
        if (!accessByEvidence.has(reqDoc.evidenceId)) {
          accessByEvidence.set(reqDoc.evidenceId, serializeAccessRequest(reqDoc, nowMs));
        }
      }

      res.json({
        caseItem: {
          id: found._id!.toHexString(),
          caseNumber: found.caseNumber,
          title: found.title,
          description: found.description,
          status: found.status,
          incidentDate: found.incidentDate,
          createdByUsername: found.createdByUsername,
          createdByName: normalizeAdminDisplay(found.createdByName),
          createdAt: found.createdAt,
        },
        evidence: evidenceDocs.map((e) => {
          const evId = e._id!.toHexString();
          const latestReq = accessByEvidence.get(evId) || null;
          return {
            id: evId,
            caseId: e.caseId,
            caseNumber: e.caseNumber,
            fileName: e.fileName,
            mimeType: e.mimeType,
            sizeBytes: e.sizeBytes,
            sha256Hash: e.sha256Hash,
            isEncrypted: Boolean(e.isEncrypted),
            encryptionAlg: e.isEncrypted ? e.encryptionAlg || 'AES-256-GCM' : null,
            uploadedByUsername: e.uploadedByUsername,
            uploadedByName: normalizeAdminDisplay(e.uploadedByName),
            uploadedAt: e.uploadedAt,
            lastVerifiedAt: e.lastVerifiedAt,
            lastVerifyStatus: e.lastVerifyStatus,
            tamperedCount: e.tamperedCount,
            myAccess: latestReq
              ? {
                  requestId: latestReq.id,
                  status: latestReq.effectiveStatus,
                  expiresAt: latestReq.expiresAt,
                  remainingSeconds: latestReq.remainingSeconds,
                  reviewNote: latestReq.reviewNote,
                  reviewedByName: latestReq.reviewedByName,
                }
              : {
                  requestId: null,
                  status: 'NONE',
                  expiresAt: null,
                  remainingSeconds: 0,
                  reviewNote: null,
                  reviewedByName: null,
                },
          };
        }),
      });
    } catch (err) {
      console.error('Get case detail error:', err);
      res.status(500).json({ error: 'Failed to load case details.' });
    }
  });

  // Case timeline assembled chronologically from the immutable audit_logs collection.
  app.get(
    '/api/cases/:id/timeline',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid case ID.' });
          return;
        }

        const s = req.session!;
        const { cases, auditLogs } = await collections();
        const found = await cases.findOne({ _id: new ObjectId(id) });
        if (!found) {
          res.status(404).json({ error: 'Case not found.' });
          return;
        }

        if (!(await ensureCaseAccessOr404(found, s, res, 'case timeline view'))) return;

        const escapedCaseNumber = found.caseNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const targetPattern = new RegExp(`^${escapedCaseNumber}(/|$)`);

        const docs = await auditLogs
          .find({ targetId: { $regex: targetPattern } })
          .sort({ seq: 1 })
          .limit(500)
          .toArray();

        res.json({
          caseNumber: found.caseNumber,
          events: docs.map((e) => ({
            id: e._id!.toHexString(),
            seq: e.seq,
            timestamp: e.timestamp,
            action: e.action,
            actorUsername: e.actorUsername,
            actorRole: e.actorRole,
            targetType: e.targetType,
            targetId: e.targetId,
            // Normalize legacy display name strictly in response output (never edits audit_logs).
            details: normalizeAdminDisplay(e.details),
            entryHash: e.entryHash,
          })),
        });
      } catch (err) {
        console.error('Get case timeline error:', err);
        res.status(500).json({ error: 'Failed to load case timeline.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 4. Evidence upload (max 500 KB), download, verify, simulate tamper
  // ------------------------------------------------------------------
  app.post(
    '/api/cases/:id/evidence',
    requireMongo,
    requireAuth,
    (req, res, next) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: 'File exceeds the 500 KB maximum size limit.',
          });
          return;
        }
        if (err) {
          res.status(400).json({ error: 'Invalid file upload request.' });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res) => {
      try {
        const caseId = req.params.id;
        if (!ObjectId.isValid(caseId)) {
          res.status(400).json({ error: 'Invalid case ID.' });
          return;
        }

        const file = req.file;
        if (!file || file.buffer.length === 0) {
          res.status(400).json({ error: 'Please select a non-empty file (up to 500 KB).' });
          return;
        }

        if (file.buffer.length > MAX_FILE_SIZE_BYTES) {
          res.status(413).json({ error: 'File exceeds the 500 KB maximum size limit.' });
          return;
        }

        const { cases, evidence } = await collections();
        const caseDoc = await cases.findOne({ _id: new ObjectId(caseId) });
        if (!caseDoc) {
          res.status(404).json({ error: 'Parent case not found.' });
          return;
        }

        const s = req.session!;
        if (!(await ensureCaseAccessOr404(caseDoc, s, res, 'evidence upload'))) return;

        if (!isEvidenceKeyConfigured()) {
          res.status(503).json({
            error:
              'EVIDENCE_KEY secret is missing or invalid. Add a 64-character hex key in Settings -> Secrets and restart the server before uploading evidence.',
            code: 'EVIDENCE_KEY_MISSING',
          });
          return;
        }

        // Hash the original plaintext bytes BEFORE encrypting for storage.
        const sha256Hash = sha256Hex(file.buffer);
        const encrypted = encryptEvidenceBuffer(file.buffer);
        const cleanName = safeDownloadName(file.originalname);
        const mimeType =
          typeof file.mimetype === 'string' && file.mimetype.length <= 120
            ? file.mimetype
            : 'application/octet-stream';
        const uploadedAt = new Date().toISOString();

        const doc = {
          caseId,
          caseNumber: caseDoc.caseNumber,
          fileName: cleanName,
          mimeType,
          sizeBytes: file.buffer.length,
          isEncrypted: true,
          encryptionAlg: encrypted.encryptionAlg,
          ivBase64: encrypted.ivBase64,
          authTagBase64: encrypted.authTagBase64,
          ciphertextBase64: encrypted.ciphertextBase64,
          sha256Hash,
          uploadedByUsername: s.username,
          uploadedByName: s.displayName,
          uploadedAt,
          lastVerifiedAt: null,
          lastVerifyStatus: null,
          tamperedCount: 0,
        };

        const insertResult = await evidence.insertOne(doc);
        const id = insertResult.insertedId.toHexString();

        await appendAuditLog({
          action: 'EVIDENCE_UPLOADED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${caseDoc.caseNumber}/${cleanName}`,
          details: `Uploaded ${cleanName} (${file.buffer.length} bytes, ${mimeType}), encrypted with ${encrypted.encryptionAlg}. SHA-256: ${sha256Hash.slice(0, 16)}...`,
        });

        res.status(201).json({
          evidenceItem: {
            id,
            caseId: doc.caseId,
            caseNumber: doc.caseNumber,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            sizeBytes: doc.sizeBytes,
            sha256Hash: doc.sha256Hash,
            isEncrypted: true,
            encryptionAlg: doc.encryptionAlg,
            uploadedByUsername: doc.uploadedByUsername,
            uploadedByName: doc.uploadedByName,
            uploadedAt: doc.uploadedAt,
            lastVerifiedAt: doc.lastVerifiedAt,
            lastVerifyStatus: doc.lastVerifyStatus,
            tamperedCount: doc.tamperedCount,
          },
        });
      } catch (err) {
        console.error('Upload evidence error:', err);
        res.status(500).json({ error: 'Failed to store evidence file.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 4b. File Content Access (strictly gated by admin 15-min approval; admins cannot access content)
  // ------------------------------------------------------------------
  app.get(
    '/api/evidence/:id/download',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const { evidence } = await collections();
        const item = await evidence.findOne({ _id: new ObjectId(id) });
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        const s = req.session!;
        if (s.role === 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details: 'Blocked download attempt: admins review requests and cannot download evidence.',
          });
          res.status(403).json({
            error: 'Admins review access requests and cannot open or download evidence.',
            code: 'ADMIN_CANNOT_ACCESS_EVIDENCE',
          });
          return;
        }

        if (!(await ensureEvidenceOwnershipOr404(item, s, res, 'evidence download'))) return;

        const approval = await findActiveApproval(id, s.username);
        if (!approval) {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details: 'Blocked download attempt: no active admin approval (valid for 15 minutes).',
          });
          res.status(403).json({
            error:
              'Active admin approval is required to download this evidence (valid for 15 minutes after approval). Submit an access request first.',
            code: 'APPROVAL_REQUIRED',
          });
          return;
        }

        const decrypted = readEvidencePlaintext(item);
        if ('error' in decrypted) {
          res.status(decrypted.status).json({
            error: decrypted.error,
            ...(decrypted.code ? { code: decrypted.code } : {}),
          });
          return;
        }

        await appendAuditLog({
          action: 'EVIDENCE_ACCESSED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: `Downloaded evidence under approval #${approval._id!.toHexString().slice(-6)} (approved by ${approval.reviewedByUsername}, expires ${approval.expiresAt}).`,
        });

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeDownloadName(item.fileName)}"`
        );
        res.setHeader('Content-Length', String(decrypted.buffer.length));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(decrypted.buffer);
      } catch (err) {
        console.error('Download evidence error:', err);
        res.status(500).json({ error: 'Failed to download evidence file.' });
      }
    }
  );

  app.get(
    '/api/evidence/:id/preview',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const { evidence } = await collections();
        const item = await evidence.findOne({ _id: new ObjectId(id) });
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        const s = req.session!;
        if (s.role === 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details: 'Blocked open/preview attempt: admins review requests and cannot open evidence.',
          });
          res.status(403).json({
            error: 'Admins review access requests and cannot open or download evidence.',
            code: 'ADMIN_CANNOT_ACCESS_EVIDENCE',
          });
          return;
        }

        if (!(await ensureEvidenceOwnershipOr404(item, s, res, 'evidence open/preview'))) return;

        const approval = await findActiveApproval(id, s.username);
        if (!approval) {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details: 'Blocked open/preview attempt: no active admin approval (valid for 15 minutes).',
          });
          res.status(403).json({
            error:
              'Active admin approval is required to open this evidence (valid for 15 minutes after approval). Submit an access request first.',
            code: 'APPROVAL_REQUIRED',
          });
          return;
        }

        const decrypted = readEvidencePlaintext(item);
        if ('error' in decrypted) {
          res.status(decrypted.status).json({
            error: decrypted.error,
            ...(decrypted.code ? { code: decrypted.code } : {}),
          });
          return;
        }

        await appendAuditLog({
          action: 'EVIDENCE_ACCESSED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: `Opened evidence preview under approval #${approval._id!.toHexString().slice(-6)} (approved by ${approval.reviewedByUsername}, expires ${approval.expiresAt}).`,
        });

        const isText = isPreviewableTextMime(item.mimeType, item.fileName);
        res.json({
          fileName: item.fileName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          isText,
          previewText: isText ? decrypted.buffer.toString('utf8') : null,
          expiresAt: approval.expiresAt,
        });
      } catch (err) {
        console.error('Preview evidence error:', err);
        res.status(500).json({ error: 'Failed to open evidence file.' });
      }
    }
  );

  // File metadata & image EXIF extraction — strictly requires the same active
  // admin 15-minute approval as /download and /preview (and blocks admins).
  app.get(
    '/api/evidence/:id/metadata',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const { evidence } = await collections();
        const item = await evidence.findOne({ _id: new ObjectId(id) });
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        const s = req.session!;
        if (s.role === 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details:
              'Blocked metadata/EXIF inspection: admins review requests and cannot open evidence.',
          });
          res.status(403).json({
            error: 'Admins review access requests and cannot open or download evidence.',
            code: 'ADMIN_CANNOT_ACCESS_EVIDENCE',
          });
          return;
        }

        if (!(await ensureEvidenceOwnershipOr404(item, s, res, 'metadata/EXIF inspection'))) return;

        const approval = await findActiveApproval(id, s.username);
        if (!approval) {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details:
              'Blocked metadata/EXIF inspection: no active admin approval (valid for 15 minutes).',
          });
          res.status(403).json({
            error:
              'Active admin approval is required to view metadata and EXIF data (valid for 15 minutes after approval). Submit an access request first.',
            code: 'APPROVAL_REQUIRED',
          });
          return;
        }

        const decrypted = readEvidencePlaintext(item);
        if ('error' in decrypted) {
          res.status(decrypted.status).json({
            error: decrypted.error,
            ...(decrypted.code ? { code: decrypted.code } : {}),
          });
          return;
        }

        const metadata = await extractEvidenceMetadata(decrypted.buffer, {
          fileName: item.fileName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          sha256Hash: item.sha256Hash,
          isEncrypted: Boolean(item.isEncrypted),
          encryptionAlg: item.isEncrypted ? item.encryptionAlg || 'AES-256-GCM' : null,
          uploadedByName: item.uploadedByName,
          uploadedByUsername: item.uploadedByUsername,
          uploadedAt: item.uploadedAt,
        });

        await appendAuditLog({
          action: 'EVIDENCE_ACCESSED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: `Viewed file metadata/EXIF under approval #${approval._id!.toHexString().slice(-6)} (approved by ${approval.reviewedByUsername}, expires ${approval.expiresAt}).`,
        });

        res.json({
          metadata,
          expiresAt: approval.expiresAt,
        });
      } catch (err) {
        console.error('Metadata extraction error:', err);
        res.status(500).json({ error: 'Failed to extract evidence metadata.' });
      }
    }
  );

  app.post(
    '/api/evidence/:id/verify',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const { evidence } = await collections();
        const item = await evidence.findOne({ _id: new ObjectId(id) });
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        const s = req.session!;
        if (!(await ensureEvidenceOwnershipOr404(item, s, res, 'integrity verification'))) return;

        let status: 'MATCH' | 'TAMPERED';
        let computedHash: string;
        let reason: string | undefined;

        if (item.isEncrypted) {
          if (!isEvidenceKeyConfigured()) {
            res.status(503).json({
              error:
                'EVIDENCE_KEY secret is missing or invalid. Add the key in Settings -> Secrets to verify encrypted evidence.',
              code: 'EVIDENCE_KEY_MISSING',
            });
            return;
          }
          if (!item.ciphertextBase64 || !item.ivBase64 || !item.authTagBase64) {
            status = 'TAMPERED';
            computedHash = 'MISSING_ENCRYPTED_PAYLOAD';
            reason = 'GCM_AUTH_FAILED';
          } else {
            try {
              const plaintext = decryptEvidenceBuffer({
                ivBase64: item.ivBase64,
                authTagBase64: item.authTagBase64,
                ciphertextBase64: item.ciphertextBase64,
              });
              computedHash = sha256Hex(plaintext);
              status = safeEqualHex(computedHash, item.sha256Hash) ? 'MATCH' : 'TAMPERED';
            } catch {
              // AES-256-GCM rejects modified ciphertext/IV/tag before yielding plaintext.
              status = 'TAMPERED';
              computedHash = 'AES-256-GCM authentication failed (ciphertext or tag altered)';
              reason = 'GCM_AUTH_FAILED';
            }
          }
        } else {
          // Legacy pre-Phase 2 unencrypted file verification.
          const storedBytes = Buffer.from(item.dataBase64 || '', 'base64');
          computedHash = sha256Hex(storedBytes);
          status = safeEqualHex(computedHash, item.sha256Hash) ? 'MATCH' : 'TAMPERED';
        }

        const verifiedAt = new Date().toISOString();

        await evidence.updateOne(
          { _id: item._id },
          {
            $set: {
              lastVerifiedAt: verifiedAt,
              lastVerifyStatus: status,
            },
          }
        );

        const detailHashNote =
          reason === 'GCM_AUTH_FAILED'
            ? 'AES-256-GCM authentication tag mismatch detected.'
            : `Original: ${item.sha256Hash.slice(0, 16)}..., Recalculated: ${computedHash.slice(0, 16)}...`;

        await appendAuditLog({
          action: 'INTEGRITY_VERIFIED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: `Integrity check result: ${status}${item.isEncrypted ? ' (AES-256-GCM)' : ' (legacy unencrypted)'}. ${detailHashNote}`,
        });

        res.json({
          id,
          status,
          originalHash: item.sha256Hash,
          computedHash,
          verifiedAt,
          ...(reason ? { reason } : {}),
        });
      } catch (err) {
        console.error('Verify integrity error:', err);
        res.status(500).json({ error: 'Failed to verify evidence integrity.' });
      }
    }
  );

  // Admin-only demo action: flips one byte in stored ciphertext (or legacy plaintext)
  // without touching the original SHA-256 hash or GCM auth tag.
  app.post(
    '/api/evidence/:id/simulate-tamper',
    requireMongo,
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const { evidence } = await collections();
        const item = await evidence.findOne({ _id: new ObjectId(id) });
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        if (item.isEncrypted) {
          if (!item.ciphertextBase64) {
            res.status(400).json({ error: 'Encrypted evidence has no ciphertext bytes to modify.' });
            return;
          }
          const cipherBytes = Buffer.from(item.ciphertextBase64, 'base64');
          if (cipherBytes.length === 0) {
            res.status(400).json({ error: 'Encrypted evidence ciphertext is empty.' });
            return;
          }
          // XOR the first ciphertext byte with 0xFF so AES-256-GCM auth tag verification fails.
          cipherBytes[0] = cipherBytes[0] ^ 0xff;
          await evidence.updateOne(
            { _id: item._id },
            {
              $set: { ciphertextBase64: cipherBytes.toString('base64') },
              $inc: { tamperedCount: 1 },
            }
          );
        } else {
          const bytes = Buffer.from(item.dataBase64 || '', 'base64');
          if (bytes.length === 0) {
            res.status(400).json({ error: 'Evidence file has no bytes to modify.' });
            return;
          }
          bytes[0] = bytes[0] ^ 0xff;
          await evidence.updateOne(
            { _id: item._id },
            {
              $set: { dataBase64: bytes.toString('base64') },
              $inc: { tamperedCount: 1 },
            }
          );
        }

        const s = req.session!;
        await appendAuditLog({
          action: 'TAMPER_SIMULATED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: item.isEncrypted
            ? 'Admin simulated byte-level tampering on stored AES-256-GCM ciphertext (1 byte altered).'
            : 'Admin simulated byte-level file tampering for demo verification (1 byte altered in legacy payload).',
        });

        res.json({
          ok: true,
          id,
          tamperedCount: item.tamperedCount + 1,
          message: item.isEncrypted
            ? 'One byte of the stored ciphertext was modified. Click "Verify integrity" to detect the tampering.'
            : 'One byte of the stored file was modified. Click "Verify integrity" to detect the mismatch.',
        });
      } catch (err) {
        console.error('Simulate tamper error:', err);
        res.status(500).json({ error: 'Failed to simulate tampering.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 4c. Admin-Only Evidence Access Approval Requests (15-min expiry)
  // ------------------------------------------------------------------
  app.get(
    '/api/access-requests',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const s = req.session!;
        const { accessRequests, cases } = await collections();

        let filter: Record<string, unknown> = {};
        if (s.role !== 'admin') {
          const ownedCases = await cases
            .find(
              {
                $or: [
                  { ownerUsername: s.username },
                  { ownerUsername: { $exists: false }, createdByUsername: s.username },
                ],
              },
              { projection: { _id: 1 } }
            )
            .toArray();
          const ownedCaseIds = ownedCases.map((c) => c._id!.toHexString());
          filter = {
            $or: [{ requestedByUsername: s.username }, { caseId: { $in: ownedCaseIds } }],
          };
        }

        const docs = await accessRequests
          .find(filter)
          .sort({ requestedAt: -1 })
          .limit(200)
          .toArray();
        const nowMs = Date.now();
        res.json({
          requests: docs.map((d) => serializeAccessRequest(d, nowMs)),
        });
      } catch (err) {
        console.error('List access requests error:', err);
        res.status(500).json({ error: 'Failed to load access requests.' });
      }
    }
  );

  app.post(
    '/api/evidence/:id/access-requests',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const evidenceId = req.params.id;
        if (!ObjectId.isValid(evidenceId)) {
          res.status(400).json({ error: 'Invalid evidence ID.' });
          return;
        }

        const reason = readStringField(req.body?.reason, 500);
        if (!reason || reason.length < 5) {
          res.status(400).json({
            error: 'Provide a short reason for requesting access (5–500 characters).',
          });
          return;
        }

        const { evidence, accessRequests } = await collections();
        const item = await evidence.findOne(
          { _id: new ObjectId(evidenceId) },
          { projection: { dataBase64: 0, ciphertextBase64: 0, ivBase64: 0, authTagBase64: 0 } }
        );
        if (!item) {
          res.status(404).json({ error: 'Evidence item not found.' });
          return;
        }

        const s = req.session!;
        if (s.role === 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: `${item.caseNumber}/${item.fileName}`,
            details:
              'Blocked access request: admins review requests and cannot request evidence access.',
          });
          res.status(403).json({
            error: 'Admins review access requests and cannot request, open, or download evidence.',
            code: 'ADMIN_CANNOT_ACCESS_EVIDENCE',
          });
          return;
        }

        if (!(await ensureEvidenceOwnershipOr404(item, s, res, 'access request'))) return;

        const activeApproval = await findActiveApproval(evidenceId, s.username);
        if (activeApproval) {
          res.status(409).json({
            error: 'You already have an active approved access window for this evidence.',
          });
          return;
        }

        const existingPending = await accessRequests.findOne({
          evidenceId,
          requestedByUsername: s.username,
          status: 'PENDING',
        });
        if (existingPending) {
          res.status(409).json({
            error: 'You already have a pending access request awaiting approval for this evidence.',
          });
          return;
        }

        const requestedAt = new Date().toISOString();
        const doc: AccessRequestDoc = {
          evidenceId,
          caseId: item.caseId,
          caseNumber: item.caseNumber,
          fileName: item.fileName,
          requestedByUsername: s.username,
          requestedByName: s.displayName,
          requestedByRole: s.role,
          reason,
          status: 'PENDING',
          requestedAt,
          reviewedByUsername: null,
          reviewedByName: null,
          reviewedByRole: null,
          reviewNote: null,
          reviewedAt: null,
          expiresAt: null,
        };

        const insertResult = await accessRequests.insertOne(doc);
        doc._id = insertResult.insertedId;

        await appendAuditLog({
          action: 'ACCESS_REQUESTED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${item.caseNumber}/${item.fileName}`,
          details: `Requested open/download access. Reason: "${reason}".`,
        });

        res.status(201).json({ request: serializeAccessRequest(doc) });
      } catch (err) {
        console.error('Create access request error:', err);
        res.status(500).json({ error: 'Failed to submit access request.' });
      }
    }
  );

  app.post(
    '/api/access-requests/:id/approve',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const requestId = req.params.id;
        if (!ObjectId.isValid(requestId)) {
          res.status(400).json({ error: 'Invalid access request ID.' });
          return;
        }

        const reviewNote =
          typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
        const s = req.session!;
        if (s.role !== 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: requestId,
            details: 'Blocked non-admin attempt to approve an evidence access request.',
          }).catch(() => {});
          res.status(403).json({
            error: 'Only an administrator can approve evidence access requests.',
          });
          return;
        }

        const { accessRequests } = await collections();

        const existing = await accessRequests.findOne({ _id: new ObjectId(requestId) });
        if (!existing) {
          res.status(404).json({ error: 'Access request not found.' });
          return;
        }

        // Defense-in-depth: nobody can approve their own request.
        if (existing.requestedByUsername === s.username) {
          res.status(403).json({
            error: 'You cannot approve your own access request.',
          });
          return;
        }

        if (existing.status !== 'PENDING') {
          res.status(409).json({
            error: `This request has already been ${existing.status.toLowerCase()}.`,
          });
          return;
        }

        const reviewedAtDate = new Date();
        const reviewedAt = reviewedAtDate.toISOString();
        const expiresAt = new Date(reviewedAtDate.getTime() + APPROVAL_DURATION_MS).toISOString();

        // Atomic guard prevents race conditions or self-approval bypasses.
        const updated = await accessRequests.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'PENDING',
            requestedByUsername: { $ne: s.username },
          },
          {
            $set: {
              status: 'APPROVED',
              reviewedByUsername: s.username,
              reviewedByName: s.displayName,
              reviewedByRole: s.role,
              reviewNote: reviewNote || null,
              reviewedAt,
              expiresAt,
            },
          },
          { returnDocument: 'after' }
        );

        if (!updated) {
          res.status(409).json({ error: 'Request is no longer pending or cannot be approved.' });
          return;
        }

        await appendAuditLog({
          action: 'ACCESS_APPROVED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${existing.caseNumber}/${existing.fileName}`,
          details: `Approved access for ${existing.requestedByUsername} (valid 15 min until ${expiresAt}).${reviewNote ? ` Note: "${reviewNote}".` : ''}`,
        });

        res.json({ request: serializeAccessRequest(updated) });
      } catch (err) {
        console.error('Approve access request error:', err);
        res.status(500).json({ error: 'Failed to approve access request.' });
      }
    }
  );

  app.post(
    '/api/access-requests/:id/reject',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const requestId = req.params.id;
        if (!ObjectId.isValid(requestId)) {
          res.status(400).json({ error: 'Invalid access request ID.' });
          return;
        }

        const reviewNote =
          typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
        const s = req.session!;
        if (s.role !== 'admin') {
          await appendAuditLog({
            action: 'ACCESS_DENIED',
            actorUsername: s.username,
            actorRole: s.role,
            targetType: 'evidence',
            targetId: requestId,
            details: 'Blocked non-admin attempt to reject an evidence access request.',
          }).catch(() => {});
          res.status(403).json({
            error: 'Only an administrator can reject evidence access requests.',
          });
          return;
        }

        const { accessRequests } = await collections();

        const existing = await accessRequests.findOne({ _id: new ObjectId(requestId) });
        if (!existing) {
          res.status(404).json({ error: 'Access request not found.' });
          return;
        }

        if (existing.requestedByUsername === s.username) {
          res.status(403).json({
            error: 'You cannot review your own access request.',
          });
          return;
        }

        if (existing.status !== 'PENDING') {
          res.status(409).json({
            error: `This request has already been ${existing.status.toLowerCase()}.`,
          });
          return;
        }

        const reviewedAt = new Date().toISOString();

        const updated = await accessRequests.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'PENDING',
            requestedByUsername: { $ne: s.username },
          },
          {
            $set: {
              status: 'REJECTED',
              reviewedByUsername: s.username,
              reviewedByName: s.displayName,
              reviewedByRole: s.role,
              reviewNote: reviewNote || null,
              reviewedAt,
              expiresAt: null,
            },
          },
          { returnDocument: 'after' }
        );

        if (!updated) {
          res.status(409).json({ error: 'Request is no longer pending or cannot be rejected.' });
          return;
        }

        await appendAuditLog({
          action: 'ACCESS_REJECTED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'evidence',
          targetId: `${existing.caseNumber}/${existing.fileName}`,
          details: `Rejected access for ${existing.requestedByUsername}.${reviewNote ? ` Note: "${reviewNote}".` : ''}`,
        });

        res.json({ request: serializeAccessRequest(updated) });
      } catch (err) {
        console.error('Reject access request error:', err);
        res.status(500).json({ error: 'Failed to reject access request.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 5. Audit Log (strictly read-only, admin-only + hash chain verification)
  // ------------------------------------------------------------------
  app.get('/api/audit-logs', requireMongo, requireAuth, async (req: AuthenticatedRequest, res) => {
    const s = req.session!;
    if (s.role !== 'admin') {
      await appendAuditLog({
        action: 'ACCESS_DENIED',
        actorUsername: s.username,
        actorRole: s.role,
        targetType: 'auth',
        targetId: 'audit_logs',
        details: 'Blocked non-admin attempt to read full audit log.',
      }).catch(() => {});
      res.status(403).json({ error: 'Admin permission is required to view the full audit log.' });
      return;
    }

    try {
      const { auditLogs } = await collections();
      const entries = await auditLogs.find().sort({ seq: -1 }).limit(500).toArray();

      res.json({
        entries: entries.map((e) => ({
          id: e._id!.toHexString(),
          seq: e.seq,
          timestamp: e.timestamp,
          action: e.action,
          actorUsername: e.actorUsername,
          actorRole: e.actorRole,
          targetType: e.targetType,
          targetId: e.targetId,
          // Normalize legacy display name strictly in response output (never edits audit_logs).
          details: normalizeAdminDisplay(e.details),
          prevHash: e.prevHash,
          entryHash: e.entryHash,
        })),
      });
    } catch (err) {
      console.error('List audit logs error:', err);
      res.status(500).json({ error: 'Failed to load audit log.' });
    }
  });

  app.post(
    '/api/audit-logs/verify',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const s = req.session!;
      if (s.role !== 'admin') {
        await appendAuditLog({
          action: 'ACCESS_DENIED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'auth',
          targetId: 'audit_logs',
          details: 'Blocked non-admin attempt to verify audit log chain.',
        }).catch(() => {});
        res.status(403).json({
          error: 'Admin permission is required to verify the audit log chain.',
        });
        return;
      }

      try {
        const result = await verifyAuditChain();
        res.json(result);
      } catch (err) {
        console.error('Verify audit chain error:', err);
        res.status(500).json({ error: 'Failed to verify audit log chain.' });
      }
    }
  );

  // ------------------------------------------------------------------
  // 6. Phase 5: Ed25519 Signed PDF Reports & Verification
  // ------------------------------------------------------------------

  // Expose ONLY the derived public key & fingerprint (never the private key).
  app.get('/api/reports/public-key', requireAuth, (_req, res) => {
    if (!isReportSigningKeyConfigured()) {
      res.json({
        configured: false,
        algorithm: 'Ed25519',
        fingerprint: null,
        publicKeyPem: null,
      });
      return;
    }
    try {
      const info = getReportPublicKeyInfo();
      res.json({
        configured: true,
        algorithm: info.algorithm,
        fingerprint: info.fingerprint,
        publicKeyPem: info.publicKeyPem,
      });
    } catch {
      res.status(500).json({ error: 'Unable to derive signing public key.' });
    }
  });

  // Generate an in-memory PDF report for a case and sign the exact PDF bytes with Ed25519.
  app.post(
    '/api/cases/:id/report',
    requireMongo,
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isReportSigningKeyConfigured()) {
          res.status(503).json({
            error:
              'REPORT_SIGNING_KEY is not configured on the server. Add an Ed25519 private key in Settings -> Secrets and restart the server.',
            code: 'SIGNING_KEY_NOT_CONFIGURED',
          });
          return;
        }

        const id = req.params.id;
        if (!ObjectId.isValid(id)) {
          res.status(400).json({ error: 'Invalid case ID.' });
          return;
        }

        const s = req.session!;
        const { cases, evidence, accessRequests, auditLogs } = await collections();
        const found = await cases.findOne({ _id: new ObjectId(id) });
        if (!found) {
          res.status(404).json({ error: 'Case not found.' });
          return;
        }

        if (!(await ensureCaseAccessOr404(found, s, res, 'report generation'))) return;

        const generatedAt = new Date().toISOString();
        const publicKeyInfo = getReportPublicKeyInfo();

        // Log the report generation first so the timeline and audit chain snapshot include it.
        await appendAuditLog({
          action: 'REPORT_GENERATED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'case',
          targetId: found.caseNumber,
          details: `Generated Ed25519-signed PDF report (public key fingerprint ${publicKeyInfo.fingerprint.slice(0, 16)}...).`,
        });

        // Never read decrypted file bytes or ciphertext payloads into the report.
        const evidenceItems = await evidence
          .find(
            { caseId: id },
            {
              projection: {
                dataBase64: 0,
                ciphertextBase64: 0,
                ivBase64: 0,
                authTagBase64: 0,
              },
            }
          )
          .sort({ uploadedAt: 1 })
          .toArray();

        const caseAccessRequests = await accessRequests
          .find({ caseId: id })
          .sort({ requestedAt: -1 })
          .limit(500)
          .toArray();

        const escapedCaseNumber = found.caseNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const targetPattern = new RegExp(`^${escapedCaseNumber}(/|$)`);
        const timelineEvents = await auditLogs
          .find({ targetId: { $regex: targetPattern } })
          .sort({ seq: 1 })
          .limit(500)
          .toArray();

        const auditChain = await verifyAuditChain();

        const pdfBuffer = await generateCaseReportPdf({
          caseDoc: found,
          evidenceItems,
          timelineEvents,
          accessRequests: caseAccessRequests,
          auditChain,
          generatedAt,
          generatedByUsername: s.username,
          generatedByName: s.displayName,
          generatedByRole: s.role,
          publicKeyFingerprint: publicKeyInfo.fingerprint,
        });

        // Sign the exact emitted PDF bytes using Ed25519.
        const { signature } = signReportBuffer(pdfBuffer);
        const pdfSha256 = sha256Hex(pdfBuffer);
        const safeCaseNum = found.caseNumber.replace(/[^A-Za-z0-9_-]/g, '_');
        const fileName = `ForensicChain-${safeCaseNum}-report.pdf`;
        const sigFileName = `${fileName}.sig`;

        res.json({
          fileName,
          sigFileName,
          pdfSizeBytes: pdfBuffer.length,
          pdfSha256,
          signatureSizeBytes: signature.length,
          algorithm: 'Ed25519',
          publicKeyFingerprint: publicKeyInfo.fingerprint,
          generatedAt,
          pdfBase64: pdfBuffer.toString('base64'),
          signatureBase64: signature.toString('base64'),
        });
      } catch (err) {
        console.error('Generate report error:', err instanceof Error ? err.message : 'Unknown error');
        res.status(500).json({ error: 'Failed to generate and sign PDF report.' });
      }
    }
  );

  // Verify an uploaded PDF report and its detached Ed25519 .sig file.
  app.post(
    '/api/reports/verify',
    requireMongo,
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      reportVerifyUpload.fields([
        { name: 'pdf', maxCount: 1 },
        { name: 'signature', maxCount: 1 },
      ])(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({ error: 'Uploaded file exceeds the 5 MB report limit.' });
            return;
          }
          res.status(400).json({ error: 'Invalid upload payload.' });
          return;
        }
        if (err) {
          res.status(400).json({ error: 'Unable to read uploaded report files.' });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isReportSigningKeyConfigured()) {
          res.status(503).json({
            error:
              'REPORT_SIGNING_KEY is not configured on the server. Add an Ed25519 private key in Settings -> Secrets and restart the server.',
            code: 'SIGNING_KEY_NOT_CONFIGURED',
          });
          return;
        }

        const files = req.files as
          | { pdf?: Express.Multer.File[]; signature?: Express.Multer.File[] }
          | undefined;
        const pdfFile = files?.pdf?.[0];
        const sigFile = files?.signature?.[0];

        if (!pdfFile || !sigFile) {
          res.status(400).json({
            error: 'Upload both the PDF report file and its detached .sig signature file.',
          });
          return;
        }

        if (pdfFile.size === 0) {
          res.status(400).json({ error: 'Uploaded PDF file is empty.' });
          return;
        }

        if (sigFile.size > MAX_SIG_FILE_BYTES) {
          res.status(400).json({ error: 'Signature file is unexpectedly large.' });
          return;
        }

        const result = verifyReportSignature(pdfFile.buffer, sigFile.buffer);
        const pdfSha256 = sha256Hex(pdfFile.buffer);
        const verifiedAt = new Date().toISOString();
        const status: 'VALID' | 'INVALID' = result.valid ? 'VALID' : 'INVALID';
        const safePdfName = safeDownloadName(pdfFile.originalname || 'report.pdf');
        const safeSigName = safeDownloadName(sigFile.originalname || 'report.pdf.sig');

        const s = req.session!;
        await appendAuditLog({
          action: 'REPORT_VERIFIED',
          actorUsername: s.username,
          actorRole: s.role,
          targetType: 'case',
          targetId: safePdfName,
          details: `Verified report signature (${safeSigName}): ${status}. PDF SHA-256: ${pdfSha256}.`,
        });

        res.json({
          valid: result.valid,
          status,
          reason: result.reason || null,
          pdfFileName: safePdfName,
          sigFileName: safeSigName,
          pdfSizeBytes: pdfFile.size,
          pdfSha256,
          sigSizeBytes: sigFile.size,
          algorithm: 'Ed25519',
          publicKeyFingerprint: result.publicKeyInfo.fingerprint,
          verifiedAt,
        });
      } catch (err) {
        console.error('Verify report error:', err instanceof Error ? err.message : 'Unknown error');
        res.status(500).json({ error: 'Failed to verify report signature.' });
      }
    }
  );

  // Explicitly reject unknown /api/* routes with JSON 404.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ------------------------------------------------------------------
  // Frontend serving (Vite dev middleware in dev, static dist in prod)
  // ------------------------------------------------------------------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // HMR WebSocket is disabled behind the proxied preview environment.
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8's client still calls transport.connect() to port 24678 in middlewareMode
    // even when hmr/ws are false. Skip only that WebSocket connect call so CSS/React
    // module helpers stay intact without throwing unhandled WebSocket errors.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patchedCode = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in proxied dev mode */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patchedCode);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ForensicChain server running on http://0.0.0.0:${PORT}`);
    if (!isMongoConfigured()) {
      console.warn('MONGODB_URI is not set. Add it in Secrets to enable database routes.');
    }
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
