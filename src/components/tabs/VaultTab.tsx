import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BedDouble,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileImage,
  FileText,
  LayoutGrid,
  Loader2,
  Mail,
  MapPin,
  Maximize2,
  MessageCircle,
  Pencil,
  Phone,
  Plane,
  Plus,
  QrCode,
  Radio,
  ShieldCheck,
  Ticket,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp, type VaultFilterMode } from '../../context/AppContext';
import type { VaultDocument, VaultFlight } from '../../types/trip';
import { deleteBlobIfUnreferenced, getBlob, saveBlob } from '../../lib/db';
import {
  compressVoucherImage,
  formatByteSize,
  type CompressedImageResult,
} from '../../lib/imageCompress';
import { inspectPdfFile, isPdfFile, type PdfVoucherInspector } from '../../lib/pdfToImage';
import {
  buildFlightStatusUrls,
  buildMapUrl,
  buildTelUrl,
  buildWhatsAppUrl,
  generateId,
} from '../../lib/ios';
import { computeFlightLayover } from '../../lib/time';
import { resolveBookingVisual, resolveDocumentVisual } from '../../lib/icons';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import { BottomSheet } from '../ui/BottomSheet';
import {
  FlightQuickEditSheet,
  type FlightQuickEditPatch,
} from '../vault/FlightQuickEditSheet';
import { VoucherZoomViewer } from '../vault/VoucherZoomViewer';

const FILTER_OPTIONS: Array<{
  key: VaultFilterMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'all', label: '全部', icon: LayoutGrid },
  { key: 'flights', label: '航班', icon: Plane },
  { key: 'hotels', label: '酒店', icon: BedDouble },
  { key: 'bookings', label: '交通与活动', icon: Ticket },
  { key: 'documents', label: '离线凭证图', icon: QrCode },
];

const DIRECTION_LABEL = {
  outbound: '去程',
  inbound: '返程',
  connecting: '中转',
};

const DOC_CATEGORIES: Array<VaultDocument['category']> = [
  'qr',
  'boarding',
  'voucher',
  'insurance',
  'other',
];

type VoucherCommitTarget =
  | { kind: 'replace'; docId: string }
  | {
      kind: 'create';
      title: string;
      category: VaultDocument['category'];
      note?: string;
    };

interface PdfPickerState {
  inspector: PdfVoucherInspector;
  fileName: string;
  pageCount: number;
  currentPage: number;
  previewUrl: string | null;
  loadingPreview: boolean;
  converting: boolean;
  target: VoucherCommitTarget;
}

