import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleAlert,
  CircleCheck,
  Eye,
  Flame,
  LoaderCircle,
  Medal,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { api } from '../lib/api';
import { pronounceWord, tapHaptic } from '../lib/platform';
import { buildClozeSentence, escapeRegExp } from '@shared/text';
import { previewIntervals } from '@shared/fsrs';
import { SUPPORTED_LANGUAGES } from '@shared/types';
import type { FSRSRating, ReviewCard } from '@shared/types';

interface ReviewViewProps {
  onVocabChanged?: () => void;
}

interface SessionStats {
  reviewed: number;
  graduated: number;
  again: number;
}

const RATING_LABEL: Record<FSRSRating, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

const EMPTY_STATS: SessionStats = { reviewed: 0, graduated: 0, again: 0 };

function ClozeSentence({ text }: { text: string }) {
  const parts = text.split(/_{2,}/g);
  return (
    <span className="cr-review-cloze-text">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <span className="cr-review-blank" aria-label="missing word">
              <span />
            </span>
          )}
        </Fragment>
      ))}
    </span>
  );
}

function HighlightedSentence({ text, term }: { text: string; term: string }) {
  if (!term.trim()) return <>{text}</>;
  const matcher = new RegExp(`(${escapeRegExp(term.trim())})`, 'gi');
  const parts = text.split(matcher);
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === term.trim().toLowerCase() ? (
          <mark key={i} className="cr-review-mark">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </>
  );
}

