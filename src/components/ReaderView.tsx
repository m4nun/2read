import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  List,
  Sparkles,
  Headphones,
  Wand2,
  Zap,
  BookOpen,
  Settings,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  BookItem,
  Lexeme,
  LookupResult,
  ReadingMode,
  SimplifyResult,
  UserSettings,
  WarmupBrief,
} from '@shared/types';
import { computeComprehensionScore, normalizeLemma, type ComprehensionScore } from '@shared/text';
import { api } from '../lib/api';
import { tapHaptic } from '../lib/platform';
import { ReadAlongController } from '../lib/tts';
import {
  decorateLearningWords,
  extractTapTarget,
  injectReaderOverlayStyles,
  insertInlineSimplification,
  setReaderBodyMode,
  updateWordStatusInDocument,
} from '../lib/wordOverlay';
import { LookupPopover } from './LookupPopover';
import { WarmupDrawer } from './WarmupDrawer';
import { SimplifyBar } from './SimplifyBar';
import { TtsBar } from './TtsBar';

interface ReaderViewProps {
  book: BookItem;
  settings: UserSettings;
  lexemes: Lexeme[];
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onVocabChanged: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

interface TocEntry {
  label: string;
  href: string;
  subitems?: TocEntry[];
}

function buildReaderCss(settings: UserSettings): string {
  const family =
    settings.fontFamily === 'sans'
      ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
      : settings.fontFamily === 'mono'
        ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
        : '"Iowan Old Style", Georgia, Cambria, "Times New Roman", serif';

  const palette =
    settings.theme === 'dark'
      ? { bg: '#141413', fg: '#e6e2da', link: '#6ec4ba' }
      : settings.theme === 'sepia'
        ? { bg: '#f3ead8', fg: '#2c2419', link: '#7a4b1e' }
        : { bg: '#faf8f5', fg: '#1b1a18', link: '#1c4e4a' };

  return `
    html, body {
      background: ${palette.bg} !important;
      color: ${palette.fg} !important;
      font-family: ${family} !important;
      font-size: ${settings.fontSize}px !important;
      line-height: ${settings.lineHeight} !important;
      text-rendering: optimizeSpeed;
      -webkit-font-smoothing: antialiased;
    }
    p, li, blockquote, dd {
      line-height: ${settings.lineHeight} !important;
    }
    a { color: ${palette.link} !important; }
    img, svg { max-width: 100% !important; height: auto !important; }
  `;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  settings,
  lexemes,
  onUpdateSettings,
  onVocabChanged,
  onOpenSettings,
  onClose,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);
  const activeDocRef = useRef<Document | null>(null);
  const cancelDecorateRef = useRef<(() => void) | null>(null);
  const ttsRef = useRef<ReadAlongController | null>(null);

  const [loadingBook, setLoadingBook] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [toc, setToc] = useState<TocEntry[]>([]);

  // Location & comprehension state
  const [progressFraction, setProgressFraction] = useState(book.progressFraction || 0);
  const [chapterIndex, setChapterIndex] = useState(book.currentChapter || 0);
  const [chapterTitle, setChapterTitle] = useState(book.chapterTitle || book.title);
  const [comprehension, setComprehension] = useState<ComprehensionScore | null>(null);

  // Lookup popover state
  const [lookupState, setLookupState] = useState<{
    term: string;
    sentence: string;
    anchorRect: { x: number; y: number; width: number; height: number };
    blockEl: HTMLElement | null;
    loading: boolean;
    result: LookupResult | null;
    error: string | null;
  } | null>(null);

  // Plain English Simplifier state
  const [simplifyState, setSimplifyState] = useState<{
    originalText: string;
    loading: boolean;
    result: SimplifyResult | null;
    error: string | null;
  } | null>(null);

  // Warm-up brief drawer state
  const [warmupOpen, setWarmupOpen] = useState(false);
  const [warmupBrief, setWarmupBrief] = useState<WarmupBrief | null>(null);
  const [warmupLoading, setWarmupLoading] = useState(false);
  const [warmupError, setWarmupError] = useState<string | null>(null);

