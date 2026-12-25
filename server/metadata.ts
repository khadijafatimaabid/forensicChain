/**
 * ForensicChain - Server-side File Metadata & Image EXIF Extractor (Phase 4)
 *
 * Called ONLY inside GET /api/evidence/:id/metadata AFTER the server verifies
 * an active two-officer approval window (15-minute expiry).
 * Never executes uploaded files and only returns sanitized primitive values.
 */

import exifr from 'exifr';
import path from 'node:path';

export interface ExifField {
  label: string;
  value: string;
}

export interface EvidenceMetadataResult {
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
  exifFields: ExifField[];
  gps: {
    latitude: number;
    longitude: number;
    altitude: number | null;
  } | null;
}

/** Detect common file types from magic header bytes to spot spoofed extensions. */
function detectFileSignature(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'JPEG image (FF D8 FF)';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'PNG image (89 50 4E 47)';
  }
  if (buf.length >= 6 && buf.subarray(0, 6).toString('ascii') === 'GIF89a') {
    return 'GIF image (GIF89a)';
  }
  if (buf.length >= 6 && buf.subarray(0, 6).toString('ascii') === 'GIF87a') {
    return 'GIF image (GIF87a)';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'WebP image (RIFF/WEBP)';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'PDF document (%PDF)';
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return 'ZIP / Office archive (PK 03 04)';
  }
  if (
    buf.length >= 4 &&
    ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a))
  ) {
    return 'TIFF image';
  }
  if (looksLikeUtf8Text(buf)) {
    return 'Plain text / UTF-8';
  }
  return 'Binary / unknown header';
}

/** Heuristic check for printable UTF-8 text (ignores binary NUL bytes). */
function looksLikeUtf8Text(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  if (sample.length === 0) return false;
  let controlCount = 0;
  for (let i = 0; i < sample.length; i++) {
    const byte = sample[i];
    if (byte === 0) return false;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) controlCount++;
  }
  return controlCount / sample.length < 0.05;
}

/** Read PNG dimensions directly from IHDR chunk if present. */
function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf.subarray(12, 16).toString('ascii') === 'IHDR'
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  return null;
}

/** Read GIF dimensions directly from logical screen descriptor. */
function readGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length >= 10 && buf.subarray(0, 3).toString('ascii') === 'GIF') {
    return {
      width: buf.readUInt16LE(6),
      height: buf.readUInt16LE(8),
    };
  }
  return null;
}

/** Safely convert an EXIF value to a bounded human-readable string. */
function formatExifValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.replace(/\0/g, '').trim();
    return trimmed ? trimmed.slice(0, 200) : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Number.isInteger(value) ? String(value) : value.toFixed(4).replace(/\.?0+$/, '');
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  return null;
}

const EXIF_FIELD_MAP: Array<{ key: string; label: string; suffix?: string }> = [
  { key: 'Make', label: 'Camera Make' },
  { key: 'Model', label: 'Camera Model' },
  { key: 'LensModel', label: 'Lens' },
  { key: 'Software', label: 'Software' },
  { key: 'Artist', label: 'Author / Artist' },
  { key: 'Copyright', label: 'Copyright' },
  { key: 'DateTimeOriginal', label: 'Date Taken' },
  { key: 'CreateDate', label: 'Date Created' },
  { key: 'ModifyDate', label: 'Date Modified' },
  { key: 'Orientation', label: 'Orientation' },
  { key: 'ExposureTime', label: 'Exposure Time (s)' },
  { key: 'FNumber', label: 'Aperture (f-number)' },
  { key: 'ISO', label: 'ISO' },
  { key: 'FocalLength', label: 'Focal Length', suffix: ' mm' },
  { key: 'Flash', label: 'Flash' },
  { key: 'WhiteBalance', label: 'White Balance' },
  { key: 'ColorSpace', label: 'Color Space' },
  { key: 'ExifImageWidth', label: 'EXIF Width', suffix: ' px' },
  { key: 'ExifImageHeight', label: 'EXIF Height', suffix: ' px' },
  { key: 'ImageWidth', label: 'Image Width', suffix: ' px' },
  { key: 'ImageHeight', label: 'Image Height', suffix: ' px' },
  { key: 'XResolution', label: 'X Resolution' },
  { key: 'YResolution', label: 'Y Resolution' },
];

