import { compressVoucherImage, type CompressedImageResult } from './imageCompress';

const PREVIEW_TARGET_WIDTH_PX = 420;
const VOUCHER_TARGET_LONGEST_EDGE_PX = 1600;
const VOUCHER_MIN_SCALE = 2.0;
const VOUCHER_MAX_SCALE = 3.0;
const MAX_CANVAS_PIXELS = 12_000_000;

export interface PdfVoucherInspector {
  pageCount: number;
  renderPreviewDataUrl: (pageNumber: number) => Promise<string>;
  renderPageToVoucherBlob: (pageNumber: number) => Promise<CompressedImageResult>;
  destroy: () => Promise<void>;
}

type PdfJsModule = typeof import('pdfjs-dist');
let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const pdfjsLib = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      return pdfjsLib;
    })().catch((err) => {
      pdfJsPromise = null;
      throw err;
    });
  }
  return pdfJsPromise;
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function stripPdfExtension(name: string): string {
  const cleaned = name.trim().replace(/\.pdf$/i, '');
  return cleaned || 'voucher';
}

function toFriendlyPdfError(err: unknown): Error {
  if (err && typeof err === 'object') {
    const name = 'name' in err ? String((err as { name?: unknown }).name ?? '') : '';
    const message = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
    if (name === 'PasswordException' || /password|encrypt/i.test(message)) {
      return new Error('该 PDF 已加密或需要密码，请先解除密码或截图后上传');
    }
    if (name === 'InvalidPDFException' || /invalid pdf|missing pdf|format/i.test(message)) {
      return new Error('PDF 文件已损坏或格式不受支持，请检查后重试');
    }
  }
  return new Error('PDF 离线解析失败，请尝试截图后直接上传图片');
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('画布导出凭证图失败'));
        }
      }, 'image/png');
    } catch (err) {
      reject(err instanceof Error ? err : new Error('画布导出凭证图失败'));
    }
  });
}

/**
 * Inspects a local PDF file completely offline using pdfjs-dist with a bundled
 * Vite worker asset, returning helpers to render page previews and high-res
 * compressed voucher images.
 */
export async function inspectPdfFile(file: File): Promise<PdfVoucherInspector> {
  let pdfjsLib: PdfJsModule;
  let buffer: ArrayBuffer;
  try {
    [pdfjsLib, buffer] = await Promise.all([loadPdfJs(), file.arrayBuffer()]);
  } catch (err) {
    throw toFriendlyPdfError(err);
  }

  let loadingTask: ReturnType<PdfJsModule['getDocument']>;
  let pdfDoc: Awaited<ReturnType<PdfJsModule['getDocument']>['promise']>;
  try {
    const baseUrl = import.meta.env.BASE_URL || '/';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: `${normalizedBase}pdfjs-cmaps/`,
      cMapPacked: true,
      useSystemFonts: true,
    });
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    throw toFriendlyPdfError(err);
  }

  const pageCount = pdfDoc.numPages;
  if (!Number.isFinite(pageCount) || pageCount < 1) {
    await pdfDoc.cleanup().catch(() => {});
    await loadingTask.destroy().catch(() => {});
    throw new Error('该 PDF 不包含可渲染的页面');
  }

  const baseName = stripPdfExtension(file.name);
  let destroyed = false;

  const assertActive = () => {
    if (destroyed) {
      throw new Error('PDF 解析会话已关闭，请重新选择文件');
    }
  };

  const renderPageToCanvas = async (
    pageNumber: number,
    computeScale: (width: number, height: number) => number
  ): Promise<HTMLCanvasElement> => {
    assertActive();
    const clampedPage = Math.min(pageCount, Math.max(1, Math.floor(pageNumber)));
    const page = await pdfDoc.getPage(clampedPage);
    const canvas = document.createElement('canvas');

    try {
      const baseViewport = page.getViewport({ scale: 1 });
      let scale = computeScale(baseViewport.width, baseViewport.height);
      const pixelCount = baseViewport.width * scale * (baseViewport.height * scale);
      if (pixelCount > MAX_CANVAS_PIXELS && pixelCount > 0) {
        scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixelCount);
      }

      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        throw new Error('浏览器不支持 Canvas 2D 渲染');
      }

      // Always paint opaque white backdrop so QR codes and barcodes scan cleanly.
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;

      return canvas;
    } catch (err) {
      canvas.width = 0;
      canvas.height = 0;
      throw toFriendlyPdfError(err);
    } finally {
      try {
        page.cleanup();
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  const renderPreviewDataUrl = async (pageNumber: number): Promise<string> => {
    const canvas = await renderPageToCanvas(pageNumber, (w) =>
      Math.min(2.0, Math.max(0.5, PREVIEW_TARGET_WIDTH_PX / Math.max(1, w)))
    );
    try {
      return canvas.toDataURL('image/jpeg', 0.82);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  const renderPageToVoucherBlob = async (pageNumber: number): Promise<CompressedImageResult> => {
    const clampedPage = Math.min(pageCount, Math.max(1, Math.floor(pageNumber)));
    const canvas = await renderPageToCanvas(clampedPage, (w, h) => {
      const longest = Math.max(1, w, h);
      const ideal = VOUCHER_TARGET_LONGEST_EDGE_PX / longest;
      return Math.min(VOUCHER_MAX_SCALE, Math.max(VOUCHER_MIN_SCALE, ideal));
    });

    try {
      const rawPngBlob = await canvasToPngBlob(canvas);
      return await compressVoucherImage(rawPngBlob, `${baseName}-p${clampedPage}.png`);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  const destroy = async (): Promise<void> => {
    if (destroyed) return;
    destroyed = true;
    try {
      await pdfDoc.cleanup();
    } catch {
      // Ignore cleanup errors
    }
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore destroy errors
    }
  };

  return {
    pageCount,
    renderPreviewDataUrl,
    renderPageToVoucherBlob,
    destroy,
  };
}
