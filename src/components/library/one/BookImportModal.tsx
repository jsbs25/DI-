import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, X, Check, AlertCircle, RotateCcw, BookOpen, Copy, FileText, Loader2 } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { CustomCollection, LibraryLocale } from './libraryTypes.ts';
import {
  arrayBufferToBase64Async,
  buildLocalFallbackBook,
  parseImportFile,
  type ParsedImportBook,
} from './epubPdfImporter.ts';
import {
  buildOfflineCachePayload,
  findDuplicateBookMatch,
  saveLocalBookBinary,
  saveLocalImportedBook,
  saveOfflineBookCache,
  savePendingLocalImportSync,
} from './libraryStorage.ts';
import { buildLocalSegments } from './readerCore.ts';
import { UploadRing, oneToast } from '../../ui/interactions.tsx';
import { ownerScopedBookId, serverUploadBookBaseId } from '../../../utils/libraryBookIdentity.ts';
import {
  computeFileFingerprint,
  findDuplicateBookFingerprint,
  registerBookFingerprint,
} from '../../../core/unifiedCache.ts';

interface ImportQueueItem {
  key: string;
  file: File;
  status: 'queued' | 'parsing' | 'duplicate' | 'uploading' | 'done' | 'error';
  progress: number;
  stage: string;
  parsed?: ParsedImportBook;
  duplicateBook?: Book;
  importedBook?: Book;
  error?: string;
}

export interface BookImportModalProps {
  open: boolean;
  locale: LibraryLocale;
  ownerId: string;
  existingBooks: Book[];
  collections: CustomCollection[];
  initialFiles?: File[] | null;
  onInitialFilesConsumed?: () => void;
  onClose: () => void;
  onBookImported: (book: Book, collectionId?: string) => void;
  onOpenExistingBook: (book: Book) => void;
}

const IMPORT_COPY: Record<
  LibraryLocale,
  {
    title: string;
    subtitle: string;
    dropHint: string;
    pickFiles: string;
    supported: string;
    collectionLabel: string;
    noneCollection: string;
    duplicateTitle: string;
    openExisting: string;
    importCopy: string;
    retry: string;
    done: string;
    openNow: string;
    close: string;
    tooLarge: string;
    unsupported: string;
  }
> = {
  zh: {
    title: '导入书籍到书架',
    subtitle: '支持多文件批量导入 EPUB、PDF、Markdown 与纯文本，自动提取封面与元数据。',
    dropHint: '将 EPUB 或 PDF 文件拖放到此处',
    pickFiles: '选择本地文件',
    supported: '支持 .epub · .pdf · .txt · .md（单文件最大 48MB）',
    collectionLabel: '导入到自定义书架（可选）',
    noneCollection: '仅放入全部书籍',
    duplicateTitle: '书架中已存在相同或同名书籍，不会覆盖原有书籍：',
    openExisting: '打开已有书籍',
    importCopy: '作为副本导入',
    retry: '重试',
    done: '已导入',
    openNow: '打开阅读',
    close: '完成',
    tooLarge: '文件超过 48MB 限制',
    unsupported: '暂不支持此格式，请选择 EPUB、PDF、TXT 或 MD 文件',
  },
  en: {
    title: 'Import Books',
    subtitle: 'Import one or multiple EPUB, PDF, Markdown, or text files with automatic cover & metadata extraction.',
    dropHint: 'Drop EPUB or PDF files here',
    pickFiles: 'Choose Files',
    supported: 'Supports .epub · .pdf · .txt · .md (up to 48 MB each)',
    collectionLabel: 'Add to collection (optional)',
    noneCollection: 'All Books only',
    duplicateTitle: 'A matching book is already in your library (existing copy preserved):',
    openExisting: 'Open Existing',
    importCopy: 'Import as Copy',
    retry: 'Retry',
    done: 'Imported',
    openNow: 'Read',
    close: 'Done',
    tooLarge: 'File exceeds the 48 MB limit',
    unsupported: 'Unsupported format. Please select EPUB, PDF, TXT, or MD.',
  },
  ar: {
    title: 'استيراد الكتب',
    subtitle: 'استورد ملفاً واحداً أو عدة ملفات EPUB أو PDF مع استخراج الغلاف والبيانات تلقائياً.',
    dropHint: 'أسقط ملفات EPUB أو PDF هنا',
    pickFiles: 'اختيار ملفات',
    supported: 'يدعم .epub · .pdf · .txt · .md (حتى 48 ميجابايت)',
    collectionLabel: 'إضافة إلى مجموعة (اختياري)',
    noneCollection: 'جميع الكتب فقط',
    duplicateTitle: 'يوجد كتاب مطابق بالفعل في مكتبتك (لن يتم استبدال النسخة الحالية):',
    openExisting: 'فتح الكتاب الموجود',
    importCopy: 'استيراد كنسخة جديدة',
    retry: 'إعادة المحاولة',
    done: 'تم الاستيراد',
    openNow: 'قراءة',
    close: 'تم',
    tooLarge: 'حجم الملف يتجاوز 48 ميجابايت',
    unsupported: 'صيغة غير مدعومة. يرجى اختيار EPUB أو PDF أو TXT أو MD.',
  },
};