function pluralize(n: number, singular: string, plural = `${singular}s`) {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function ReviewView({ onVocabChanged }: ReviewViewProps) {
  const [queue, setQueue] = useState<ReviewCard[]>([]);
  const [totalDue, setTotalDue] = useState(0);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [revealed, setRevealed] = useState(false);
  const [inFlight, setInFlight] = useState<FSRSRating | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [fresh, setFresh] = useState<{ sentence: string; cloze: string } | null>(null);
  const [freshLoading, setFreshLoading] = useState(false);
  const [freshError, setFreshError] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  const [stats, setStats] = useState<SessionStats>(EMPTY_STATS);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);

  const toastTimer = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);

  const current = queue[index] ?? null;
  const completed = !loading && !error && queue.length > 0 && index >= queue.length;
  const empty = !loading && !error && queue.length === 0;

  activeIdRef.current = current?.lexeme.id ?? null;

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    setActionError(null);
    setRevealed(false);
    setFresh(null);
    setShowOriginal(false);
    setToast(null);
    setStats(EMPTY_STATS);
    try {
      const result = await api.getReviewQueue();
      setQueue(result.cards);
      setTotalDue(result.totalDue);
      setIndex(0);
      setStartedAt(result.cards.length > 0 ? Date.now() : null);
    } catch {
      setError('Could not load your review queue. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  // Reset per-card interactive state whenever the card changes.
  useEffect(() => {
    setRevealed(false);
    setFresh(null);
    setFreshLoading(false);
    setFreshError(null);
    setShowOriginal(false);
    setActionError(null);
  }, [current?.lexeme.id]);

  const showToast = useCallback((title: string, body: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast({ title, body });
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const reveal = useCallback(() => {
    setRevealed(true);
    try {
      tapHaptic();
    } catch {
      /* Haptics are a progressive enhancement. */
    }
  }, []);

  const rate = useCallback(
    async (rating: FSRSRating) => {
      if (!current || !revealed || inFlight !== null) return;
      setInFlight(rating);
      setActionError(null);
      try {
        const result = await api.rateReviewCard(current.lexeme.id, rating);
        setStats((prev) => ({
          reviewed: prev.reviewed + 1,
          graduated: prev.graduated + (result.graduatedToKnown ? 1 : 0),
          again: prev.again + (rating === 1 ? 1 : 0),
        }));
        if (result.graduatedToKnown) {
          try {
            tapHaptic();
          } catch {
            /* noop */
          }
          showToast(
            `“${result.lexeme.term}” is now Known`,
            `Next check in ${pluralize(Math.max(1, result.intervalDays), 'day')}.`
          );
        }
        onVocabChanged?.();
        setRevealed(false);
        setFresh(null);
        setShowOriginal(false);
        setActionError(null);
        setIndex((i) => i + 1);
      } catch {
        setActionError('Could not save that rating. Check your connection and try again.');
      } finally {
        setInFlight(null);
      }
    },
    [current, inFlight, onVocabChanged, revealed, showToast]
  );

  const loadFreshContext = useCallback(async () => {
    if (!current || freshLoading) return;
    const id = current.lexeme.id;
    setFreshLoading(true);
    setFreshError(null);
    try {
      const result = await api.getFreshContext(id);
      if (activeIdRef.current === id) {
        setFresh(result);
        setShowOriginal(false);
      }
    } catch {
      if (activeIdRef.current === id) {
        setFreshError('Fresh context is unavailable right now.');
      }
    } finally {
      setFreshLoading(false);
    }
  }, [current, freshLoading]);

  const speak = useCallback(() => {
    if (!current) return;
    void pronounceWord(current.lexeme.term).catch(() =>
      setActionError('Audio is unavailable right now.')
    );
  }, [current]);

  // Space reveals, 1–4 rate. Built for monitor and iPad keyboard users.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (!current || completed || loading || inFlight !== null) return;

      if (event.code === 'Space' || event.key === ' ') {
        if (!revealed) {
          event.preventDefault();
          reveal();
        }
        return;
      }

      if (revealed && ['1', '2', '3', '4'].includes(event.key)) {
        event.preventDefault();
        void rate(Number(event.key) as FSRSRating);
      }
    }

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [completed, current, inFlight, loading, rate, reveal, revealed]);

  const intervals = useMemo(
    () => (current ? previewIntervals(current.lexeme.fsrs) : null),
    [current]
  );

  const lexeme = current?.lexeme;
  const originalSentence = current?.context?.sentenceText || lexeme?.exampleSentence || '';
  const originalCloze =
    current?.context?.clozeMaskedSentence ||
    (lexeme ? buildClozeSentence(originalSentence, lexeme.term) : '');
  const freshActive = fresh !== null && !showOriginal;
  const frontCloze = freshActive
    ? fresh.cloze || (lexeme ? buildClozeSentence(fresh.sentence, lexeme.term) : '')
    : originalCloze;

  const nativeLabel =
    SUPPORTED_LANGUAGES.find((lang) => lang.code === lexeme?.nativeLang)?.label ?? 'Native';
  const showNative = Boolean(lexeme?.nativeGloss) && lexeme?.nativeLang !== 'none';
  const isRepeatOffender = (lexeme?.lookupCount ?? 0) >= 2;
  const progressPct = queue.length > 0 ? Math.min(100, (index / queue.length) * 100) : 0;
  const elapsedMinutes =
    startedAt !== null ? Math.max(1, Math.round((Date.now() - startedAt) / 60_000)) : 1;

  return (
    <div className="cr-review">
      <style>{REVIEW_STYLES}</style>

      <header className="cr-review-head">
        <div>
          <p className="cr-review-eyebrow">Daily review</p>
          <h1 className="cr-review-title">5-Minute FSRS Review</h1>
          <p className="cr-review-sub">
            {loading
              ? 'Gathering your cards…'
              : completed
                ? 'One clean loop, finished.'
                : empty
                  ? 'Nothing due right now.'
                  : `${pluralize(queue.length, 'card')} from your reading · about 5 minutes`}
          </p>
        </div>
        <div className="cr-review-head-side">
          <span className="cr-review-due" title="Cards due today">
            <Flame size={14} aria-hidden="true" />
            {totalDue} due
          </span>
          <button
            type="button"
            className="cr-review-icon-btn"
            onClick={() => void loadQueue()}
            aria-label="Refresh review queue"
            title="Refresh review queue"
            disabled={loading}
          >
            <RefreshCw size={16} aria-hidden="true" className={loading ? 'cr-review-spin' : ''} />
          </button>
        </div>
      </header>

      {loading && (
        <div className="cr-review-skeleton" role="status" aria-live="polite">
          <span className="cr-review-sr">Loading your review queue…</span>
          <div className="cr-review-skel-line is-short" />
          <div className="cr-review-skel-line" />
          <div className="cr-review-skel-line is-medium" />
          <div className="cr-review-skel-actions" />
        </div>
      )}

      {!loading && error && (
        <div className="cr-review-state" role="alert">
          <span className="cr-review-state-icon is-error">
            <CircleAlert size={22} aria-hidden="true" />
          </span>
          <h2>Review queue unavailable</h2>
          <p>{error}</p>
          <button type="button" className="cr-review-primary" onClick={() => void loadQueue()}>
            Try again
          </button>
        </div>
      )}

      {!loading && !error && empty && (
        <div className="cr-review-state">
          <span className="cr-review-state-icon">
            <CircleCheck size={24} aria-hidden="true" />
          </span>
          <h2>You’re all caught up</h2>
          <p>
            No cards are due today. Keep reading — new words land here right when your memory
            needs a nudge.
          </p>
          <button type="button" className="cr-review-secondary" onClick={() => void loadQueue()}>
            <RefreshCw size={15} aria-hidden="true" />
            Check again
          </button>
        </div>
      )}

      {!loading && !error && completed && (
        <section className="cr-review-done" aria-labelledby="cr-review-done-title">
          <span className="cr-review-done-badge">
            <Medal size={26} aria-hidden="true" />
          </span>
          <p className="cr-review-eyebrow">Queue cleared</p>
          <h2 id="cr-review-done-title" className="cr-review-done-title">
            That’s the loop for today.
          </h2>
          <p className="cr-review-done-copy">
            A small, honest session. The words you struggled with will come back sooner; the ones
            that clicked will wait a little longer.
          </p>

          <dl className="cr-review-stats">
            <div>
              <dt>Reviewed</dt>
              <dd>{stats.reviewed}</dd>
            </div>
            <div>
              <dt>Graduated</dt>
              <dd>{stats.graduated}</dd>
            </div>
            <div>
              <dt>Again</dt>
              <dd>{stats.again}</dd>
            </div>
            <div>
              <dt>Minutes</dt>
              <dd>{elapsedMinutes}</dd>
            </div>
          </dl>

          <button type="button" className="cr-review-secondary" onClick={() => void loadQueue()}>
            <RefreshCw size={15} aria-hidden="true" />
            Check for more cards
          </button>
        </section>
      )}

      {!loading && !error && current && !completed && (
        <>
          <div className="cr-review-progress-wrap">
            <div className="cr-review-progress-meta">
              <span>
                Card <b>{index + 1}</b> of {queue.length}
              </span>
              <span>{Math.round(progressPct)}%</span>
            </div>
            <div
              className="cr-review-progress"
              role="progressbar"
              aria-label="Review progress"
              aria-valuemin={0}
              aria-valuemax={queue.length}
              aria-valuenow={index}
            >
              <span style={{ width: `${progressPct}%` }} />
            </div>
          </div>

          <article className={`cr-review-card ${revealed ? 'is-revealed' : ''}`}>
            <div className="cr-review-card-top">
              {isRepeatOffender ? (
                <span className="cr-review-repeat" title="You have looked this word up repeatedly">
                  <Flame size={13} aria-hidden="true" />
                  Looked up {lexeme!.lookupCount}× · High Priority
                </span>
              ) : (
                <span className="cr-review-source">
                  {current.isFreshContextEligible ? 'Mature card' : 'From your reading'}
                </span>
              )}

              {current.isFreshContextEligible && (
                <div className="cr-review-fresh-controls">
                  {freshActive && (
                    <span className="cr-review-fresh-badge">
                      <Sparkles size={12} aria-hidden="true" />
                      New context
                    </span>
                  )}
                  <button
                    type="button"
                    className="cr-review-fresh-btn"
                    onClick={() => void loadFreshContext()}
                    disabled={freshLoading}
                  >
                    {freshLoading ? (
                      <LoaderCircle size={13} className="cr-review-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles size={13} aria-hidden="true" />
                    )}
                    {freshActive ? 'Another context' : 'Fresh Context Check'}
                  </button>
                  {fresh !== null && (
                    <button
                      type="button"
                      className="cr-review-link-btn"
                      onClick={() => setShowOriginal((value) => !value)}
                    >
                      {showOriginal ? 'Use new context' : 'Show original'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {freshError && <p className="cr-review-inline-error">{freshError}</p>}

            {!revealed ? (
              <div className="cr-review-front" onClick={reveal}>
                {frontCloze.trim() ? (
                  <p className="cr-review-cloze">
                    <ClozeSentence text={frontCloze} />
                  </p>
                ) : (
                  <p className="cr-review-no-context">
                    No saved sentence for this card. Recall what the word means, then reveal.
                  </p>
                )}

                {lexeme?.simpleEnglish && (
                  <p className="cr-review-hint">
                    <Eye size={13} aria-hidden="true" />
                    <span>Hint: {lexeme.simpleEnglish}</span>
                  </p>
                )}

                <div className="cr-review-reveal-row">
                  <button type="button" className="cr-review-reveal-btn" onClick={reveal}>
                    <RotateCcw size={16} aria-hidden="true" />
                    Tap to reveal
                    <span className="cr-review-kbd">Space</span>
                  </button>
                </div>

                <p className="cr-review-tip">
                  Say the meaning to yourself first. Retrieval is the point — not recognition.
                </p>
              </div>
            ) : (
              <div className="cr-review-back">
                <div className="cr-review-term-row">
                  <h2 className="cr-review-term">{lexeme!.term}</h2>
                  <button
                    type="button"
                    className="cr-review-audio"
                    onClick={speak}
                    aria-label={`Pronounce ${lexeme!.term}`}
                    title={`Pronounce ${lexeme!.term}`}
                  >
                    <Volume2 size={18} aria-hidden="true" />
                  </button>
                  <span className={`cr-review-status is-${lexeme!.status.toLowerCase()}`}>
                    {lexeme!.status}
                  </span>
                </div>

                <div className="cr-review-glosses">
                  <div className="cr-review-gloss">
                    <span className="cr-review-gloss-label">In context</span>
                    <p>
                      {lexeme!.contextualDefinition || 'No contextual definition saved yet.'}
                    </p>
                  </div>
                  {lexeme!.simpleEnglish && (
                    <div className="cr-review-gloss">
                      <span className="cr-review-gloss-label">Simple English</span>
                      <p>{lexeme!.simpleEnglish}</p>
                    </div>
                  )}
                  {showNative && (
                    <div className="cr-review-gloss" lang={lexeme!.nativeLang}>
                      <span className="cr-review-gloss-label">{nativeLabel}</span>
                      <p>{lexeme!.nativeGloss}</p>
                    </div>
                  )}
                </div>

                <div className="cr-review-context">
                  <span className="cr-review-gloss-label">
                    {freshActive ? 'Fresh context · AI generated' : 'Your original sentence'}
                  </span>
                  <p className="cr-review-context-sentence">
                    <HighlightedSentence
                      text={freshActive ? fresh.sentence : originalSentence}
                      term={lexeme!.term}
                    />
                  </p>
                  {freshActive && originalSentence && (
                    <p className="cr-review-context-original">
                      <span>Original:</span>{' '}
                      <HighlightedSentence text={originalSentence} term={lexeme!.term} />
                    </p>
                  )}
                </div>

                {actionError && (
                  <p className="cr-review-inline-error" role="alert">
                    {actionError}
                  </p>
                )}

                <div className="cr-review-ratings" role="group" aria-label="Rate your recall">
                  {([1, 2, 3, 4] as const).map((rating) => (
                    <button
                      key={rating}
                      type="button"
                      className={`cr-review-rate is-rating-${rating}`}
                      onClick={() => void rate(rating)}
                      disabled={inFlight !== null}
                      aria-busy={inFlight === rating}
                    >
                      <span className="cr-review-rate-key">{rating}</span>
                      <span className="cr-review-rate-label">{RATING_LABEL[rating]}</span>
                      <span className="cr-review-rate-interval">
                        {inFlight === rating ? (
                          <LoaderCircle size={12} className="cr-review-spin" aria-hidden="true" />
                        ) : (
                          intervals?.[rating]
                        )}
                      </span>
                    </button>
                  ))}
                </div>

                <p className="cr-review-keys">
                  Keys <kbd>1</kbd>–<kbd>4</kbd> rate · <kbd>Space</kbd> reveals
                </p>
              </div>
            )}
          </article>
        </>
      )}

      {toast && (
        <div className="cr-review-toast" role="status" aria-live="polite">
          <span className="cr-review-toast-icon">
            <Medal size={17} aria-hidden="true" />
          </span>
          <span>
            <strong>{toast.title}</strong>
            <span>{toast.body}</span>
          </span>
        </div>
      )}
    </div>
  );
}

const REVIEW_STYLES = `
.cr-review {
  --ink: #211f1b;
  --ink-soft: #5c554b;
  --muted: #8b8377;
  --card: #fffdf9;
  --paper: #f7f2e9;
  --line: #e6ddcf;
  --line-strong: #d8ccb9;
  --accent: #9c4a2f;
  --accent-strong: #823a23;
  --accent-soft: #f6e7dc;
  --success: #2f6f52;
  --success-soft: #e4efe8;
  --warn: #9a6418;
  --warn-soft: #f7ecd8;
  --danger: #a33a2b;
  width: 100%;
  max-width: 780px;
  margin: 0 auto;
  padding: clamp(20px, 3.4vw, 40px) clamp(14px, 3vw, 28px) 64px;
  color: var(--ink);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cr-review *, .cr-review *::before, .cr-review *::after { box-sizing: border-box; }
.cr-review button { font: inherit; }
.cr-review-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.cr-review-eyebrow {
  margin: 0;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--accent);
}
.cr-review-title {
  margin: 7px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: clamp(25px, 3.6vw, 33px);
  line-height: 1.12;
  letter-spacing: -0.024em;
  font-weight: 600;
}
.cr-review-sub {
  margin: 7px 0 0;
  font-size: 13px;
  color: var(--ink-soft);
}
.cr-review-head-side { display: flex; align-items: center; gap: 8px; flex: none; padding-top: 4px; }
.cr-review-due {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 999px;
  background: var(--warn-soft);
  color: var(--warn);
  border: 1px solid #ead9b8;
  font-size: 11.5px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cr-review-icon-btn {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--ink-soft);
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-review-icon-btn:hover:not(:disabled) { background: #f4eee4; border-color: var(--line-strong); }
.cr-review-icon-btn:disabled { opacity: 0.55; cursor: progress; }
.cr-review-progress-wrap { margin-top: 24px; }
.cr-review-progress-meta {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 11.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.cr-review-progress-meta b { color: var(--ink); font-weight: 650; }
.cr-review-progress {
  margin-top: 7px;
  height: 5px;
  border-radius: 999px;
  background: #eae2d4;
  overflow: hidden;
}
.cr-review-progress > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #b8623f, var(--accent));
  transition: width 340ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cr-review-card {
  margin-top: 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: clamp(18px, 3vw, 28px);
  box-shadow:
    0 24px 50px -38px rgba(33, 31, 27, 0.5),
    0 1px 3px rgba(33, 31, 27, 0.04);
}
.cr-review-card.is-revealed { animation: cr-review-rise 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.cr-review-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.cr-review-source {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-review-repeat {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 999px;
  background: var(--warn-soft);
  color: var(--warn);
  border: 1px solid #ecdab7;
  font-size: 10.8px;
  font-weight: 660;
  letter-spacing: 0.01em;
}
.cr-review-fresh-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cr-review-fresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: #f8f3ea;
  color: var(--accent);
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-review-fresh-btn:hover:not(:disabled) { background: var(--accent-soft); border-color: #e3c9b7; }
.cr-review-fresh-btn:disabled { opacity: 0.65; cursor: progress; }
.cr-review-fresh-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.cr-review-link-btn {
  background: none;
  border: 0;
  padding: 4px 2px;
  color: var(--muted);
  font-size: 11px;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.cr-review-link-btn:hover { color: var(--ink-soft); }
.cr-review-front { padding-top: 22px; cursor: pointer; }
.cr-review-cloze {
  margin: 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: clamp(21px, 3.4vw, 27px);
  line-height: 1.56;
  letter-spacing: -0.012em;
  color: #26231e;
  text-wrap: pretty;
}
.cr-review-blank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 88px;
  height: 1.05em;
  margin: 0 3px;
  border-bottom: 2px solid #c8b69b;
  transform: translateY(0.06em);
  background: linear-gradient(to top, rgba(156, 74, 47, 0.1), transparent 72%);
  border-radius: 2px;
}
.cr-review-no-context { margin: 0; font-size: 17px; line-height: 1.6; color: var(--ink-soft); }
.cr-review-hint {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 20px 0 0;
  padding-top: 14px;
  border-top: 1px dashed #e7dccb;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--muted);
}
.cr-review-hint svg { flex: none; margin-top: 2px; }
.cr-review-hint span { font-style: italic; }
.cr-review-reveal-row { margin-top: 24px; }
.cr-review-reveal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  width: 100%;
  min-height: 48px;
  border-radius: 12px;
  border: 1px solid var(--line-strong);
  background: #f9f4eb;
  color: var(--ink);
  font-size: 14px;
  font-weight: 640;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, transform 120ms ease;
}
.cr-review-reveal-btn:hover { background: #f3ebde; border-color: #cdbda6; }
.cr-review-reveal-btn:active { transform: translateY(1px); }
.cr-review-reveal-btn:focus-visible,
.cr-review-rate:focus-visible,
.cr-review-primary:focus-visible,
.cr-review-secondary:focus-visible,
.cr-review-audio:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.28);
}
.cr-review-kbd {
  margin-left: 2px;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid var(--line);
  background: var(--card);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  color: var(--muted);
  letter-spacing: 0.02em;
}
.cr-review-tip {
  margin: 13px 0 0;
  text-align: center;
  font-size: 11.5px;
  color: var(--muted);
  font-style: italic;
}
.cr-review-back { padding-top: 20px; animation: cr-review-fade 200ms ease; }
.cr-review-term-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.cr-review-term {
  margin: 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: clamp(27px, 4.4vw, 36px);
  line-height: 1.1;
  letter-spacing: -0.02em;
  font-weight: 600;
}
.cr-review-audio {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid #e3d3c1;
  background: var(--accent-soft);
  color: var(--accent);
  cursor: pointer;
  transition: background-color 140ms ease, transform 120ms ease;
}
.cr-review-audio:hover { background: #f0dbc9; }
.cr-review-audio:active { transform: scale(0.95); }
.cr-review-status {
  margin-left: auto;
  padding: 4px 9px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.cr-review-status.is-learning { background: var(--warn-soft); color: var(--warn); }
.cr-review-status.is-known { background: var(--success-soft); color: var(--success); }
.cr-review-status.is-unknown { background: #eee9e0; color: var(--muted); }
.cr-review-glosses {
  margin-top: 18px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: 13px;
  overflow: hidden;
}
.cr-review-gloss { background: #fdfaf3; padding: 13px 15px; }
.cr-review-gloss-label {
  display: block;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-review-gloss p { margin: 5px 0 0; font-size: 14px; line-height: 1.5; color: var(--ink); }
.cr-review-context {
  margin-top: 17px;
  padding: 14px 16px;
  border-left: 3px solid #dccbb4;
  background: #fbf6ed;
  border-radius: 0 10px 10px 0;
}
.cr-review-context-sentence {
  margin: 7px 0 0;
  font-size: 14.5px;
  line-height: 1.6;
  color: #332f28;
  font-style: italic;
}
.cr-review-context-original {
  margin: 9px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}
.cr-review-context-original > span { font-weight: 650; }
.cr-review-mark {
  background: linear-gradient(to top, rgba(156, 74, 47, 0.22), rgba(156, 74, 47, 0.06));
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}
.cr-review-ratings {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 22px;
}
.cr-review-rate {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 10px 11px 11px;
  border-radius: 11px;
  border: 1px solid var(--line);
  background: #faf6ee;
  color: var(--ink);
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms ease, border-color 140ms ease, transform 110ms ease,
    box-shadow 140ms ease;
}
.cr-review-rate:hover:not(:disabled) { transform: translateY(-1px); border-color: #cfbfa7; }
.cr-review-rate:active:not(:disabled) { transform: translateY(0); }
.cr-review-rate:disabled { cursor: progress; opacity: 0.68; }
.cr-review-rate-key {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  color: var(--muted);
  line-height: 1;
}
.cr-review-rate-label { font-size: 13px; font-weight: 650; letter-spacing: -0.005em; }
.cr-review-rate-interval {
  display: inline-flex;
  align-items: center;
  min-height: 14px;
  font-size: 10.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.cr-review-rate.is-rating-3 {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff9f3;
  box-shadow: 0 10px 22px -16px rgba(130, 58, 35, 0.85);
}
.cr-review-rate.is-rating-3 .cr-review-rate-key,
.cr-review-rate.is-rating-3 .cr-review-rate-interval { color: rgba(255, 249, 243, 0.72); }
.cr-review-rate.is-rating-3:hover:not(:disabled) { background: var(--accent-strong); }
.cr-review-rate.is-rating-1 .cr-review-rate-label { color: var(--danger); }
.cr-review-keys {
  margin: 13px 0 0;
  text-align: center;
  font-size: 10.5px;
  color: var(--muted);
}
.cr-review-keys kbd {
  display: inline-block;
  min-width: 17px;
  padding: 1px 4px;
  margin: 0 1px;
  border-radius: 4px;
  border: 1px solid var(--line);
  background: var(--card);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  color: var(--ink-soft);
}
.cr-review-inline-error {
  margin: 12px 0 0;
  padding: 9px 12px;
  border-radius: 9px;
  background: #fbebe7;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.45;
}
.cr-review-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  transform: translateX(-50%);
  z-index: 40;
  display: flex;
  align-items: flex-start;
  gap: 11px;
  max-width: min(92vw, 420px);
  padding: 13px 17px 13px 14px;
  border-radius: 14px;
  background: #1f2a23;
  color: #f4f1e8;
  box-shadow: 0 22px 48px -20px rgba(19, 26, 21, 0.7);
  animation: cr-review-toast-in 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cr-review-toast-icon {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: rgba(127, 196, 160, 0.18);
  color: #a9e0c4;
}
.cr-review-toast strong { display: block; font-size: 13px; font-weight: 650; letter-spacing: -0.005em; }
.cr-review-toast span > span { display: block; margin-top: 2px; font-size: 11.5px; color: rgba(244, 241, 232, 0.74); }
.cr-review-state, .cr-review-done {
  margin-top: 24px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: clamp(28px, 5vw, 44px);
  text-align: center;
  box-shadow: 0 24px 50px -40px rgba(33, 31, 27, 0.5);
}
.cr-review-state-icon, .cr-review-done-badge {
  display: inline-grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--success-soft);
  color: var(--success);
  margin-bottom: 6px;
}
.cr-review-state-icon.is-error { background: #fbebe7; color: var(--danger); }
.cr-review-done-badge { background: var(--accent-soft); color: var(--accent); }
.cr-review-state h2, .cr-review-done-title {
  margin: 10px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: clamp(23px, 3.4vw, 29px);
  letter-spacing: -0.02em;
  font-weight: 600;
}
.cr-review-state p, .cr-review-done-copy {
  margin: 10px auto 0;
  max-width: 46ch;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-soft);
}
.cr-review-done-copy { margin-top: 12px; }
.cr-review-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  margin: 26px 0 22px;
  padding: 0;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: 13px;
  overflow: hidden;
}
.cr-review-stats > div { background: #fdfaf3; padding: 15px 10px 13px; }
.cr-review-stats dt {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-review-stats dd {
  margin: 5px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 26px;
  line-height: 1;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.cr-review-primary, .cr-review-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 42px;
  padding: 0 18px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 640;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, transform 110ms ease;
}
.cr-review-primary { background: var(--accent); border: 1px solid var(--accent); color: #fff9f3; }
.cr-review-primary:hover { background: var(--accent-strong); }
.cr-review-secondary {
  background: #f9f4eb;
  border: 1px solid var(--line-strong);
  color: var(--ink);
}
.cr-review-secondary:hover { background: #f2eadd; border-color: #cdbda6; }
.cr-review-primary:active, .cr-review-secondary:active { transform: translateY(1px); }
.cr-review-skeleton {
  margin-top: 24px;
  min-height: 300px;
  padding: 26px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 20px;
}
.cr-review-skel-line, .cr-review-skel-actions {
  border-radius: 8px;
  background: linear-gradient(90deg, #f0e9dd 0%, #f7f2e9 45%, #f0e9dd 100%);
  background-size: 220% 100%;
  animation: cr-review-shimmer 1.25s linear infinite;
}
.cr-review-skel-line { height: 20px; margin-top: 14px; }
.cr-review-skel-line.is-short { width: 34%; height: 13px; margin-top: 0; }
.cr-review-skel-line.is-medium { width: 72%; }
.cr-review-skel-actions { height: 46px; margin-top: 34px; }
.cr-review-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.cr-review-spin { animation: cr-review-spin 850ms linear infinite; }
@keyframes cr-review-spin { to { transform: rotate(360deg); } }
@keyframes cr-review-shimmer { to { background-position: -220% 0; } }
@keyframes cr-review-rise {
  from { opacity: 0.4; transform: translateY(5px) scale(0.996); }
  to { opacity: 1; transform: none; }
}
@keyframes cr-review-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cr-review-toast-in {
  from { opacity: 0; transform: translate(-50%, 14px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@media (max-width: 560px) {
  .cr-review-ratings { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cr-review-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cr-review-term-row { gap: 8px; }
  .cr-review-status { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .cr-review *, .cr-review *::before, .cr-review *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