  // TTS state
  const [ttsOpen, setTtsOpen] = useState(false);
  const [ttsState, setTtsState] = useState({
    playing: false,
    rate: settings.ttsRate || 1.15,
    currentIndex: 0,
    total: 0,
    currentText: '',
  });

  // Reading telemetry refs (zero re-renders while reading!)
  const sessionStartRef = useRef<number>(Date.now());
  const pagesTurnedRef = useRef<number>(0);
  const lookupsCountRef = useRef<number>(0);
  const latestProgressRef = useRef<{
    progressCfi: string;
    progressFraction: number;
    currentChapter: number;
    chapterTitle: string;
  } | null>(null);
  const progressTimerRef = useRef<number | null>(null);

  // Memoized fast lookup sets
  const { knownLemmas, learningLemmas } = useMemo(() => {
    const known = new Set<string>();
    const learning = new Set<string>();
    for (const l of lexemes) {
      if (l.status === 'KNOWN') {
        known.add(l.lemma);
        known.add(l.term.toLowerCase());
      } else if (l.status === 'LEARNING') {
        learning.add(l.lemma);
        learning.add(l.term.toLowerCase());
      }
    }
    return { knownLemmas: known, learningLemmas: learning };
  }, [lexemes]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const knownRef = useRef(knownLemmas);
  knownRef.current = knownLemmas;
  const learningRef = useRef(learningLemmas);
  learningRef.current = learningLemmas;
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;

  // Flush progress & reading session telemetry
  const flushProgressNow = useCallback(() => {
    if (progressTimerRef.current) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    const p = latestProgressRef.current;
    if (p && p.progressCfi) {
      void api.saveProgress(book.id, p);
    }
  }, [book.id]);

  const flushReadingSession = useCallback(() => {
    const now = Date.now();
    const durationSec = Math.round((now - sessionStartRef.current) / 1000);
    if (durationSec < 15) return; // Ignore brief peeks
    // Estimate words read from page turns (~260 words/screen) with sensible bounds
    const estimatedWords = Math.max(
      pagesTurnedRef.current * 240,
      Math.round((durationSec / 60) * 160)
    );
    void api.recordSession({
      bookId: book.id,
      startedAt: sessionStartRef.current,
      endedAt: now,
      durationSec,
      wordsRead: estimatedWords,
      lookupsCount: lookupsCountRef.current,
    });
    sessionStartRef.current = now;
    pagesTurnedRef.current = 0;
    lookupsCountRef.current = 0;
  }, [book.id]);

  // Trigger 1-tap contextual lookup
  const runLookup = useCallback(
    async (
      term: string,
      sentence: string,
      anchorRect: { x: number; y: number; width: number; height: number },
      blockEl: HTMLElement | null
    ) => {
      tapHaptic();
      lookupsCountRef.current += 1;
      setLookupState({
        term,
        sentence,
        anchorRect,
        blockEl,
        loading: true,
        result: null,
        error: null,
      });

      try {
        const res = await api.aiLookup({
          term,
          sentence,
          bookId: book.id,
          bookTitle: book.title,
          chapterIndex: chapterIndexRef.current,
          cfi: latestProgressRef.current?.progressCfi,
          nativeLang: settingsRef.current.nativeLang,
          autoCapture: true,
        });

        setLookupState((prev) =>
          prev && prev.term === term ? { ...prev, loading: false, result: res } : prev
        );

        // Immediately underline the newly captured word in the live chapter DOM
        if (activeDocRef.current) {
          updateWordStatusInDocument(activeDocRef.current, res.lemma || normalizeLemma(term), 'LEARNING');
        }
        onVocabChanged();
      } catch (err) {
        setLookupState((prev) =>
          prev && prev.term === term
            ? {
                ...prev,
                loading: false,
                error: err instanceof Error ? err.message : 'Lookup failed',
              }
            : prev
        );
      }
    },
    [book.id, book.title, onVocabChanged]
  );

  // Trigger Plain English sentence simplifier
  const runSimplify = useCallback(
    async (text: string, blockEl: HTMLElement | null) => {
      const clean = text.trim();
      if (!clean) return;
      setLookupState(null);
      setSimplifyState({ originalText: clean, loading: true, result: null, error: null });
      try {
        const res = await api.aiSimplify({
          text: clean,
          nativeLang: settingsRef.current.nativeLang,
        });
        setSimplifyState({ originalText: clean, loading: false, result: res, error: null });
        if (blockEl && blockEl.isConnected) {
          insertInlineSimplification(blockEl, res.simplified, res.keyTakeaway);
        }
      } catch (err) {
        setSimplifyState({
          originalText: clean,
          loading: false,
          result: null,
          error: err instanceof Error ? err.message : 'Simplification failed',
        });
      }
    },
    []
  );

  // Convert iframe-local rect to top-window viewport coordinates
  const toViewportRect = (doc: Document, rect: DOMRect) => {
    const iframe = doc.defaultView?.frameElement as HTMLElement | null;
    const frameRect = iframe ? iframe.getBoundingClientRect() : { left: 0, top: 0 };
    return {
      x: frameRect.left + rect.left,
      y: frameRect.top + rect.top,
      width: rect.width || 40,
      height: rect.height || 20,
    };
  };

  // Mount & initialize Readest foliate-js view
  useEffect(() => {
    let disposed = false;
    const host = hostRef.current;
    if (!host) return;

    const controller = new ReadAlongController();
    controller.setRate(settingsRef.current.ttsRate || 1.15);
    controller.onStateChange((st) => setTtsState(st));
    controller.onSectionEnd(() => {
      if (viewRef.current) {
        void viewRef.current.next().then(() => {
          window.setTimeout(() => {
            if (activeDocRef.current) {
              controller.loadDocument(activeDocRef.current);
              controller.play(0);
            }
          }, 250);
        });
      }
    });
    ttsRef.current = controller;

    const applyRendererSettings = (view: any, st: UserSettings) => {
      if (!view?.renderer) return;
      const isWide = window.innerWidth >= 900;
      const cols = st.twoPageSpread && isWide ? '2' : '1';
      view.renderer.setAttribute('max-column-count', cols);
      view.renderer.setAttribute('gap', isWide ? '6%' : '4%');
      view.renderer.setAttribute('max-inline-size', isWide ? '720px' : '680px');
      view.renderer.setStyles?.(buildReaderCss(st));
    };

    const mountBook = async () => {
      try {
        setLoadingBook(true);
        setLoadError(null);

        // 1. Fetch book binary (IndexedDB cache first, then R2)
        const [{ buffer, mimeType }] = await Promise.all([
          api.fetchBookFile(book.id),
          import('@foliate/view.js'),
        ]);
        if (disposed) return;

        const ext = book.format === 'article' || book.format === 'text' ? 'epub' : book.format;
        const file = new File([buffer], `${book.id}.${ext}`, {
          type: mimeType || (ext === 'pdf' ? 'application/pdf' : 'application/epub+zip'),
        });

        host.innerHTML = '';
        const view = document.createElement('foliate-view') as any;
        view.style.width = '100%';
        view.style.height = '100%';
        view.style.display = 'block';
        host.appendChild(view);
        viewRef.current = view;

        // Listen for chapter load events
        view.addEventListener('load', (e: CustomEvent<{ doc: Document; index: number }>) => {
          const { doc, index } = e.detail;
          activeDocRef.current = doc;
          setChapterIndex(index);
          setWarmupBrief(null);

          // Inject styles & mode class
          injectReaderOverlayStyles(doc, settingsRef.current.readingMode, settingsRef.current.theme);
          setReaderBodyMode(doc, settingsRef.current.readingMode);

          // Lazy time-sliced word status highlighting for Learning words
          cancelDecorateRef.current?.();
          cancelDecorateRef.current = decorateLearningWords(doc, learningRef.current);

          // Compute instant Chapter Comprehension Score (% Known Words)
          const rawText = doc.body?.innerText || '';
          setComprehension(
            computeComprehensionScore(rawText, knownRef.current, learningRef.current)
          );

          // Load chapter into Read-Along TTS controller
          controller.loadDocument(doc);

          // Attach lightweight 1-tap lookup & edge-tap pagination inside iframe
          let pointerDownPos = { x: 0, y: 0, t: 0 };
          doc.addEventListener('pointerdown', (ev: PointerEvent) => {
            pointerDownPos = { x: ev.clientX, y: ev.clientY, t: Date.now() };
          });

          doc.addEventListener('pointerup', (ev: PointerEvent) => {
            const targetEl = ev.target as HTMLElement | null;
            if (targetEl?.closest('a[href], button, .cr-simplify-inline')) return;

            const sel = doc.getSelection();
            const selectedText = sel?.toString().trim() ?? '';

            // 1. Multi-word phrase or sentence selection (2-5 words -> lookup, >6 words -> simplify!)
            if (selectedText.length > 0 && selectedText.length <= 600) {
              const wordCount = selectedText.split(/\s+/).length;
              const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
              const rect = range?.getBoundingClientRect();
              const blockEl =
                (range?.commonAncestorContainer?.nodeType === Node.ELEMENT_NODE
                  ? (range.commonAncestorContainer as HTMLElement)
                  : range?.commonAncestorContainer?.parentElement
                )?.closest('p, li, blockquote, div') as HTMLElement | null;

              if (wordCount > 6) {
                void runSimplify(selectedText, blockEl);
                return;
              }
              if (wordCount >= 1 && rect) {
                const sentence = blockEl?.innerText?.trim() || selectedText;
                void runLookup(selectedText, sentence, toViewportRect(doc, rect), blockEl);
                return;
              }
            }

            // 2. Quick single tap (not a drag/scroll)
            const dx = Math.abs(ev.clientX - pointerDownPos.x);
            const dy = Math.abs(ev.clientY - pointerDownPos.y);
            if (dx > 10 || dy > 10) return;

            // Check viewport tap zones on touch/narrow screens (left 12% = prev, right 12% = next)
            const iframe = doc.defaultView?.frameElement as HTMLElement | null;
            const frameRect = iframe?.getBoundingClientRect();
            const absX = (frameRect?.left ?? 0) + ev.clientX;
            const edgeThreshold = Math.min(64, window.innerWidth * 0.1);
            if (absX < edgeThreshold) {
              setLookupState(null);
              void view.prev();
              return;
            }
            if (absX > window.innerWidth - edgeThreshold) {
              setLookupState(null);
              void view.next();
              return;
            }

            // Otherwise: 1-Tap Contextual Word Lookup!
            const hit = extractTapTarget(doc, ev.clientX, ev.clientY);
            if (hit && hit.term.length >= 2) {
              void runLookup(hit.term, hit.sentence, toViewportRect(doc, hit.rect), hit.blockEl);
            } else {
              setLookupState(null);
              setChromeVisible((v) => !v);
            }
          });
        });

        // Listen for relocation / page turns
        view.addEventListener('relocate', (e: CustomEvent<any>) => {
          const detail = e.detail;
          pagesTurnedRef.current += 1;
          const frac = typeof detail.fraction === 'number' ? detail.fraction : 0;
          const label = detail.tocItem?.label || book.title;
          const idx = typeof detail.index === 'number' ? detail.index : chapterIndexRef.current;

          setProgressFraction(frac);
          setChapterIndex(idx);
          if (label) setChapterTitle(label);

          if (detail.cfi) {
            latestProgressRef.current = {
              progressCfi: detail.cfi,
              progressFraction: frac,
              currentChapter: idx,
              chapterTitle: label,
            };
            // Debounced progress sync to Cloudflare D1
            if (progressTimerRef.current) window.clearTimeout(progressTimerRef.current);
            progressTimerRef.current = window.setTimeout(() => {
              flushProgressNow();
            }, 4000);
          }
        });

        await view.open(file);
        if (disposed) {
          view.close();
          return;
        }

        applyRendererSettings(view, settingsRef.current);
        setToc(view.book?.toc ?? []);

        await view.init({
          lastLocation: book.progressCfi || undefined,
          showTextStart: !book.progressCfi,
        });

        setLoadingBook(false);
      } catch (err) {
        if (!disposed) {
          setLoadError(err instanceof Error ? err.message : 'Failed to open book');
          setLoadingBook(false);
        }
      }
    };

    void mountBook();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushProgressNow();
        flushReadingSession();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onVisibility);
      cancelDecorateRef.current?.();
      controller.destroy();
      flushProgressNow();
      flushReadingSession();
      try {
        viewRef.current?.close?.();
      } catch {
        // Ignore cleanup errors
      }
      viewRef.current = null;
      activeDocRef.current = null;
    };
  }, [book.id, book.format, book.progressCfi, book.title, flushProgressNow, flushReadingSession, runLookup, runSimplify]);

  // Live-update typography/theme/spread without reloading the book
  useEffect(() => {
    const view = viewRef.current;
    if (view?.renderer) {
      const isWide = window.innerWidth >= 900;
      view.renderer.setAttribute('max-column-count', settings.twoPageSpread && isWide ? '2' : '1');
      view.renderer.setStyles?.(buildReaderCss(settings));
    }
    if (activeDocRef.current) {
      injectReaderOverlayStyles(activeDocRef.current, settings.readingMode, settings.theme);
      setReaderBodyMode(activeDocRef.current, settings.readingMode);
    }
    ttsRef.current?.setRate(settings.ttsRate);
  }, [settings]);

  // Keyboard shortcuts for Desktop Monitor & iPad Magic Keyboard
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        setLookupState(null);
        void viewRef.current?.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setLookupState(null);
        void viewRef.current?.prev();
      } else if (e.key === 'f' && !e.metaKey && !e.ctrlKey) {
        const nextMode: ReadingMode = settingsRef.current.readingMode === 'flow' ? 'deep' : 'flow';
        onUpdateSettings({ readingMode: nextMode });
      } else if (e.key === 'Escape') {
        setLookupState(null);
        setSimplifyState(null);
        setTocOpen(false);
        setWarmupOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onUpdateSettings]);

  const handleGenerateWarmup = async () => {
    const doc = activeDocRef.current;
    if (!doc) return;
    setWarmupLoading(true);
    setWarmupError(null);
    try {
      const text = doc.body?.innerText || '';
      const brief = await api.aiWarmup({
        bookId: book.id,
        chapterKey: `ch-${chapterIndex}`,
        chapterTitle,
        chapterText: text.slice(0, 12000),
      });
      setWarmupBrief(brief);
    } catch (err) {
      setWarmupError(err instanceof Error ? err.message : 'Could not generate warm-up brief');
    } finally {
      setWarmupLoading(false);
    }
  };

  const handleToggleMode = () => {
    tapHaptic();
    const nextMode: ReadingMode = settings.readingMode === 'flow' ? 'deep' : 'flow';
    onUpdateSettings({ readingMode: nextMode });
  };

  const handleToggleTts = () => {
    tapHaptic();
    if (!ttsOpen) {
      setTtsOpen(true);
      if (activeDocRef.current) {
        ttsRef.current?.loadDocument(activeDocRef.current);
      }
      ttsRef.current?.play();
    } else {
      ttsRef.current?.stop();
      setTtsOpen(false);
    }
  };

  const handleSimplifySelectionOrChapter = () => {
    const doc = activeDocRef.current;
    if (!doc) return;
    const sel = doc.getSelection()?.toString().trim();
    if (sel && sel.length > 10) {
      void runSimplify(sel, null);
      return;
    }
    // Fallback: simplify first visible substantial paragraph
    const paras = Array.from(doc.querySelectorAll('p')).filter(
      (p) => (p.innerText?.trim().length ?? 0) > 60
    );
    const targetP = paras[0] as HTMLElement | undefined;
    if (targetP) {
      void runSimplify(targetP.innerText, targetP);
    }
  };

  const handleSavePhrase = async (phrase: string, meaning: string) => {
    if (!lookupState) return;
    await api.captureVocab({
      term: phrase,
      contextualDefinition: meaning,
      simpleEnglish: meaning,
      nativeGloss: lookupState.result?.nativeGloss || '',
      nativeLang: settings.nativeLang,
      sentence: lookupState.sentence,
      bookId: book.id,
      chapterIndex,
      cfi: latestProgressRef.current?.progressCfi,
    });
    onVocabChanged();
  };

  const handleMarkKnown = async (lexemeId: string) => {
    const updated = await api.updateVocabStatus(lexemeId, 'KNOWN');
    if (activeDocRef.current) {
      updateWordStatusInDocument(activeDocRef.current, updated.lemma, 'KNOWN');
    }
    onVocabChanged();
  };

  const pct = Math.round(progressFraction * 100);
  const isFlow = settings.readingMode === 'flow';

  return (
    <div className={`cr-reader-shell ${isFlow ? 'cr-shell-flow' : 'cr-shell-deep'}`}>
      {/* Top Reader Toolbar (minimizes cleanly in Flow Mode) */}
      <header className={`cr-reader-topbar ${chromeVisible ? 'visible' : 'hidden'}`}>
        <div className="cr-reader-bar-left">
          <button
            type="button"
            className="cr-icon-btn"
            onClick={() => {
              flushProgressNow();
              flushReadingSession();
              onClose();
            }}
            aria-label="Back to library"
            title="Back to library"
          >
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            className="cr-icon-btn"
            onClick={() => setTocOpen(true)}
            aria-label="Table of contents"
            title="Table of contents"
          >
            <List size={18} />
          </button>
          <div className="cr-reader-title-meta">
            <span className="cr-reader-book-title">{book.title}</span>
            <span className="cr-reader-chapter-title">{chapterTitle}</span>
          </div>
        </div>

        <div className="cr-reader-bar-right">
          {/* Two-Speed Mode Toggle: Flow vs Deep Study */}
          <button
            type="button"
            className={`cr-mode-toggle ${isFlow ? 'flow' : 'deep'}`}
            onClick={handleToggleMode}
            title="Switch between Flow Mode (fast, minimal) and Deep Study Mode (underlines & active mining) [F]"
          >
            {isFlow ? <Zap size={14} /> : <BookOpen size={14} />}
            <span>{isFlow ? 'Flow' : 'Deep Study'}</span>
          </button>

          {/* Pre-Chapter Warm-Up + Comprehension Score */}
          <button
            type="button"
            className="cr-btn cr-btn-xs cr-btn-secondary"
            onClick={() => setWarmupOpen(true)}
            title="30-Second Pre-Chapter Warm-Up Brief & Chapter Comprehension Score"
          >
            <Sparkles size={14} />
            <span className="cr-hide-sm">Warm-Up</span>
            {comprehension && (
              <span className="cr-comp-badge">{comprehension.knownPercentage}%</span>
            )}
          </button>

          {!isFlow && (
            <button
              type="button"
              className="cr-icon-btn"
              onClick={handleSimplifySelectionOrChapter}
              title="Plain English Simplifier (highlight dense text or click)"
              aria-label="Plain English Simplifier"
            >
              <Wand2 size={17} />
            </button>
          )}

          <button
            type="button"
            className={`cr-icon-btn ${ttsOpen ? 'active' : ''}`}
            onClick={handleToggleTts}
            title="Synchronized Read-Along (TTS)"
            aria-label="Synchronized Read-Along"
          >
            <Headphones size={17} />
          </button>

          <button
            type="button"
            className="cr-icon-btn"
            onClick={onOpenSettings}
            title="Typography & Reader Settings"
            aria-label="Settings"
          >
            <Settings size={17} />
          </button>
        </div>
      </header>

      {/* Main Readest foliate-js Canvas */}
      <main className="cr-reader-stage">
        {loadingBook && (
          <div className="cr-reader-overlay-msg">
            <span className="cr-dot-pulse" />
            <p>Opening book…</p>
          </div>
        )}
        {loadError && (
          <div className="cr-reader-overlay-msg">
            <p className="cr-popover-error">{loadError}</p>
            <button type="button" className="cr-btn cr-btn-secondary" onClick={onClose}>
              Back to Library
            </button>
          </div>
        )}

        <button
          type="button"
          className="cr-page-nav cr-page-nav-prev"
          onClick={() => {
            setLookupState(null);
            void viewRef.current?.prev();
          }}
          aria-label="Previous page"
        >
          <ChevronLeft size={20} />
        </button>

        <div ref={hostRef} className="cr-foliate-host" />

        <button
          type="button"
          className="cr-page-nav cr-page-nav-next"
          onClick={() => {
            setLookupState(null);
            void viewRef.current?.next();
          }}
          aria-label="Next page"
        >
          <ChevronRight size={20} />
        </button>
      </main>

      {/* Synchronized Read-Along TTS Bar */}
      {ttsOpen && (
        <TtsBar
          playing={ttsState.playing}
          rate={ttsState.rate}
          currentIndex={ttsState.currentIndex}
          total={ttsState.total}
          currentText={ttsState.currentText}
          onTogglePlay={() => {
            if (ttsState.playing) ttsRef.current?.pause();
            else ttsRef.current?.play();
          }}
          onPrev={() => ttsRef.current?.prev()}
          onNext={() => ttsRef.current?.next()}
          onRateChange={(r) => {
            ttsRef.current?.setRate(r);
            onUpdateSettings({ ttsRate: r });
          }}
          onStop={() => {
            ttsRef.current?.stop();
            setTtsOpen(false);
          }}
        />
      )}

      {/* Plain English Simplifier Sheet */}
      {simplifyState && (
        <SimplifyBar
          originalText={simplifyState.originalText}
          loading={simplifyState.loading}
          result={simplifyState.result}
          error={simplifyState.error}
          onClose={() => setSimplifyState(null)}
        />
      )}

      {/* Bottom Progress Scrub Bar */}
      <footer className={`cr-reader-bottombar ${chromeVisible ? 'visible' : 'hidden'}`}>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(progressFraction * 1000)}
          onChange={(e) => {
            const frac = Number(e.target.value) / 1000;
            setProgressFraction(frac);
            void viewRef.current?.goToFraction?.(frac);
          }}
          aria-label="Reading progress"
          className="cr-scrub-slider"
        />
        <div className="cr-reader-foot-meta">
          <span>{pct}% read</span>
          <span>Tap any word for &lt;1s lookup · Highlight sentence to simplify</span>
        </div>
      </footer>

      {/* 1-Tap Contextual Lookup Popover */}
      {lookupState && (
        <LookupPopover
          term={lookupState.term}
          sentence={lookupState.sentence}
          anchorRect={lookupState.anchorRect}
          loading={lookupState.loading}
          result={lookupState.result}
          error={lookupState.error}
          onSavePhrase={handleSavePhrase}
          onMarkKnown={handleMarkKnown}
          onSimplifySentence={() => void runSimplify(lookupState.sentence, lookupState.blockEl)}
          onClose={() => setLookupState(null)}
        />
      )}

      {/* Pre-Chapter Warm-Up Brief Drawer */}
      {warmupOpen && (
        <WarmupDrawer
          chapterTitle={chapterTitle}
          comprehension={comprehension}
          brief={warmupBrief}
          loading={warmupLoading}
          error={warmupError}
          onGenerate={() => void handleGenerateWarmup()}
          onClose={() => setWarmupOpen(false)}
        />
      )}

      {/* Table of Contents Drawer */}
      {tocOpen && (
        <div className="cr-drawer-backdrop" onClick={() => setTocOpen(false)}>
          <aside className="cr-drawer cr-drawer-left" onClick={(e) => e.stopPropagation()}>
            <div className="cr-drawer-header">
              <h3 className="cr-drawer-title">Contents</h3>
              <button type="button" className="cr-icon-btn" onClick={() => setTocOpen(false)} aria-label="Close TOC">
                <X size={18} />
              </button>
            </div>
            <div className="cr-drawer-body">
              {toc.length === 0 ? (
                <p className="cr-muted">No table of contents in this document.</p>
              ) : (
                <ul className="cr-toc-list">
                  {toc.map((item, idx) => (
                    <li key={`${item.href}-${idx}`}>
                      <button
                        type="button"
                        className="cr-toc-item"
                        onClick={() => {
                          void viewRef.current?.goTo(item.href, { focus: true });
                          setTocOpen(false);
                        }}
                      >
                        {item.label}
                      </button>
                      {item.subitems && item.subitems.length > 0 && (
                        <ul className="cr-toc-sublist">
                          {item.subitems.map((sub, sidx) => (
                            <li key={`${sub.href}-${sidx}`}>
                              <button
                                type="button"
                                className="cr-toc-item"
                                onClick={() => {
                                  void viewRef.current?.goTo(sub.href, { focus: true });
                                  setTocOpen(false);
                                }}
                              >
                                {sub.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
