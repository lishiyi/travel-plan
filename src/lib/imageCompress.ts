const SMALL_IMAGE_THRESHOLD_BYTES = 180 * 1024;
const LARGE_OUTPUT_THRESHOLD_BYTES = 650 * 1024;
const MAX_EDGE_PX = 1600;
const PRIMARY_QUALITY = 0.82;
const FALLBACK_QUALITY = 0.72;

export interface CompressedImageResult {
  blob: Blob;
  mimeType: string;
  name: string;
  originalSize: number;
  compressedSize: number;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImage(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // Ignore cleanup errors
          }
        },
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise<DecodedImage>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image decode failed'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (result) => {
          resolve(result ?? null);
        },
        mimeType,
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

function replaceExtension(name: string, nextExt: string): string {
  const clean = name.trim() || 'voucher';
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < clean.length - 1) {
    return `${clean.slice(0, dotIdx)}.${nextExt}`;
  }
  return `${clean}.${nextExt}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0B';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)}KB`;
  }
  return `${Math.round(bytes)}B`;
}

export async function compressVoucherImage(
  file: Blob,
  originalName?: string
): Promise<CompressedImageResult> {
  const originalSize = file.size;
  const fallbackMime = file.type || 'application/octet-stream';
  const inferredName =
    originalName?.trim() ||
    (typeof File !== 'undefined' && file instanceof File ? file.name : '') ||
    'voucher';

  const passthrough = (): CompressedImageResult => ({
    blob: file,
    mimeType: fallbackMime,
    name: inferredName,
    originalSize,
    compressedSize: originalSize,
  });

  if (!fallbackMime.startsWith('image/') || fallbackMime === 'image/svg+xml') {
    return passthrough();
  }

  let decoded: DecodedImage | null = null;
  try {
    decoded = await decodeImage(file);
  } catch {
    return passthrough();
  }

  const canvas = document.createElement('canvas');
  try {
    const { width, height, source } = decoded;
    if (width <= 0 || height <= 0) {
      return passthrough();
    }

    const longestEdge = Math.max(width, height);
    // Keep already-small, normal-dimension images untouched so QR edges stay crisp.
    if (originalSize < SMALL_IMAGE_THRESHOLD_BYTES && longestEdge <= MAX_EDGE_PX) {
      return passthrough();
    }

    const scale = Math.min(1, MAX_EDGE_PX / longestEdge);
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return passthrough();
    }

    // Fill opaque white backdrop before drawing so transparent PNG QR codes do not turn black on JPEG.
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetW, targetH);

    const candidates: Array<{ blob: Blob; mimeType: string; ext?: string }> = [
      { blob: file, mimeType: fallbackMime },
    ];

    // 1. Try WebP first — strictly validate returned MIME type to avoid iOS Safari silent PNG fallback.
    const webpPrimary = await canvasToBlob(canvas, 'image/webp', PRIMARY_QUALITY);
    if (webpPrimary && webpPrimary.type === 'image/webp') {
      candidates.push({ blob: webpPrimary, mimeType: 'image/webp', ext: 'webp' });
      if (webpPrimary.size > LARGE_OUTPUT_THRESHOLD_BYTES) {
        const webpFallback = await canvasToBlob(canvas, 'image/webp', FALLBACK_QUALITY);
        if (webpFallback && webpFallback.type === 'image/webp') {
          candidates.push({ blob: webpFallback, mimeType: 'image/webp', ext: 'webp' });
        }
      }
    }

    // 2. Also encode JPEG (0.82, and 0.72 if still > 650KB).
    const jpegPrimary = await canvasToBlob(canvas, 'image/jpeg', PRIMARY_QUALITY);
    if (jpegPrimary && jpegPrimary.type === 'image/jpeg') {
      candidates.push({ blob: jpegPrimary, mimeType: 'image/jpeg', ext: 'jpg' });
    }
    if (!jpegPrimary || jpegPrimary.size > LARGE_OUTPUT_THRESHOLD_BYTES) {
      const jpegFallback = await canvasToBlob(canvas, 'image/jpeg', FALLBACK_QUALITY);
      if (jpegFallback && jpegFallback.type === 'image/jpeg') {
        candidates.push({ blob: jpegFallback, mimeType: 'image/jpeg', ext: 'jpg' });
      }
    }

    let best = candidates[0];
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].blob.size > 0 && candidates[i].blob.size < best.blob.size) {
        best = candidates[i];
      }
    }

    return {
      blob: best.blob,
      mimeType: best.mimeType,
      name: best.ext ? replaceExtension(inferredName, best.ext) : inferredName,
      originalSize,
      compressedSize: best.blob.size,
    };
  } catch {
    return passthrough();
  } finally {
    decoded.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBlob(b64: string, mimeType: string): Blob {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}
