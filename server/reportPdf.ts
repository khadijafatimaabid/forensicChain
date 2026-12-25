/**
 * ForensicChain - Server-side PDF Case Report Generator (Phase 5)
 * Uses PDFKit in memory so generated PDFs never touch local disk.
 * Does NOT embed decrypted evidence bytes or EXIF contents (preserves admin-approval privacy).
 */

import PDFDocument from 'pdfkit';
import type { ChainVerificationResult } from './audit.ts';
import type {
  AccessRequestDoc,
  AuditLogDoc,
  CaseDoc,
  EvidenceDoc,
} from './db.ts';

export interface ReportData {
  caseDoc: CaseDoc;
  evidenceItems: Array<
    Pick<
      EvidenceDoc,
      | 'fileName'
      | 'mimeType'
      | 'sizeBytes'
      | 'sha256Hash'
      | 'isEncrypted'
      | 'encryptionAlg'
      | 'uploadedByUsername'
      | 'uploadedByName'
      | 'uploadedAt'
      | 'lastVerifiedAt'
      | 'lastVerifyStatus'
      | 'tamperedCount'
    >
  >;
  timelineEvents: AuditLogDoc[];
  accessRequests: AccessRequestDoc[];
  auditChain: ChainVerificationResult;
  generatedAt: string;
  generatedByUsername: string;
  generatedByName: string;
  generatedByRole: string;
  publicKeyFingerprint: string;
}

/**
 * PDFKit's built-in Helvetica/Courier fonts only encode WinAnsi (Latin-1).
 * Normalize unsupported glyphs to ASCII '?' so PDF generation never crashes on Unicode text.
 */
function safeText(input: unknown): string {
  const str = typeof input === 'string' ? input : String(input ?? '');
  return str
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/Dr\.?\s+Nadia\s+Rahman/gi, 'Admin')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, '?');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return `${kb.toFixed(kb < 10 ? 2 : 1)} KB`;
}