export const VaultTab: React.FC = () => {
  const {
    activeTrip,
    updateActiveTrip,
    updateTripById,
    vaultFilter,
    setVaultFilter,
    focusedHotelId,
    clearFocusedHotel,
    pendingNavTarget,
    clearPendingNavTarget,
    preferences,
    showToast,
  } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();
  const isVibrant = preferences.colorStyle === 'vibrant';

  // Blob ObjectURLs map by blobKey
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [viewerDoc, setViewerDoc] = useState<{
    id: string;
    title: string;
    note?: string;
    url: string;
  } | null>(null);
  const [highlightedSearchId, setHighlightedSearchId] = useState<string | null>(null);
  const [pendingViewerDocId, setPendingViewerDocId] = useState<string | null>(null);
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<VaultDocument | null>(null);
  const [expandedTemplateKey, setExpandedTemplateKey] = useState<string | null>(null);
  const [editingFlightId, setEditingFlightId] = useState<string | null>(null);

  // New offline document sheet
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocCategory, setNewDocCategory] = useState<VaultDocument['category']>('qr');
  const [newDocNote, setNewDocNote] = useState('');
  const [newDocFile, setNewDocFile] = useState<File | null>(null);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [pdfPicker, setPdfPicker] = useState<PdfPickerState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetDocIdRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pdfInspectorRef = useRef<PdfVoucherInspector | null>(null);
  const pdfPreviewReqRef = useRef(0);
  const pdfUploadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const blobUrlsRef = useRef<Record<string, string>>({});
  const pendingRevokesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pdfUploadSeqRef.current += 1;
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (pdfInspectorRef.current) {
        void pdfInspectorRef.current.destroy();
        pdfInspectorRef.current = null;
      }
      Object.values(blobUrlsRef.current).forEach((u) => URL.revokeObjectURL(u));
      blobUrlsRef.current = {};
      pendingRevokesRef.current.forEach((u) => URL.revokeObjectURL(u));
      pendingRevokesRef.current.clear();
    };
  }, []);

  // Scroll to focused hotel when jumped from Itinerary
  useEffect(() => {
    if (!focusedHotelId) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`vault-hotel-${focusedHotelId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      window.setTimeout(clearFocusedHotel, 2200);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusedHotelId, clearFocusedHotel]);

  // Consume cross-tab search navigation targeting VaultTab
  useEffect(() => {
    if (!pendingNavTarget || pendingNavTarget.tab !== 'vault' || !activeTrip) return;

    const target = pendingNavTarget;
    setVaultFilter(target.subFilter);

    if (target.subFilter === 'documents' && target.openViewer) {
      setPendingViewerDocId(target.itemId);
    }

    const searchId = `vault-${target.subFilter}-${target.itemId}`;
    const timer = window.setTimeout(() => {
      const el = document.querySelector(`[data-search-id="${searchId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setHighlightedSearchId(searchId);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedSearchId(null);
        highlightTimerRef.current = null;
      }, 1500);
      clearPendingNavTarget();
    }, 120);

    return () => window.clearTimeout(timer);
  }, [pendingNavTarget, activeTrip, setVaultFilter, clearPendingNavTarget]);

  // Open fullscreen QR/voucher viewer once blobUrls finishes hydrating
  useEffect(() => {
    if (!pendingViewerDocId || !activeTrip) return;
    const doc = activeTrip.vault.documents.find((d) => d.id === pendingViewerDocId);
    if (!doc || !doc.blobKey) {
      setPendingViewerDocId(null);
      return;
    }
    const url = blobUrls[doc.blobKey];
    if (!url) return;
    setViewerDoc({
      id: doc.id,
      title: doc.title,
      note: doc.note,
      url,
    });
    setPendingViewerDocId(null);
  }, [pendingViewerDocId, blobUrls, activeTrip]);

  // Incrementally hydrate offline image blobs from IndexedDB by blobKey,
  // reusing unchanged URLs and deferring revoke until after new state commits.
  useEffect(() => {
    const docs = activeTrip?.vault.documents ?? [];
    const desiredKeys = new Set<string>();
    for (const doc of docs) {
      if (doc.blobKey) desiredKeys.add(doc.blobKey);
    }

    const currentMap = blobUrlsRef.current;
    const missingKeys: string[] = [];
    for (const key of desiredKeys) {
      if (!currentMap[key]) missingKeys.push(key);
    }
    const staleKeys = Object.keys(currentMap).filter((key) => !desiredKeys.has(key));

    if (missingKeys.length === 0 && staleKeys.length === 0) {
      return;
    }

    let cancelled = false;
    const newlyCreated: Record<string, string> = {};

    (async () => {
      for (const key of missingKeys) {
        try {
          const rec = await getBlob(key);
          if (!rec) continue;
          if (cancelled) return;
          newlyCreated[key] = URL.createObjectURL(rec.blob);
        } catch {
          // ignore missing blob
        }
      }

      if (cancelled) {
        Object.values(newlyCreated).forEach((u) => URL.revokeObjectURL(u));
        return;
      }

      const prevMap = blobUrlsRef.current;
      const nextMap: Record<string, string> = {};
      for (const key of desiredKeys) {
        const url = prevMap[key] ?? newlyCreated[key];
        if (url) nextMap[key] = url;
      }

      const nextUrlValues = new Set(Object.values(nextMap));
      const urlsToRevoke: string[] = [];
      for (const oldUrl of Object.values(prevMap)) {
        if (!nextUrlValues.has(oldUrl)) {
          urlsToRevoke.push(oldUrl);
        }
      }
      for (const createdUrl of Object.values(newlyCreated)) {
        if (!nextUrlValues.has(createdUrl)) {
          urlsToRevoke.push(createdUrl);
        }
      }

      blobUrlsRef.current = nextMap;
      setBlobUrls(nextMap);

      if (urlsToRevoke.length > 0) {
        for (const u of urlsToRevoke) pendingRevokesRef.current.add(u);
        window.setTimeout(() => {
          for (const u of urlsToRevoke) {
            if (pendingRevokesRef.current.has(u)) {
              URL.revokeObjectURL(u);
              pendingRevokesRef.current.delete(u);
            }
          }
        }, 0);
      }
    })();

    return () => {
      cancelled = true;
      const activeValues = new Set(Object.values(blobUrlsRef.current));
      for (const u of Object.values(newlyCreated)) {
        if (!activeValues.has(u)) {
          URL.revokeObjectURL(u);
        }
      }
    };
  }, [activeTrip?.id, activeTrip?.vault.documents]);

  // Keep fullscreen viewer synced if user replaces image while viewing
  useEffect(() => {
    if (!viewerDoc || !activeTrip) return;
    const matched = activeTrip.vault.documents.find((d) => d.id === viewerDoc.id);
    if (!matched || !matched.blobKey) return;
    const nextUrl = blobUrls[matched.blobKey];
    if (nextUrl && nextUrl !== viewerDoc.url) {
      setViewerDoc((prev) => (prev && prev.id === matched.id ? { ...prev, url: nextUrl } : prev));
    }
  }, [blobUrls, viewerDoc, activeTrip]);

  if (!activeTrip) return null;

  const { flights, hotels, bookings, documents } = activeTrip.vault;
  const uploadedDocs = documents.filter((d) => Boolean(d.blobKey && blobUrls[d.blobKey]));
  const pendingDocs = documents.filter((d) => !(d.blobKey && blobUrls[d.blobKey]));

  const triggerUploadForDoc = (docId: string) => {
    uploadTargetDocIdRef.current = docId;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const closePdfPicker = () => {
    pdfPreviewReqRef.current += 1;
    const inspector = pdfInspectorRef.current;
    pdfInspectorRef.current = null;
    setPdfPicker(null);
    if (inspector) {
      void inspector.destroy();
    }
  };

  const loadPdfPickerPreview = async (inspector: PdfVoucherInspector, pageNumber: number) => {
    const reqId = ++pdfPreviewReqRef.current;
    setPdfPicker((prev) =>
      prev ? { ...prev, currentPage: pageNumber, loadingPreview: true } : prev
    );
    try {
      const previewUrl = await inspector.renderPreviewDataUrl(pageNumber);
      if (pdfPreviewReqRef.current !== reqId) return;
      setPdfPicker((prev) =>
        prev ? { ...prev, previewUrl, loadingPreview: false } : prev
      );
    } catch (err) {
      if (pdfPreviewReqRef.current !== reqId) return;
      setPdfPicker((prev) => (prev ? { ...prev, loadingPreview: false } : prev));
      showToast(err instanceof Error ? err.message : 'PDF 预览渲染失败', 'error');
    }
  };

  const commitVoucherBlob = async (
    compressed: CompressedImageResult,
    target: VoucherCommitTarget,
    fromPdf: boolean
  ) => {
    const blobKey = generateId('blob');
    const savedMimeType = compressed.mimeType || 'image/png';
    await saveBlob({
      key: blobKey,
      blob: compressed.blob,
      mimeType: savedMimeType,
      name: compressed.name,
      createdAt: new Date().toISOString(),
    });

    if (target.kind === 'replace') {
      const existingDoc = documents.find((d) => d.id === target.docId);
      const oldBlobKey = existingDoc?.blobKey;
      updateActiveTrip((prev) => ({
        ...prev,
        vault: {
          ...prev.vault,
          documents: prev.vault.documents.map((d) =>
            d.id === target.docId
              ? {
                  ...d,
                  blobKey,
                  mimeType: savedMimeType,
                  createdAt: new Date().toISOString(),
                }
              : d
          ),
        },
      }));
      if (oldBlobKey && oldBlobKey !== blobKey) {
        void deleteBlobIfUnreferenced(oldBlobKey).catch(() => {});
      }
    } else {
      updateActiveTrip((prev) => ({
        ...prev,
        vault: {
          ...prev.vault,
          documents: [
            {
              id: generateId('doc'),
              title: target.title,
              category: target.category,
              note: target.note,
              blobKey,
              mimeType: savedMimeType,
              createdAt: new Date().toISOString(),
            },
            ...prev.vault.documents,
          ],
        },
      }));
      setNewDocTitle('');
      setNewDocNote('');
      setNewDocCategory('qr');
      setNewDocFile(null);
      setNewDocOpen(false);
    }

    if (fromPdf) {
      showToast(
        `已将 PDF 转为离线凭证图并压缩（${formatByteSize(compressed.compressedSize)}）`,
        'success'
      );
    } else if (
      compressed.originalSize > 0 &&
      compressed.compressedSize < compressed.originalSize * 0.8
    ) {
      showToast(
        `已压缩并存入离线票夹（${formatByteSize(compressed.originalSize)} → ${formatByteSize(compressed.compressedSize)}）`,
        'success'
      );
    } else {
      showToast(target.kind === 'create' ? '已添加离线凭证条目' : '已存入本机离线凭证库', 'success');
    }
  };

  const processVoucherFile = async (file: File, target: VoucherCommitTarget) => {
    const uploadSeq = ++pdfUploadSeqRef.current;
    setIsProcessingFile(true);
    try {
      if (isPdfFile(file)) {
        const inspector = await inspectPdfFile(file);
        if (!mountedRef.current || pdfUploadSeqRef.current !== uploadSeq) {
          await inspector.destroy();
          return;
        }
        if (inspector.pageCount === 1) {
          try {
            const compressed = await inspector.renderPageToVoucherBlob(1);
            if (!mountedRef.current || pdfUploadSeqRef.current !== uploadSeq) return;
            await commitVoucherBlob(compressed, target, true);
          } finally {
            await inspector.destroy();
          }
          return;
        }

        // Multi-page PDF: close overlapping modals and open page-selection BottomSheet
        try {
          if (pdfInspectorRef.current) {
            void pdfInspectorRef.current.destroy();
          }
          pdfInspectorRef.current = inspector;
          if (target.kind === 'create') {
            setNewDocOpen(false);
          }
          setViewerDoc(null);
          setPdfPicker({
            inspector,
            fileName: file.name,
            pageCount: inspector.pageCount,
            currentPage: 1,
            previewUrl: null,
            loadingPreview: true,
            converting: false,
            target,
          });
          void loadPdfPickerPreview(inspector, 1);
        } catch (err) {
          if (pdfInspectorRef.current === inspector) {
            pdfInspectorRef.current = null;
          }
          await inspector.destroy();
          throw err;
        }
        return;
      }

      const compressed = await compressVoucherImage(file, file.name);
      if (!mountedRef.current || pdfUploadSeqRef.current !== uploadSeq) return;
      await commitVoucherBlob(compressed, target, false);
    } catch (err) {
      if (mountedRef.current) {
        showToast(
          err instanceof Error ? err.message : '凭证处理失败，请重试',
          'error'
        );
      }
    } finally {
      if (mountedRef.current) {
        setIsProcessingFile(false);
      }
    }
  };

  const handleConfirmPdfPage = async () => {
    if (!pdfPicker || pdfPicker.converting) return;
    const { inspector, currentPage, target } = pdfPicker;
    setPdfPicker((prev) => (prev ? { ...prev, converting: true } : prev));
    try {
      const compressed = await inspector.renderPageToVoucherBlob(currentPage);
      await commitVoucherBlob(compressed, target, true);
      closePdfPicker();
    } catch (err) {
      setPdfPicker((prev) => (prev ? { ...prev, converting: false } : prev));
      showToast(err instanceof Error ? err.message : 'PDF 转图失败，请重试', 'error');
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetDocId = uploadTargetDocIdRef.current;
    if (!file || !targetDocId) return;
    await processVoucherFile(file, { kind: 'replace', docId: targetDocId });
  };

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDocTitle.trim();
    if (!title || isProcessingFile) return;

    const note = newDocNote.trim() || undefined;
    if (newDocFile) {
      await processVoucherFile(newDocFile, {
        kind: 'create',
        title,
        category: newDocCategory,
        note,
      });
      return;
    }

    updateActiveTrip((prev) => ({
      ...prev,
      vault: {
        ...prev.vault,
        documents: [
          {
            id: generateId('doc'),
            title,
            category: newDocCategory,
            note,
            createdAt: new Date().toISOString(),
          },
          ...prev.vault.documents,
        ],
      },
    }));

    setNewDocTitle('');
    setNewDocNote('');
    setNewDocCategory('qr');
    setNewDocFile(null);
    setNewDocOpen(false);
    showToast('已添加离线凭证条目', 'success');
  };

  const handleDeleteDoc = async (doc: VaultDocument) => {
    const oldBlobKey = doc.blobKey;
    updateActiveTrip((prev) => ({
      ...prev,
      vault: {
        ...prev.vault,
        documents: prev.vault.documents.filter((d) => d.id !== doc.id),
      },
    }));
    if (oldBlobKey) {
      void deleteBlobIfUnreferenced(oldBlobKey).catch(() => {});
    }
    showToast('已移除凭证条目');
  };

  const showFlights = vaultFilter === 'all' || vaultFilter === 'flights';
  const showHotels = vaultFilter === 'all' || vaultFilter === 'hotels';
  const showBookings = vaultFilter === 'all' || vaultFilter === 'bookings';
  const showDocuments = vaultFilter === 'all' || vaultFilter === 'documents';

  return (
    <div className="w-full">
      {/* Hidden native image & PDF uploader */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Scrollable Page Title Header */}
      <header className="safe-top px-4 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-[20px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] leading-snug">
              行程票夹与凭证
            </h1>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-snug">
              航班、酒店模板、核销清单与 100% 本机离线二维码
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewDocOpen(true)}
            className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold flex items-center gap-1"
          >
            <Plus className="w-4 h-4" />
            存凭证
          </button>
        </div>
      </header>

      {/* Sticky Category Filter Pills (Opaque canvas below standalone-top-shield) */}
      <div className="sticky sticky-below-shield z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07] py-1.5">
        <div className="px-4 flex gap-1.5 overflow-x-auto no-scrollbar">
          {FILTER_OPTIONS.map((opt) => {
            const active = vaultFilter === opt.key;
            const OptIcon = opt.icon;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setVaultFilter(opt.key)}
                className={`shrink-0 min-h-[44px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                    : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]'
                }`}
              >
                <OptIcon className="w-3.5 h-3.5 shrink-0" />
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-4 pt-4 space-y-5">
        {/* Flights Boarding Pass Cards */}
        {showFlights && flights.length > 0 && (
          <section aria-label="航班登机牌" className="space-y-3">
            <div className="flex items-center gap-2">
              <Plane className="w-4 h-4 text-[var(--accent-text)]" />
              <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">航班信息</h2>
            </div>

            {flights.map((flt, fltIdx) => {
              const pnrCopyKey = `flt-pnr-${flt.id}`;
              const pnrCopied = isCopied(pnrCopyKey);
              const fltSearchId = `vault-flights-${flt.id}`;
              const layover = fltIdx > 0 ? computeFlightLayover(flights[fltIdx - 1], flt) : null;
              const statusUrls = buildFlightStatusUrls(flt.flightNumber);
              const boardingFields = [
                flt.gate ? { label: '登机口 Gate', value: flt.gate } : null,
                flt.seat ? { label: '座位 Seat', value: flt.seat } : null,
                flt.boardingTime ? { label: '登机时间', value: flt.boardingTime } : null,
                flt.checkInCounter ? { label: '值机柜台', value: flt.checkInCounter } : null,
                flt.baggageClaim ? { label: '行李转盘', value: flt.baggageClaim } : null,
                flt.arrivalTerminal ? { label: '到达航站楼', value: flt.arrivalTerminal } : null,
              ].filter((item): item is { label: string; value: string } => item !== null);
              const hasBoardingDetails = boardingFields.length > 0;
              return (
                <React.Fragment key={flt.id}>
                  {layover && (
                    <div
                      className={`px-3.5 py-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold tabular-nums ${
                        layover.isTight
                          ? 'bg-amber-500/12 border-amber-500/30 text-amber-800 dark:text-amber-300'
                          : 'bg-black/[0.035] dark:bg-white/[0.06] border-black/[0.07] dark:border-white/[0.1] text-[#5B6472] dark:text-[#D1D5DB]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {layover.isTight
                          ? `在 ${layover.airport} 紧凑中转 · 仅 ${layover.label}，注意衔接`
                          : `在 ${layover.airport} 中转 · 停留 ${layover.label}`}
                      </span>
                    </div>
                  )}
                  <article
                    data-search-id={fltSearchId}
                    className={`surface-card relative rounded-2xl overflow-hidden transition-all ${
                      highlightedSearchId === fltSearchId
                        ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                        : ''
                    }`}
                  >
                  {/* Top Boarding Strip */}
                  <div
                    className={`relative overflow-hidden px-4 pt-3.5 pb-3 flex items-center justify-between gap-2 ${
                      isVibrant ? 'hero-gradient text-white' : 'bg-[var(--accent-soft)]'
                    }`}
                  >
                    {isVibrant && (
                      <span
                        aria-hidden="true"
                        className="vibrant-only pointer-events-none absolute -right-8 -top-10 w-32 h-32 rounded-full bg-white/15 blur-xl"
                      />
                    )}
                    <div className="relative z-10 flex items-center gap-2 min-w-0">
                      <span
                        className={`shrink-0 text-xs font-bold px-2 py-0.5 rounded-full ${
                          isVibrant
                            ? 'bg-white/20 text-white border border-white/25 backdrop-blur-sm'
                            : 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25'
                        }`}
                      >
                        {DIRECTION_LABEL[flt.direction]}
                      </span>
                      <span
                        className={`text-xs font-semibold truncate ${
                          isVibrant ? 'text-white' : 'text-[#14181F] dark:text-[#F3F4F6]'
                        }`}
                      >
                        {flt.airline || '航班'} · <span className="font-mono">{flt.flightNumber}</span>
                      </span>
                    </div>
                    <span
                      className={`relative z-10 shrink-0 text-xs font-semibold tabular-nums ${
                        isVibrant ? 'text-white/90' : 'text-[#5B6472] dark:text-[#D1D5DB]'
                      }`}
                    >
                      {flt.date}
                    </span>
                  </div>

                  {/* Route & Times */}
                  <div className="px-4 py-4">
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                      <div>
                        <p className="text-2xl font-extrabold tracking-tight tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                          {flt.fromAirport}
                        </p>
                        <p className="text-sm font-semibold tabular-nums text-[var(--accent-text)] mt-0.5">
                          {flt.departTime}
                        </p>
                      </div>
                      <div className="flex flex-col items-center px-2">
                        {isVibrant ? (
                          <div className="flex items-center gap-1.5 min-w-[74px]">
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]/60 shrink-0"
                            />
                            <span
                              aria-hidden="true"
                              className="flex-1 border-t border-dashed border-[var(--accent)]/45"
                            />
                            <Plane className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                            <span
                              aria-hidden="true"
                              className="flex-1 border-t border-dashed border-[var(--accent)]/45"
                            />
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]/60 shrink-0"
                            />
                          </div>
                        ) : (
                          <>
                            <Plane className="w-5 h-5 text-[var(--accent-text)]" />
                            <div className="w-12 h-px bg-black/15 dark:bg-white/20 mt-1" />
                          </>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-2xl font-extrabold tracking-tight tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                          {flt.toAirport}
                        </p>
                        <p className="text-sm font-semibold tabular-nums text-[var(--accent-text)] mt-0.5">
                          {flt.arriveTime}
                        </p>
                      </div>
                    </div>

                    {/* Terminal / Time-Diff Badges + Inline Quick Actions */}
                    {(flt.terminal || flt.timeDiffNote || !hasBoardingDetails || statusUrls) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {flt.terminal && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.045] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB]">
                            航站楼：{flt.terminal}
                          </span>
                        )}
                        {flt.timeDiffNote && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/12 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            {flt.timeDiffNote}
                          </span>
                        )}
                        {!hasBoardingDetails && (
                          <button
                            type="button"
                            onClick={() => setEditingFlightId(flt.id)}
                            className="min-h-[44px] inline-flex items-center active:opacity-80"
                          >
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.07] dark:border-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB]">
                              <Plus className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                              登机口/座位
                            </span>
                          </button>
                        )}
                        {statusUrls && (
                          <a
                            href={statusUrls.googleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`查询 ${flt.flightNumber} 实时航班动态`}
                            className="min-h-[44px] inline-flex items-center active:opacity-80"
                          >
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.07] dark:border-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB]">
                              <Radio className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                              动态
                            </span>
                          </a>
                        )}
                      </div>
                    )}

                    {/* Clickable On-Site Boarding Pass Fields Grid */}
                    {hasBoardingDetails && (
                      <button
                        type="button"
                        onClick={() => setEditingFlightId(flt.id)}
                        aria-label={`编辑 ${flt.flightNumber} 登机口、座位与登机信息`}
                        className="mt-3 pt-3 w-full text-left border-t border-black/[0.06] dark:border-white/[0.08] active:opacity-80 transition-opacity"
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
                            登机信息
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)]">
                            <Pencil className="w-3.5 h-3.5 shrink-0" />
                            编辑
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {boardingFields.map((field) => (
                            <div
                              key={field.label}
                              className="px-2.5 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07]"
                            >
                              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-tight">
                                {field.label}
                              </p>
                              <p className="text-sm font-bold font-mono tabular-nums text-[#14181F] dark:text-[#F3F4F6] mt-0.5 truncate">
                                {field.value}
                              </p>
                            </div>
                          ))}
                        </div>
                      </button>
                    )}
                  </div>

                  {/* Tear-off dashed divider with Ticket Notches + Confirmation Code */}
                  <div className="relative px-4 py-3.5 border-t border-dashed border-black/15 dark:border-white/15 flex items-center justify-between gap-2 bg-black/[0.015] dark:bg-white/[0.02]">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -left-2.5 w-5 h-5 rounded-full bg-[var(--surface-canvas)] border border-[var(--hairline)]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-[var(--surface-canvas)] border border-[var(--hairline)]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs uppercase tracking-wider text-[#5B6472] dark:text-[#9CA3AF]">
                        预订确认码 PNR
                      </p>
                      <p className="text-base font-mono font-bold tracking-wider text-[#14181F] dark:text-[#F3F4F6] break-all">
                        {flt.confirmationCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback(pnrCopyKey, flt.confirmationCode, '航班确认码')}
                      className={`shrink-0 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                        pnrCopied
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                          : 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25'
                      }`}
                    >
                      {pnrCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          复制 PNR
                        </>
                      )}
                    </button>
                  </div>

                  {flt.notes && flt.notes.length > 0 && (
                    <ul className="px-4 py-2.5 border-t border-black/[0.05] dark:border-white/[0.06] text-[13px] text-[#5B6472] dark:text-[#9CA3AF] space-y-1 list-disc pl-8">
                      {flt.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                  </article>
                </React.Fragment>
              );
            })}
          </section>
        )}

        {/* Hotels Section */}
        {showHotels && hotels.length > 0 && (
          <section aria-label="酒店详情" className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[var(--accent-text)]" />
              <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">酒店住宿</h2>
            </div>

            {hotels.map((hotel) => {
              const hotelSearchId = `vault-hotels-${hotel.id}`;
              const isSearchHighlighted = highlightedSearchId === hotelSearchId;
              const isFocused = focusedHotelId === hotel.id;
              const hotelCodeKey = `hotel-code-${hotel.id}`;
              const hotelCodeCopied = isCopied(hotelCodeKey);
              return (
                <article
                  key={hotel.id}
                  id={`vault-hotel-${hotel.id}`}
                  data-search-id={hotelSearchId}
                  className={`surface-card rounded-2xl overflow-hidden transition-all ${
                    isVibrant ? '' : 'p-4 space-y-3'
                  } ${
                    isSearchHighlighted
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : isFocused
                        ? 'ring-2 ring-[var(--accent-btn)]'
                        : ''
                  }`}
                >
                  {isVibrant && (
                    <div
                      aria-hidden="true"
                      className="vibrant-only h-1.5 w-full bg-gradient-to-r from-teal-500 to-cyan-500"
                    />
                  )}
                  <div
                    className={`flex items-start justify-between gap-2 ${
                      isVibrant
                        ? 'px-4 pt-3.5 pb-3 bg-gradient-to-r from-teal-500/[0.08] via-cyan-500/[0.045] to-transparent dark:from-teal-400/[0.14] dark:via-cyan-400/[0.07] dark:to-transparent border-b border-black/[0.05] dark:border-white/[0.07]'
                        : ''
                    }`}
                  >
                    <div className="min-w-0">
                      {hotel.brandProgram && (
                        <p className="text-xs font-semibold text-[var(--accent-text)]">
                          {hotel.brandProgram}
                        </p>
                      )}
                      <h3 className="text-[16px] font-bold text-[#14181F] dark:text-[#F3F4F6]">
                        {hotel.name}
                      </h3>
                      <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums mt-0.5">
                        {hotel.checkIn} 入住 → {hotel.checkOut} 退房（共 {hotel.nights} 晚）
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                        hotel.status === 'confirmed'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {hotel.status === 'confirmed' ? '已确认' : '待确认'}
                    </span>
                  </div>

                  <div className={isVibrant ? 'p-4 pt-3 space-y-3' : 'space-y-3'}>
                    <div className="text-[13px] space-y-1 text-[#5B6472] dark:text-[#D1D5DB]">
                      {hotel.roomType && <p>房型：{hotel.roomType}</p>}
                      <p>地址：{hotel.address}</p>
                      {hotel.loyaltyNumber && (
                        <p className="font-mono">会员号：{hotel.loyaltyNumber}</p>
                      )}
                    </div>

                  {/* Quick Copy & Direct Contact */}
                  <div className="flex flex-wrap gap-2">
                    {hotel.confirmationCode && (
                      <button
                        type="button"
                        onClick={() =>
                          copyWithFeedback(hotelCodeKey, hotel.confirmationCode!, '酒店确认号')
                        }
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors ${
                          hotelCodeCopied
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        }`}
                      >
                        {hotelCodeCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            {hotel.confirmationCode}
                          </>
                        )}
                      </button>
                    )}
                    <a
                      href={buildMapUrl(hotel.mapQuery || hotel.address, preferences.mapApp)}
                      target={preferences.mapApp === 'google' ? '_blank' : undefined}
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                    >
                      <MapPin className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                      导航
                    </a>
                    {hotel.contactPhone && (
                      <a
                        href={buildTelUrl(hotel.contactPhone)}
                        className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                      >
                        <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        致电
                      </a>
                    )}
                    {hotel.contactEmail && (
                      <a
                        href={`mailto:${hotel.contactEmail}`}
                        className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                      >
                        <Mail className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        邮件
                      </a>
                    )}
                  </div>

                  {/* Perks & Warnings */}
                  {hotel.perks && hotel.perks.length > 0 && (
                    <div className="p-3 rounded-xl bg-emerald-500/8 space-y-1">
                      <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        包含礼遇
                      </p>
                      <ul className="text-[13px] text-[#14181F]/90 dark:text-[#E5E7EB] space-y-0.5 list-disc pl-4">
                        {hotel.perks.map((p, idx) => (
                          <li key={idx}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {hotel.warnings && hotel.warnings.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-500/10 space-y-1">
                      <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" />
                        入住提醒
                      </p>
                      <ul className="text-[13px] text-amber-950 dark:text-amber-100 space-y-0.5 list-disc pl-4">
                        {hotel.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Bilingual Communication Copy Templates */}
                  {hotel.copyTemplates && hotel.copyTemplates.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                        一键复制沟通模板
                      </p>
                      {hotel.copyTemplates.map((tpl, idx) => {
                        const key = `${hotel.id}-tpl-${idx}`;
                        const isOpen = expandedTemplateKey === key;
                        const tplCopied = isCopied(key);
                        return (
                          <div
                            key={key}
                            className="rounded-xl border border-black/[0.08] dark:border-white/[0.09] px-3 py-2 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setExpandedTemplateKey(isOpen ? null : key)}
                                className="min-h-[44px] text-left text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex-1 flex items-center"
                              >
                                {tpl.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyWithFeedback(key, tpl.text, '沟通模板')}
                                className={`shrink-0 min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors ${
                                  tplCopied
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                                    : 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25'
                                }`}
                              >
                                {tplCopied ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    已复制
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    复制
                                  </>
                                )}
                              </button>
                            </div>
                            {isOpen && (
                              <pre className="text-[13px] whitespace-pre-wrap font-sans leading-relaxed text-[#5B6472] dark:text-[#D1D5DB] pt-2 pb-1 border-t border-black/[0.05] dark:border-white/[0.06]">
                                {tpl.text}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* Transfers, Tours & Tickets */}
        {showBookings && bookings.length > 0 && (
          <section aria-label="交通与活动预订" className="space-y-3">
            <div className="flex items-center gap-2">
              <Ticket className="w-4 h-4 text-[var(--accent-text)]" />
              <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">交通与活动</h2>
            </div>

            {bookings.map((bk) => {
              const bookingSearchId = `vault-bookings-${bk.id}`;
              const bookingCodeKey = `booking-code-${bk.id}`;
              const bookingCodeCopied = isCopied(bookingCodeKey);
              const bkVisual = resolveBookingVisual(bk);
              const BkIcon = bkVisual.icon;
              return (
                <article
                  key={bk.id}
                  data-search-id={bookingSearchId}
                  className={`relative overflow-hidden surface-card rounded-2xl p-4 transition-all ${
                    isVibrant ? 'pl-[18px]' : ''
                  } ${
                    highlightedSearchId === bookingSearchId
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : ''
                  }`}
                >
                  {isVibrant && (
                    <>
                      <span
                        aria-hidden="true"
                        className={`vibrant-only absolute left-0 top-0 bottom-0 w-[3.5px] ${bkVisual.stripCls}`}
                      />
                      <span
                        aria-hidden="true"
                        className={`vibrant-only pointer-events-none absolute inset-0 ${bkVisual.tintCls}`}
                      />
                    </>
                  )}
                  <div className="relative z-10 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${bkVisual.pillCls}`}
                        >
                          <BkIcon className="w-3 h-3 shrink-0" />
                          {bkVisual.label}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-[#5B6472] dark:text-[#9CA3AF]">
                          {bk.date} {bk.time ?? ''}
                        </span>
                      </div>
                      <h3 className="text-[15px] font-bold text-[#14181F] dark:text-[#F3F4F6] mt-1">
                        {bk.title}
                      </h3>
                      {bk.paidAmount && (
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                          {bk.paidAmount}
                        </p>
                      )}
                    </div>
                    <span
                      aria-hidden="true"
                      className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${bkVisual.badgeCls}`}
                    >
                      <BkIcon className="w-4 h-4" />
                    </span>
                  </div>

                  {bk.pickupPoint && (
                    <p className="text-[13px] text-[#5B6472] dark:text-[#D1D5DB]">
                      集合 / 核销点：<span className="font-medium text-[#14181F] dark:text-[#F3F4F6]">{bk.pickupPoint}</span>
                    </p>
                  )}

                  {bk.confirmationCode && (
                    <button
                      type="button"
                      onClick={() =>
                        copyWithFeedback(bookingCodeKey, bk.confirmationCode!, '预订确认码')
                      }
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        bookingCodeCopied
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      }`}
                    >
                      {bookingCodeCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          确认码：{bk.confirmationCode}
                        </>
                      )}
                    </button>
                  )}

                  {/* Highlighted Required Items for Redemption */}
                  {bk.requiredItems && bk.requiredItems.length > 0 && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 space-y-1.5">
                      <p className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" />
                        核销必带物品
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {bk.requiredItems.map((item, idx) => (
                          <span
                            key={idx}
                            className="text-xs font-medium px-2.5 py-1 rounded-lg bg-white/80 dark:bg-black/30 text-rose-900 dark:text-rose-100"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {bk.instructions && bk.instructions.length > 0 && (
                    <ul className="text-[13px] text-[#5B6472] dark:text-[#D1D5DB] space-y-1 list-disc pl-4 leading-relaxed">
                      {bk.instructions.map((ins, idx) => (
                        <li key={idx}>{ins}</li>
                      ))}
                    </ul>
                  )}

                  {bk.contacts && bk.contacts.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {bk.contacts.map((c, idx) => (
                        <div key={idx} className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                            {c.label}：
                          </span>
                          {c.phone && (
                            <a
                              href={buildTelUrl(c.phone)}
                              className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              拨打
                            </a>
                          )}
                          {c.whatsapp && (
                            <a
                              href={buildWhatsAppUrl(c.whatsapp)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-3 rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              WhatsApp
                            </a>
                          )}
                          {c.email && (
                            <a
                              href={`mailto:${c.email}`}
                              className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Mail className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                              邮件
                            </a>
                          )}
                          {c.url && (
                            <a
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium inline-flex items-center gap-1"
                            >
                              官网
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* Offline Document & QR Image Vault (IndexedDB blobs) */}
        {showDocuments && (
          <section aria-label="离线凭证图片库" className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileImage className="w-4 h-4 text-[var(--accent-text)]" />
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                  离线凭证与二维码库
                </h2>
              </div>
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">纯存本机 · 无网可亮码</span>
            </div>

            {documents.length === 0 ? (
              <div className="surface-card rounded-2xl p-6 text-center space-y-2">
                <p className="text-sm font-medium">还没有离线凭证图片</p>
                <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
                  上传入境二维码、离境税凭证或电子保单图片 / PDF，飞机上/入关无信号秒开。
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Layer 1: Uploaded QR / Voucher 2-Column Grid */}
                {uploadedDocs.length > 0 && (
                  <div className="grid grid-cols-2 gap-3">
                    {uploadedDocs.map((doc) => {
                      const previewUrl = blobUrls[doc.blobKey!];
                      const docVisual = resolveDocumentVisual(doc.category);
                      const DocIcon = docVisual.icon;
                      const docSearchId = `vault-documents-${doc.id}`;
                      return (
                        <article
                          key={doc.id}
                          data-search-id={docSearchId}
                          className={`surface-card rounded-2xl overflow-hidden flex flex-col transition-all ${
                            highlightedSearchId === docSearchId
                              ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                              : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setViewerDoc({
                                id: doc.id,
                                title: doc.title,
                                note: doc.note,
                                url: previewUrl,
                              })
                            }
                            className="w-full text-left flex-1 flex flex-col focus:outline-none"
                          >
                            <div className="relative w-full aspect-[4/3] bg-white p-2.5 flex items-center justify-center border-b border-black/[0.06]">
                              <img
                                src={previewUrl}
                                alt={doc.title}
                                className="max-h-full max-w-full object-contain rounded"
                              />
                              <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 text-white text-xs font-semibold">
                                <DocIcon className="w-3 h-3 shrink-0" />
                                {docVisual.label}
                              </span>
                              <span className="absolute bottom-2 right-2 w-6 h-6 rounded-full bg-black/70 text-white flex items-center justify-center">
                                <Maximize2 className="w-3 h-3" />
                              </span>
                            </div>
                            <div className="p-2.5 flex-1">
                              <h3 className="text-[13px] font-bold text-[#14181F] dark:text-[#F3F4F6] line-clamp-2 leading-snug">
                                {doc.title}
                              </h3>
                              {doc.note && (
                                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-1 line-clamp-1">
                                  {doc.note}
                                </p>
                              )}
                            </div>
                          </button>

                          <div className="flex items-center justify-end border-t border-black/[0.05] dark:border-white/[0.06] bg-black/[0.015] dark:bg-white/[0.02] px-1">
                            <button
                              type="button"
                              onClick={() => triggerUploadForDoc(doc.id)}
                              aria-label={`更换 ${doc.title} 图片`}
                              className="min-w-[44px] min-h-[44px] px-2 text-xs font-medium text-[#5B6472] dark:text-[#D1D5DB] flex items-center justify-center gap-1"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              换图
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteDoc(doc)}
                              aria-label={`删除 ${doc.title}`}
                              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--danger-text)]/80 active:bg-[var(--danger-soft)] rounded-xl"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {/* Layer 2: Pending Upload Placeholders */}
                {pendingDocs.length > 0 && (
                  <div className="space-y-2.5">
                    {uploadedDocs.length > 0 && (
                      <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
                        待上传凭证（{pendingDocs.length}）
                      </p>
                    )}
                    {pendingDocs.map((doc) => {
                      const docVisual = resolveDocumentVisual(doc.category);
                      const DocIcon = docVisual.icon;
                      const docSearchId = `vault-documents-${doc.id}`;
                      return (
                        <article
                          key={doc.id}
                          data-search-id={docSearchId}
                          className={`surface-card rounded-2xl p-4 space-y-3 transition-all ${
                            highlightedSearchId === docSearchId
                              ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                              : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${docVisual.pillCls}`}
                              >
                                <DocIcon className="w-3 h-3 shrink-0" />
                                {docVisual.label}
                              </span>
                              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] mt-1">
                                {doc.title}
                              </h3>
                              {doc.note && (
                                <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] mt-0.5 leading-relaxed">
                                  {doc.note}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteDoc(doc)}
                              aria-label={`删除 ${doc.title}`}
                              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center text-[var(--danger-text)]/80 active:bg-[var(--danger-soft)] rounded-xl shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={isProcessingFile}
                            onClick={() => triggerUploadForDoc(doc.id)}
                            className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-black/20 dark:border-white/20 bg-black/[0.02] dark:bg-white/[0.03] text-xs font-semibold text-[var(--accent-text)] flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            {isProcessingFile ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                正在离线处理凭证...
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4" />
                                选择图片或 PDF 存入离线票夹
                              </>
                            )}
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Add New Document BottomSheet */}
      <BottomSheet
        open={newDocOpen}
        onClose={() => {
          if (!isProcessingFile) setNewDocOpen(false);
        }}
        title="添加离线凭证图"
        subtitle="支持图片或 PDF（离线转图压缩），数据只存在本机"
      >
        <form onSubmit={handleCreateDoc} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              凭证名称 *
            </label>
            <input
              type="text"
              required
              value={newDocTitle}
              onChange={(e) => setNewDocTitle(e.target.value)}
              placeholder="例如：离境税二维码 / 登机牌截图"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              类型
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DOC_CATEGORIES.map((cat) => {
                const docVisual = resolveDocumentVisual(cat);
                const DocIcon = docVisual.icon;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNewDocCategory(cat)}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                      newDocCategory === cat
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-black/[0.04] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]'
                    }`}
                  >
                    <DocIcon className="w-3.5 h-3.5 shrink-0" />
                    {docVisual.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              备注（可选）
            </label>
            <input
              type="text"
              value={newDocNote}
              onChange={(e) => setNewDocNote(e.target.value)}
              placeholder="例如：过海关时向工作人员出示"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              选择图片或 PDF（可选，也可稍后上传）
            </label>
            <input
              id="new-doc-file-input"
              type="file"
              accept="image/*,application/pdf,.pdf"
              onChange={(e) => setNewDocFile(e.target.files?.[0] ?? null)}
              className="w-full text-[16px] file:mr-3 file:min-h-[44px] file:px-3.5 file:rounded-xl file:border-0 file:bg-[var(--accent-soft)] file:text-[var(--accent-text)] file:text-xs file:font-semibold"
            />
            {newDocFile && isPdfFile(newDocFile) && (
              <p className="mt-1.5 text-xs text-[var(--accent-text)] flex items-center gap-1">
                <FileText className="w-3.5 h-3.5 shrink-0" />
                将离线把 PDF 渲染压缩为清晰凭证图（多页可自由选页）
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isProcessingFile}
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {isProcessingFile ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                正在离线转图并保存...
              </>
            ) : (
              '保存到离线票夹'
            )}
          </button>
        </form>
      </BottomSheet>

      {/* High-Risk Delete Confirmation BottomSheet */}
      <BottomSheet
        open={Boolean(pendingDeleteDoc)}
        onClose={() => setPendingDeleteDoc(null)}
        title="确认删除离线凭证？"
        subtitle={pendingDeleteDoc?.title}
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-[13px] text-[var(--danger-text)] leading-relaxed">
            删除后本机离线保存的图片也将一并移除，且无法恢复。建议确认不再需要扫码后再删除。
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setPendingDeleteDoc(null)}
              className="min-h-[48px] rounded-2xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!pendingDeleteDoc) return;
                const doc = pendingDeleteDoc;
                setPendingDeleteDoc(null);
                if (viewerDoc?.id === doc.id) setViewerDoc(null);
                await handleDeleteDoc(doc);
              }}
              className="min-h-[48px] rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              确认删除
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Multi-Page PDF Page Picker BottomSheet */}
      <BottomSheet
        open={Boolean(pdfPicker)}
        onClose={() => {
          if (!pdfPicker?.converting) closePdfPicker();
        }}
        title="选择要转存的 PDF 页面"
        subtitle={
          pdfPicker ? `${pdfPicker.fileName} · 共 ${pdfPicker.pageCount} 页` : undefined
        }
      >
        {pdfPicker && (
          <div className="space-y-4">
            <div className="w-full min-h-[240px] max-h-[44dvh] rounded-2xl bg-white border border-black/10 p-3 flex items-center justify-center overflow-hidden">
              {pdfPicker.loadingPreview || !pdfPicker.previewUrl ? (
                <div className="flex flex-col items-center gap-2 text-[#5B6472]">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-text)]" />
                  <span className="text-xs font-medium">正在离线渲染第 {pdfPicker.currentPage} 页预览...</span>
                </div>
              ) : (
                <img
                  src={pdfPicker.previewUrl}
                  alt={`PDF 第 ${pdfPicker.currentPage} 页预览`}
                  className="max-h-[40dvh] max-w-full object-contain rounded"
                />
              )}
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <button
                type="button"
                disabled={pdfPicker.currentPage <= 1 || pdfPicker.converting}
                onClick={() =>
                  void loadPdfPickerPreview(pdfPicker.inspector, pdfPicker.currentPage - 1)
                }
                className="min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center gap-1 disabled:opacity-35"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" />
                上一页
              </button>
              <span className="px-2 text-xs font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6] text-center">
                第 {pdfPicker.currentPage} / {pdfPicker.pageCount} 页
              </span>
              <button
                type="button"
                disabled={pdfPicker.currentPage >= pdfPicker.pageCount || pdfPicker.converting}
                onClick={() =>
                  void loadPdfPickerPreview(pdfPicker.inspector, pdfPicker.currentPage + 1)
                }
                className="min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center gap-1 disabled:opacity-35"
              >
                下一页
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            </div>

            <button
              type="button"
              disabled={pdfPicker.converting || pdfPicker.loadingPreview}
              onClick={handleConfirmPdfPage}
              className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {pdfPicker.converting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在高清转图并压缩...
                </>
              ) : (
                '转存此页为离线凭证图'
              )}
            </button>
          </div>
        )}
      </BottomSheet>

      {/* Flight Boarding Info Quick-Edit BottomSheet */}
      <FlightQuickEditSheet
        open={Boolean(editingFlightId)}
        flight={flights.find((f) => f.id === editingFlightId) ?? null}
        onClose={() => setEditingFlightId(null)}
        onSave={(flightId: string, patch: FlightQuickEditPatch) => {
          updateTripById(activeTrip.id, (prev) => ({
            ...prev,
            updatedAt: new Date().toISOString(),
            vault: {
              ...prev.vault,
              flights: prev.vault.flights.map((f: VaultFlight) =>
                f.id === flightId
                  ? {
                      ...f,
                      gate: patch.gate,
                      seat: patch.seat,
                      boardingTime: patch.boardingTime,
                      terminal: patch.terminal,
                      checkInCounter: patch.checkInCounter,
                      baggageClaim: patch.baggageClaim,
                      arrivalTerminal: patch.arrivalTerminal,
                    }
                  : f
              ),
            },
          }));
          setEditingFlightId(null);
          showToast('已保存登机牌信息', 'success');
        }}
      />

      {/* Fullscreen High-Contrast Pinch-to-Zoom & Wake-Lock Voucher Viewer */}
      <VoucherZoomViewer
        open={Boolean(viewerDoc)}
        title={viewerDoc?.title ?? ''}
        note={viewerDoc?.note}
        imageUrl={viewerDoc?.url ?? ''}
        onClose={() => setViewerDoc(null)}
        onReplace={viewerDoc ? () => triggerUploadForDoc(viewerDoc.id) : undefined}
      />
    </div>
  );
};