export async function extractEvidenceMetadata(
  buffer: Buffer,
  info: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hash: string;
    isEncrypted: boolean;
    encryptionAlg: string | null;
    uploadedByName: string;
    uploadedByUsername: string;
    uploadedAt: string;
  }
): Promise<EvidenceMetadataResult> {
  const ext = path.extname(info.fileName).toLowerCase() || '(none)';
  const detectedSignature = detectFileSignature(buffer);

  const isTextFile =
    info.mimeType.toLowerCase().startsWith('text/') ||
    info.mimeType.toLowerCase() === 'application/json' ||
    info.mimeType.toLowerCase() === 'application/xml' ||
    /\.(txt|log|csv|json|xml|md)$/i.test(info.fileName) ||
    detectedSignature.startsWith('Plain text');

  let textStats: EvidenceMetadataResult['textStats'] = null;
  if (isTextFile && looksLikeUtf8Text(buffer)) {
    const text = buffer.toString('utf8');
    const trimmed = text.trim();
    textStats = {
      lineCount: text.length === 0 ? 0 : text.split(/\r\n|\r|\n/).length,
      wordCount: trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length,
      charCount: text.length,
    };
  }

  const isImage =
    info.mimeType.toLowerCase().startsWith('image/') ||
    detectedSignature.includes('image') ||
    /\.(jpe?g|png|gif|webp|tiff?|heic|heif)$/i.test(info.fileName);

  let imageInfo: EvidenceMetadataResult['imageInfo'] = null;
  const exifFields: ExifField[] = [];
  let gps: EvidenceMetadataResult['gps'] = null;

  if (isImage) {
    let width: number | null = null;
    let height: number | null = null;
    let format = detectedSignature;

    const pngDims = readPngDimensions(buffer);
    const gifDims = readGifDimensions(buffer);
    if (pngDims) {
      width = pngDims.width;
      height = pngDims.height;
      format = 'PNG';
    } else if (gifDims) {
      width = gifDims.width;
      height = gifDims.height;
      format = 'GIF';
    }

    try {
      const parsed = (await exifr.parse(buffer, {
        tiff: true,
        exif: true,
        gps: true,
        jfif: true,
        iptc: false,
        xmp: false,
        icc: false,
      })) as Record<string, unknown> | undefined;

      if (parsed && typeof parsed === 'object') {
        if (width === null && typeof parsed.ExifImageWidth === 'number') {
          width = parsed.ExifImageWidth;
        } else if (width === null && typeof parsed.ImageWidth === 'number') {
          width = parsed.ImageWidth;
        }
        if (height === null && typeof parsed.ExifImageHeight === 'number') {
          height = parsed.ExifImageHeight;
        } else if (height === null && typeof parsed.ImageHeight === 'number') {
          height = parsed.ImageHeight;
        }

        for (const field of EXIF_FIELD_MAP) {
          if (field.key in parsed) {
            const formatted = formatExifValue(parsed[field.key]);
            if (formatted !== null) {
              exifFields.push({
                label: field.label,
                value: field.suffix ? `${formatted}${field.suffix}` : formatted,
              });
            }
          }
        }

        if (
          typeof parsed.latitude === 'number' &&
          Number.isFinite(parsed.latitude) &&
          typeof parsed.longitude === 'number' &&
          Number.isFinite(parsed.longitude)
        ) {
          gps = {
            latitude: Number(parsed.latitude.toFixed(6)),
            longitude: Number(parsed.longitude.toFixed(6)),
            altitude:
              typeof parsed.GPSAltitude === 'number' && Number.isFinite(parsed.GPSAltitude)
                ? Number(parsed.GPSAltitude.toFixed(2))
                : null,
          };
        }
      }
    } catch {
      // Malformed or stripped EXIF blocks are common; keep imageInfo without failing.
    }

    imageInfo = { width, height, format };
  }

  return {
    fileName: info.fileName,
    extension: ext,
    mimeType: info.mimeType,
    detectedSignature,
    sizeBytes: info.sizeBytes,
    sha256Hash: info.sha256Hash,
    isEncrypted: info.isEncrypted,
    encryptionAlg: info.encryptionAlg,
    uploadedByName: info.uploadedByName,
    uploadedByUsername: info.uploadedByUsername,
    uploadedAt: info.uploadedAt,
    textStats,
    imageInfo,
    exifPresent: exifFields.length > 0 || gps !== null,
    exifFields,
    gps,
  };
}