function formatUtc(iso: string | null | undefined): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return safeText(iso);
  return `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function effectiveRequestStatus(req: AccessRequestDoc, nowMs: number): string {
  if (req.status === 'APPROVED' && req.expiresAt) {
    return new Date(req.expiresAt).getTime() <= nowMs ? 'EXPIRED' : 'APPROVED (ACTIVE)';
  }
  return req.status;
}

const COLORS = {
  navy: '#0A1128',
  slate: '#1F2F5C',
  accent: '#2563EB',
  text: '#111827',
  muted: '#4B5563',
  border: '#CBD5E1',
  lightBg: '#F1F5F9',
  green: '#047857',
  red: '#B91C1C',
  amber: '#B45309',
};

/** Generate the case report PDF strictly in memory and resolve with the exact PDF Buffer. */
export async function generateCaseReportPdf(data: ReportData): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      bufferPages: true,
      info: {
        Title: safeText(`ForensicChain Case Report - ${data.caseDoc.caseNumber}`),
        Author: safeText(`${data.generatedByName} (${data.generatedByUsername})`),
        Subject: safeText(`Chain of Custody Report for ${data.caseDoc.caseNumber}`),
        Creator: 'ForensicChain',
        Producer: 'ForensicChain Server (Ed25519 Signed)',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const pageWidth = doc.page.width;
    const contentWidth = pageWidth - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;
    const bottomLimit = doc.page.height - doc.page.margins.bottom - 24;
    const nowMs = new Date(data.generatedAt).getTime();

    const ensureSpace = (minHeight: number) => {
      if (doc.y + minHeight > bottomLimit) {
        doc.addPage();
      }
    };

    const sectionHeading = (title: string, subtitle?: string) => {
      ensureSpace(48);
      doc.moveDown(0.7);
      const y = doc.y;
      doc.rect(leftX, y, contentWidth, 2).fill(COLORS.accent);
      doc.y = y + 7;
      doc
        .font('Helvetica-Bold')
        .fontSize(12)
        .fillColor(COLORS.navy)
        .text(safeText(title), leftX, doc.y, { width: contentWidth });
      if (subtitle) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.muted)
          .text(safeText(subtitle), leftX, doc.y + 1, { width: contentWidth });
      }
      doc.moveDown(0.45);
    };

    const keyValueRow = (label: string, value: string, opts?: { mono?: boolean; color?: string }) => {
      ensureSpace(18);
      const y = doc.y;
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text(safeText(label), leftX, y, { width: 125 });
      doc
        .font(opts?.mono ? 'Courier' : 'Helvetica')
        .fontSize(opts?.mono ? 8 : 9)
        .fillColor(opts?.color || COLORS.text)
        .text(safeText(value), leftX + 130, y, { width: contentWidth - 130 });
      doc.y = Math.max(doc.y, y + 14) + 2;
    };

    // ---------------- Title Banner ----------------
    doc.rect(0, 0, pageWidth, 86).fill(COLORS.navy);
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#FFFFFF')
      .text('ForensicChain — Digital Evidence Report', leftX, 24, { width: contentWidth });
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#CBD5E1')
      .text(
        safeText(
          `Case ${data.caseDoc.caseNumber}  |  Generated ${formatUtc(data.generatedAt)}  |  By ${data.generatedByName} (${data.generatedByRole})`
        ),
        leftX,
        49,
        { width: contentWidth }
      );
    doc
      .font('Courier')
      .fontSize(7.5)
      .fillColor('#93C5FD')
      .text(
        safeText(`Ed25519 Signing Public Key SHA-256: ${data.publicKeyFingerprint}`),
        leftX,
        65,
        { width: contentWidth }
      );

    doc.y = 104;

    // ---------------- 1. Case Details ----------------
    sectionHeading('1. Case Details');
    keyValueRow('Case Number', data.caseDoc.caseNumber, { mono: true });
    keyValueRow('Title', data.caseDoc.title);
    keyValueRow('Status', data.caseDoc.status);
    keyValueRow('Incident Date', data.caseDoc.incidentDate, { mono: true });
    keyValueRow(
      'Created By',
      `${data.caseDoc.createdByName} (${data.caseDoc.createdByUsername})`
    );
    keyValueRow('Created At', formatUtc(data.caseDoc.createdAt), { mono: true });
    keyValueRow('Description', data.caseDoc.description);

    // ---------------- 2. Audit Log Chain Status ----------------
    sectionHeading(
      '2. Audit Log Chain Status',
      'Full server-side SHA-256 hash-chain verification snapshot across the append-only audit log.'
    );
    const chainBoxY = doc.y;
    const chainValid = data.auditChain.valid;
    const boxColor = chainValid ? '#ECFDF5' : '#FEF2F2';
    const boxStroke = chainValid ? COLORS.green : COLORS.red;
    const chainBoxHeight = chainValid ? 44 : 74;
    ensureSpace(chainBoxHeight + 10);
    doc
      .rect(leftX, chainBoxY, contentWidth, chainBoxHeight)
      .fillAndStroke(boxColor, boxStroke);
    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor(boxStroke)
      .text(
        chainValid ? 'AUDIT CHAIN STATUS: VALID' : 'AUDIT CHAIN STATUS: BROKEN',
        leftX + 12,
        chainBoxY + 9,
        { width: contentWidth - 24 }
      );
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(COLORS.text)
      .text(
        safeText(
          `Entries checked: ${data.auditChain.totalEntries}  |  Verified at: ${formatUtc(data.auditChain.verifiedAt)}`
        ),
        leftX + 12,
        chainBoxY + 25,
        { width: contentWidth - 24 }
      );
    if (!chainValid && data.auditChain.brokenAt) {
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(COLORS.red)
        .text(
          safeText(
            `Broken at entry #${data.auditChain.brokenAt.seq} (expected #${data.auditChain.brokenAt.expectedSeq}): ${data.auditChain.brokenAt.reason}`
          ),
          leftX + 12,
          chainBoxY + 41,
          { width: contentWidth - 24 }
        );
    }
    doc.y = chainBoxY + chainBoxHeight + 10;

    // ---------------- 3. Evidence Inventory ----------------
    sectionHeading(
      `3. Evidence List (${data.evidenceItems.length})`,
      'Recorded original SHA-256 hashes and latest integrity verification status. Decrypted file contents and EXIF data are intentionally excluded.'
    );
    if (data.evidenceItems.length === 0) {
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No evidence files have been uploaded to this case.', leftX, doc.y);
      doc.moveDown(0.5);
    } else {
      for (let i = 0; i < data.evidenceItems.length; i++) {
        const item = data.evidenceItems[i];
        ensureSpace(78);
        const startY = doc.y;
        const statusText = item.lastVerifyStatus || 'Not yet verified';
        const statusColor =
          item.lastVerifyStatus === 'MATCH'
            ? COLORS.green
            : item.lastVerifyStatus === 'TAMPERED'
              ? COLORS.red
              : COLORS.amber;

        doc.rect(leftX, startY, contentWidth, 1).fill(COLORS.border);
        doc.y = startY + 6;
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(COLORS.navy)
          .text(safeText(`${i + 1}. ${item.fileName}`), leftX, doc.y, {
            width: contentWidth - 130,
          });
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor(statusColor)
          .text(safeText(`Integrity: ${statusText}`), leftX + contentWidth - 125, startY + 6, {
            width: 125,
            align: 'right',
          });

        doc.y = Math.max(doc.y, startY + 20);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.muted)
          .text(
            safeText(
              `Type: ${item.mimeType}  |  Size: ${formatBytes(item.sizeBytes)} (${item.sizeBytes} bytes)  |  Storage: ${item.isEncrypted ? item.encryptionAlg || 'AES-256-GCM' : 'Unencrypted (legacy)'}`
            ),
            leftX,
            doc.y,
            { width: contentWidth }
          );
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.muted)
          .text(
            safeText(
              `Uploaded by: ${item.uploadedByName} (${item.uploadedByUsername}) at ${formatUtc(item.uploadedAt)}  |  Last verified: ${formatUtc(item.lastVerifiedAt)}  |  Tamper simulations: ${item.tamperedCount}`
            ),
            leftX,
            doc.y + 1,
            { width: contentWidth }
          );
        doc
          .font('Courier')
          .fontSize(7.5)
          .fillColor(COLORS.text)
          .text(safeText(`SHA-256: ${item.sha256Hash}`), leftX, doc.y + 2, {
            width: contentWidth,
          });
        doc.moveDown(0.5);
      }
    }

    // ---------------- 4. Access Approvals ----------------
    sectionHeading(
      `4. Admin Access Approvals (${data.accessRequests.length})`,
      'Admin-reviewed evidence access requests for this case (approvals expire after 15 minutes).'
    );
    if (data.accessRequests.length === 0) {
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No access approval requests have been submitted for this case.', leftX, doc.y);
      doc.moveDown(0.5);
    } else {
      for (const req of data.accessRequests) {
        ensureSpace(58);
        const eff = effectiveRequestStatus(req, nowMs);
        const stColor =
          eff.startsWith('APPROVED')
            ? COLORS.green
            : eff === 'REJECTED'
              ? COLORS.red
              : eff === 'PENDING'
                ? COLORS.amber
                : COLORS.muted;
        const startY = doc.y;
        doc.rect(leftX, startY, contentWidth, 1).fill(COLORS.border);
        doc.y = startY + 5;
        doc
          .font('Helvetica-Bold')
          .fontSize(8.8)
          .fillColor(COLORS.navy)
          .text(safeText(`${req.fileName} — requested by ${req.requestedByName} (${req.requestedByUsername})`), leftX, doc.y, {
            width: contentWidth - 115,
          });
        doc
          .font('Helvetica-Bold')
          .fontSize(8)
          .fillColor(stColor)
          .text(safeText(eff), leftX + contentWidth - 110, startY + 5, {
            width: 110,
            align: 'right',
          });
        doc.y = Math.max(doc.y, startY + 17);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.text)
          .text(safeText(`Reason: ${req.reason}`), leftX, doc.y, { width: contentWidth });
        const reviewSummary = req.reviewedByUsername
          ? `Reviewed by ${req.reviewedByName || req.reviewedByUsername} (${req.reviewedByUsername}) at ${formatUtc(req.reviewedAt)}${req.expiresAt ? `  |  Expires: ${formatUtc(req.expiresAt)}` : ''}${req.reviewNote ? `  |  Note: ${req.reviewNote}` : ''}`
          : 'Awaiting admin approval.';
        doc
          .font('Helvetica')
          .fontSize(7.8)
          .fillColor(COLORS.muted)
          .text(safeText(`Requested: ${formatUtc(req.requestedAt)}  |  ${reviewSummary}`), leftX, doc.y + 1, {
            width: contentWidth,
          });
        doc.moveDown(0.45);
      }
    }

    // ---------------- 5. Case Timeline ----------------
    sectionHeading(
      `5. Case Timeline (${data.timelineEvents.length})`,
      'Chronological chain-of-custody events recorded in the append-only audit log (oldest to newest).'
    );
    if (data.timelineEvents.length === 0) {
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No audit log events were found for this case.', leftX, doc.y);
    } else {
      for (const ev of data.timelineEvents) {
        ensureSpace(46);
        const startY = doc.y;
        doc.rect(leftX, startY, contentWidth, 1).fill(COLORS.border);
        doc.y = startY + 5;
        doc
          .font('Helvetica-Bold')
          .fontSize(8.2)
          .fillColor(COLORS.navy)
          .text(
            safeText(`#${ev.seq}  ${ev.action}  |  ${ev.targetId}`),
            leftX,
            doc.y,
            { width: contentWidth - 135 }
          );
        doc
          .font('Courier')
          .fontSize(7.5)
          .fillColor(COLORS.muted)
          .text(safeText(formatUtc(ev.timestamp)), leftX + contentWidth - 130, startY + 5, {
            width: 130,
            align: 'right',
          });
        doc.y = Math.max(doc.y, startY + 16);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.text)
          .text(safeText(ev.details), leftX, doc.y, { width: contentWidth });
        doc
          .font('Courier')
          .fontSize(7)
          .fillColor(COLORS.muted)
          .text(
            safeText(
              `Actor: ${ev.actorUsername} (${ev.actorRole})  |  Entry Hash: ${ev.entryHash}`
            ),
            leftX,
            doc.y + 1,
            { width: contentWidth }
          );
        doc.moveDown(0.38);
      }
    }

    // ---------------- Page Footers ----------------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - 28;
      doc
        .font('Helvetica')
        .fontSize(7.2)
        .fillColor(COLORS.muted)
        .text(
          'Verify authenticity with the accompanying Ed25519 .sig file on the ForensicChain Verify Report page.',
          leftX,
          footerY,
          { width: contentWidth - 70, lineBreak: false }
        );
      doc
        .font('Courier')
        .fontSize(7.2)
        .fillColor(COLORS.muted)
        .text(`Page ${i + 1} of ${range.count}`, leftX + contentWidth - 68, footerY, {
          width: 68,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
  });
}