export const BookImportModal: React.FC<BookImportModalProps> = ({
  open,
  locale,
  ownerId,
  existingBooks,
  collections,
  initialFiles,
  onInitialFilesConsumed,
  onClose,
  onBookImported,
  onOpenExistingBook,
}) => {
  const t = IMPORT_COPY[locale];
  const rtl = locale === 'ar';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedCollection, setSelectedCollection] = useState<string>('');
  const [queue, setQueue] = useState<ImportQueueItem[]>([]);

  const updateItem = useCallback((key: string, patch: Partial<ImportQueueItem>) => {
    setQueue((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }, []);

  const persistBook = useCallback(
    async (
      key: string,
      parsed: ParsedImportBook,
      policy: 'detect' | 'keep_both' | 'use_existing'
    ) => {
      updateItem(key, { status: 'uploading', progress: 82, stage: locale === 'en' ? 'Saving to library…' : locale === 'ar' ? 'جارٍ الحفظ في المكتبة…' : '正在保存到书架…' });
      const copySuffix = policy === 'keep_both' ? Date.now().toString(36) : undefined;

      try {
        const mimeType =
          parsed.file.type || (parsed.format === 'pdf' ? 'application/pdf' : 'application/epub+zip');
        const fileBase64 = parsed.preEncodedBase64 || (await arrayBufferToBase64Async(parsed.arrayBuffer));
        const res = await fetch('/api/library/upload-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            title: parsed.title,
            author: parsed.author,
            language: parsed.language,
            publisher: parsed.publisher,
            year: parsed.year,
            description: parsed.description,
            filename: parsed.file.name,
            mimeType: parsed.file.type,
            fileBase64,
            coverImageBase64: parsed.coverImageBase64,
            pageCount: parsed.pageCount,
            cleanPages: parsed.cleanPages,
            chapters: parsed.chapters.length > 0 ? parsed.chapters : undefined,
            duplicatePolicy: policy,
            expectedOwnerId: ownerId !== 'guest' ? ownerId : undefined,
          }),
        });

        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          if (data.duplicateDetected && data.existingBook && policy === 'detect') {
            // Also warm local binary for existing book so "Open Existing" is instant
            void saveLocalBookBinary(data.existingBook.id, parsed.arrayBuffer, mimeType);
            updateItem(key, {
              status: 'duplicate',
              progress: 100,
              duplicateBook: data.existingBook,
              parsed,
            });
            return;
          }
          const savedBook: Book = data.book;
          // Immediately populate RAM cache and persist to IndexedDB in background (non-blocking)
          void saveLocalBookBinary(savedBook.id, parsed.arrayBuffer, mimeType);
          if (parsed.chapters.length > 0) {
            const { segments, outline } = buildLocalSegments({ ...savedBook, chapters: parsed.chapters });
            void saveOfflineBookCache(buildOfflineCachePayload(savedBook, outline, segments));
          }
          updateItem(key, { status: 'done', progress: 100, importedBook: savedBook, stage: t.done });
          void computeFileFingerprint(parsed.file).then((hash) => {
            registerBookFingerprint({
              hash,
              bookId: savedBook.id,
              title: savedBook.title,
              fileName: parsed.file.name,
              fileSize: parsed.file.size,
              importedAt: new Date().toISOString(),
            });
          }).catch(() => {});
          // Interactions 36 · 08 Toast：导入成功轻提示
          oneToast(locale === 'en' ? 'Added to your shelf' : locale === 'ar' ? 'أُضيف إلى رفّك' : '已加入书架');
          onBookImported(savedBook, selectedCollection || undefined);
          return;
        }
        throw new Error(data?.error || `HTTP ${res.status}`);
      } catch {
        // Offline / guest fallback: store completely in IndexedDB so reading works locally
        const localBaseBook = buildLocalFallbackBook(parsed, copySuffix);
        const mimeType = parsed.file.type || (parsed.format === 'pdf' ? 'application/pdf' : parsed.format === 'epub' ? 'application/epub+zip' : 'text/plain');
        // Match the server's SHA-1-derived ID before queuing a cloud retry.
        // If WebCrypto is unavailable, keep the local copy but never pretend it can sync.
        const serverBaseId = ownerId !== 'guest' && policy !== 'keep_both'
          ? await serverUploadBookBaseId(parsed.format, parsed.arrayBuffer)
          : null;
        const localBook: Book = {
          ...localBaseBook,
          id: ownerId !== 'guest' && policy !== 'keep_both'
            ? ownerScopedBookId(serverBaseId || localBaseBook.id, ownerId)
            : localBaseBook.id,
          ownerId,
        };
        const localMetadataSaved = await saveLocalImportedBook(localBook, ownerId);
        const localBinarySaved = await saveLocalBookBinary(localBook.id, parsed.arrayBuffer, mimeType);
        const locallyPersistent = localMetadataSaved && localBinarySaved;
        let queuedForCloudSync = false;
        if (locallyPersistent && ownerId !== 'guest' && policy !== 'keep_both' && serverBaseId) {
          queuedForCloudSync = await savePendingLocalImportSync({
            bookId: localBook.id,
            ownerId,
            filename: parsed.file.name,
            mimeType,
            title: parsed.title,
            author: parsed.author,
            language: parsed.language,
            publisher: parsed.publisher,
            year: parsed.year,
            description: parsed.description,
            coverImageBase64: parsed.coverImageBase64,
            pageCount: parsed.pageCount,
            cleanPages: parsed.cleanPages,
            chapters: parsed.chapters,
            createdAt: new Date().toISOString(),
          });
          if (queuedForCloudSync && typeof window !== 'undefined') {
            window.dispatchEvent(new Event('one-library:pending-import-sync'));
          }
        }
        if (parsed.chapters.length > 0) {
          const { segments, outline } = buildLocalSegments(localBook);
          await saveOfflineBookCache(buildOfflineCachePayload(localBook, outline, segments));
        }
        updateItem(key, {
          status: 'done',
          progress: 100,
          importedBook: localBook,
          stage: queuedForCloudSync
            ? (locale === 'en' ? 'Saved on this device · will sync to your library when online' : locale === 'ar' ? 'حُفظ على هذا الجهاز · ستتم المزامنة عند الاتصال' : '已保存在本机，联网后自动同步到私人书库')
            : locallyPersistent
              ? (locale === 'en' ? 'Saved on this device only' : locale === 'ar' ? 'حُفظ على هذا الجهاز فقط' : '已保存在本机（尚未同步到云端）')
              : (locale === 'en' ? 'Browser storage unavailable · available only in this open session' : locale === 'ar' ? 'تعذر التخزين المحلي · سيبقى متاحاً في هذه الجلسة فقط' : '浏览器本地存储不可用，目前仅在本次打开期间可用'),
        });
        onBookImported(localBook, selectedCollection || undefined);
      }
    },
    [locale, onBookImported, selectedCollection, t.done, updateItem]
  );

  const processFile = useCallback(
    async (key: string, file: File) => {
      const lower = file.name.toLowerCase();
      const supported = lower.endsWith('.epub') || lower.endsWith('.pdf') || lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.markdown');
      if (!supported) {
        updateItem(key, { status: 'error', progress: 0, error: t.unsupported });
        return;
      }
      if (file.size > 48 * 1024 * 1024) {
        updateItem(key, { status: 'error', progress: 0, error: t.tooLarge });
        return;
      }

      updateItem(key, { status: 'parsing', progress: 10, stage: locale === 'en' ? 'Checking fingerprint…' : locale === 'ar' ? 'جارٍ فحص البصمة…' : '正在校验文件指纹去重…' });
      try {
        // Fast SHA-256 pre-parse deduplication (prevents redundant heavy PDF/EPUB extraction)
        const fastHash = await computeFileFingerprint(file);
        const fpMatch = findDuplicateBookFingerprint(fastHash);
        if (fpMatch) {
          const existingMatch = existingBooks.find((b) => b.id === fpMatch.bookId);
          if (existingMatch) {
            updateItem(key, {
              status: 'duplicate',
              progress: 100,
              duplicateBook: existingMatch,
              stage: '',
            });
            return;
          }
        }

        const parsed = await parseImportFile(file, (pct, stage) => {
          updateItem(key, { progress: Math.min(80, pct), stage });
        });

        const localDup = findDuplicateBookMatch(existingBooks, {
          title: parsed.title,
          author: parsed.author,
          hashPrefix: parsed.fileHash,
        });
        if (localDup) {
          updateItem(key, {
            status: 'duplicate',
            progress: 100,
            parsed,
            duplicateBook: localDup,
            stage: '',
          });
          return;
        }

        await persistBook(key, parsed, 'detect');
      } catch (err: any) {
        updateItem(key, {
          status: 'error',
          progress: 0,
          error: err?.message || (locale === 'en' ? 'Failed to parse file' : locale === 'ar' ? 'فشل تحليل الملف' : '文件解析失败'),
        });
      }
    },
    [existingBooks, locale, persistBook, t.tooLarge, t.unsupported, updateItem]
  );

  const enqueueFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      const newItems: ImportQueueItem[] = files.map((file, idx) => ({
        key: `${Date.now()}_${idx}_${file.name}`,
        file,
        status: 'queued',
        progress: 0,
        stage: '',
      }));
      setQueue((prev) => [...newItems, ...prev]);
      newItems.forEach((item) => {
        void processFile(item.key, item.file);
      });
    },
    [processFile]
  );

  useEffect(() => {
    if (!open || !initialFiles || initialFiles.length === 0) return;
    enqueueFiles(initialFiles);
    onInitialFilesConsumed?.();
  }, [enqueueFiles, initialFiles, onInitialFilesConsumed, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[var(--i2-surface-elevated)] text-[var(--i2-text)] border border-[var(--i2-border)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 border-b border-[var(--i2-border)]">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight">{t.title}</h2>
            <p className="mt-1 text-[13px] text-[var(--i2-text-secondary)]">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) enqueueFiles(e.dataTransfer.files);
            }}
            className={`rounded-xl border border-dashed px-5 py-7 text-center transition-colors ${
              isDragging
                ? 'border-[var(--i2-seal)] bg-[var(--i2-surface-elevated)] dark:bg-[var(--i2-surface-elevated)]'
                : 'border-[var(--i2-border)] dark:border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)]/60 dark:bg-[var(--i2-fill-secondary)]'
            }`}
          >
            <Upload className="w-6 h-6 mx-auto text-[var(--i2-seal)]" />
            <p className="mt-2.5 text-[14px] font-medium">{t.dropHint}</p>
            <p className="mt-1 text-[12px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)]">{t.supported}</p>
            <div className="mt-4">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".epub,.pdf,.txt,.md,.markdown,application/epub+zip,application/pdf"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) enqueueFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-[13px] font-medium bg-[var(--i2-text)] text-[var(--i2-on-brand)] dark:bg-[var(--i2-brand)] hover:opacity-90 transition-opacity min-h-[42px]"
              >
                <FileText className="w-4 h-4" />
                {t.pickFiles}
              </button>
            </div>
          </div>

          {/* Optional Collection Selector */}
          {collections.length > 0 && (
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <label className="text-[var(--i2-text-secondary)]">{t.collectionLabel}</label>
              <select
                value={selectedCollection}
                onChange={(e) => setSelectedCollection(e.target.value)}
                className="rounded-lg border border-[var(--i2-card-border)] dark:border-[var(--i2-border)] bg-white dark:bg-[var(--i2-fill-secondary)] px-3 py-1.5 text-[13px] outline-none"
              >
                <option value="">{t.noneCollection}</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Queue */}
          {queue.length > 0 && (
            <div className="space-y-2.5">
              {queue.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-[var(--i2-border)] bg-white dark:bg-[var(--i2-fill-secondary)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium truncate">
                        {item.parsed?.title || item.file.name}
                      </p>
                      <p className="text-[11.5px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-quaternary)] mt-0.5">
                        {(item.file.size / (1024 * 1024)).toFixed(2)} MB
                        {item.stage ? ` · ${item.stage}` : ''}
                      </p>
                    </div>
                    {item.status === 'parsing' || item.status === 'uploading' || item.status === 'queued' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--i2-seal)]" />
                    ) : item.status === 'done' ? (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[12px] text-[var(--i2-success)]">
                          <Check className="w-3.5 h-3.5" />
                          {t.done}
                        </span>
                        {item.importedBook && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenExistingBook(item.importedBook!);
                              onClose();
                            }}
                            className="px-2.5 py-1 rounded-md text-[12px] font-medium bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)]"
                          >
                            {t.openNow}
                          </button>
                        )}
                      </div>
                    ) : item.status === 'error' ? (
                      <button
                        type="button"
                        onClick={() => void processFile(item.key, item.file)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px] border border-[var(--i2-card-border)] dark:border-[var(--i2-border-strong)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {t.retry}
                      </button>
                    ) : null}
                  </div>

                  {(item.status === 'parsing' || item.status === 'uploading') && (
                    <div className="mt-2.5 flex items-center gap-2.5">
                      {/* Interactions 36 · 24 Upload：环形进度 + 条形进度 */}
                      <UploadRing progress={Math.max(8, item.progress) / 100} size={26} />
                      <div className="h-1 flex-1 rounded-full bg-[var(--i2-surface-elevated)] dark:bg-[var(--i2-fill-secondary)] overflow-hidden">
                        <div
                          className="h-full w-full origin-left bg-[var(--i2-seal)] transition-transform duration-200"
                          style={{ transform: `scaleX(${Math.max(8, item.progress) / 100})` }}
                        />
                      </div>
                    </div>
                  )}

                  {item.status === 'error' && item.error && (
                    <div className="mt-2 flex items-center gap-1.5 text-[12px] text-[var(--i2-danger)]">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.error}</span>
                    </div>
                  )}

                  {item.status === 'duplicate' && item.duplicateBook && item.parsed && (
                    <div className="mt-2.5 pt-2.5 border-t border-[var(--i2-fill-secondary)] dark:border-[var(--i2-border)]">
                      <p className="text-[12px] text-[var(--i2-seal)]">
                        {t.duplicateTitle} <strong className="font-medium">{item.duplicateBook.title}</strong>
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onOpenExistingBook(item.duplicateBook!);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--i2-text)] text-white dark:bg-[var(--i2-brand)] dark:text-[var(--i2-on-brand)]"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          {t.openExisting}
                        </button>
                        <button
                          type="button"
                          onClick={() => void persistBook(item.key, item.parsed!, 'keep_both')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border border-[var(--i2-border)] dark:border-[var(--i2-border-strong)] hover:bg-[var(--i2-surface-elevated)] dark:hover:bg-[var(--i2-fill-secondary)]"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {t.importCopy}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--i2-border)] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-[13px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] min-h-[40px]"
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
};
