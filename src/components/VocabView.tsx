import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  CircleAlert,
  Flame,
  LoaderCircle,
  RotateCcw,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { pronounceWord, tapHaptic } from '../lib/platform';
import { SUPPORTED_LANGUAGES } from '@shared/types';
import type { Lexeme, WordStatus } from '@shared/types';

interface VocabViewProps {
  onVocabChanged?: () => void;
}

type FilterKey = 'ALL' | 'LEARNING' | 'KNOWN' | 'HIGH';

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'LEARNING', label: 'Learning' },
  { key: 'KNOWN', label: 'Known' },
  { key: 'HIGH', label: 'High Priority' },
];

function isHighPriority(lexeme: Lexeme) {
  return lexeme.lookupCount >= 2 || lexeme.isHighPriority === true;
}

function nativeLabelFor(code: string) {
  const language = SUPPORTED_LANGUAGES.find((entry) => entry.code === code);
  return language ? language.label.replace(/\s*\(.*\)$/, '') : 'Native';
}

function StatusPill({ status }: { status: WordStatus }) {
  const label = status === 'KNOWN' ? 'Known' : status === 'LEARNING' ? 'Learning' : 'Unknown';
  return <span className={`cr-vocab-status is-${status.toLowerCase()}`}>{label}</span>;
}

export function VocabView({ onVocabChanged }: VocabViewProps) {
  const [items, setItems] = useState<Lexeme[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [query, setQuery] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const noticeTimer = useRef<number | null>(null);

  const flash = useCallback((message: string) => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.listVocab();
      setItems(result);
    } catch {
      setError('Could not load your vocabulary bank. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    let learning = 0;
    let known = 0;
    let high = 0;
    for (const item of items) {
      if (item.status === 'LEARNING') learning += 1;
      if (item.status === 'KNOWN') known += 1;
      if (isHighPriority(item)) high += 1;
    }
    return { all: items.length, learning, known, high };
  }, [items]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'LEARNING' && item.status !== 'LEARNING') return false;
      if (filter === 'KNOWN' && item.status !== 'KNOWN') return false;
      if (filter === 'HIGH' && !isHighPriority(item)) return false;
      if (!needle) return true;
      return [item.term, item.lemma, item.contextualDefinition, item.simpleEnglish, item.nativeGloss]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(needle));
    });
  }, [filter, items, query]);

  const toggleStatus = useCallback(
    async (item: Lexeme) => {
      if (pendingId !== null) return;
      const next: WordStatus = item.status === 'KNOWN' ? 'LEARNING' : 'KNOWN';
      setPendingId(item.id);
      setActionError(null);
      try {
        const updated = await api.updateVocabStatus(item.id, next);
        setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)));
        onVocabChanged?.();
        try {
          tapHaptic();
        } catch {
          /* noop */
        }
        flash(
          next === 'KNOWN'
            ? `“${updated.term}” moved to Known.`
            : `“${updated.term}” is back in Learning.`
        );
        setDeleteId(null);
      } catch {
        setActionError('Could not update that word. Please try again.');
      } finally {
        setPendingId(null);
      }
    },
    [flash, onVocabChanged, pendingId]
  );

  const removeWord = useCallback(
    async (item: Lexeme) => {
      if (pendingId !== null) return;
      setPendingId(item.id);
      setActionError(null);
      try {
        await api.deleteVocab(item.id);
        setItems((prev) => prev.filter((entry) => entry.id !== item.id));
        setDeleteId(null);
        onVocabChanged?.();
        flash(`“${item.term}” removed from your bank.`);
      } catch {
        setActionError('Could not delete that word. Please try again.');
      } finally {
        setPendingId(null);
      }
    },
    [flash, onVocabChanged, pendingId]
  );

  const speak = useCallback((term: string) => {
    void pronounceWord(term).catch(() => setActionError('Audio is unavailable right now.'));
  }, []);

  const resetFilters = () => {
    setQuery('');
    setFilter('ALL');
  };

  const activeTabId = `cr-vocab-tab-${filter.toLowerCase()}`;

  return (
    <section className="cr-vocab" aria-labelledby="cr-vocab-title">
      <style>{VOCAB_STYLES}</style>

      <header className="cr-vocab-head">
        <div>
          <p className="cr-vocab-eyebrow">Your collection</p>
          <h1 id="cr-vocab-title" className="cr-vocab-title">
            Vocabulary Bank
          </h1>
          <p className="cr-vocab-sub">
            Every word here came from something you read. Definitions stay tied to that moment.
          </p>
        </div>
        <span className="cr-vocab-total" title="Total saved words">
          <BookMarked size={14} aria-hidden="true" />
          {counts.all} {counts.all === 1 ? 'word' : 'words'}
        </span>
      </header>

      <div className="cr-vocab-toolbar">
        <div className="cr-vocab-search">
          <Search size={15} aria-hidden="true" className="cr-vocab-search-icon" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search your bank…"
            aria-label="Search vocabulary"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="cr-vocab-search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="cr-vocab-tabs" role="tablist" aria-label="Filter by status">
          {FILTERS.map((entry) => (
            <button
              key={entry.key}
              id={`cr-vocab-tab-${entry.key.toLowerCase()}`}
              type="button"
              role="tab"
              aria-selected={filter === entry.key}
              aria-controls="cr-vocab-panel"
              className={`cr-vocab-tab ${filter === entry.key ? 'is-active' : ''}`}
              onClick={() => setFilter(entry.key)}
            >
              {entry.label}
              <span className="cr-vocab-tab-count">
                {entry.key === 'ALL'
                  ? counts.all
                  : entry.key === 'LEARNING'
                    ? counts.learning
                    : entry.key === 'KNOWN'
                      ? counts.known
                      : counts.high}
              </span>
            </button>
          ))}
        </div>
      </div>

      {actionError && (
        <p className="cr-vocab-banner is-error" role="alert">
          <CircleAlert size={14} aria-hidden="true" />
          {actionError}
        </p>
      )}
      {notice && (
        <p className="cr-vocab-banner is-notice" role="status" aria-live="polite">
          {notice}
        </p>
      )}

      {loading && (
        <div className="cr-vocab-list" aria-busy="true" aria-live="polite">
          <span className="cr-vocab-sr">Loading vocabulary…</span>
          {[0, 1, 2].map((n) => (
            <div className="cr-vocab-skel" key={n}>
              <div className="cr-vocab-skel-line is-short" />
              <div className="cr-vocab-skel-line" />
              <div className="cr-vocab-skel-line is-medium" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="cr-vocab-empty" role="alert">
          <span className="cr-vocab-empty-icon is-error">
            <CircleAlert size={22} aria-hidden="true" />
          </span>
          <h2>Bank unavailable</h2>
          <p>{error}</p>
          <button type="button" className="cr-vocab-secondary" onClick={() => void load()}>
            <RotateCcw size={14} aria-hidden="true" />
            Try again
          </button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="cr-vocab-empty">
          <span className="cr-vocab-empty-icon">
            <BookMarked size={23} aria-hidden="true" />
          </span>
          <h2>A blank page — in the best way</h2>
          <p>
            Look up a word while reading and it lands here with the sentence that gave it meaning.
          </p>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <div
          id="cr-vocab-panel"
          role="tabpanel"
          aria-labelledby={activeTabId}
          className="cr-vocab-panel"
        >
          {filtered.length === 0 ? (
            <div className="cr-vocab-empty is-compact">
              <h2>No words match</h2>
              <p>
                Nothing in your bank fits this filter{query ? ` and search for “${query}”` : ''}.
              </p>
              <button type="button" className="cr-vocab-secondary" onClick={resetFilters}>
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <p className="cr-vocab-count-line">
                Showing {filtered.length} of {items.length}
              </p>
              <ul className="cr-vocab-list">
                {filtered.map((item) => {
                  const busy = pendingId === item.id;
                  const confirming = deleteId === item.id;
                  const high = isHighPriority(item);
                  return (
                    <li className={`cr-vocab-row ${high ? 'is-high' : ''}`} key={item.id}>
                      <div className="cr-vocab-main">
                        <div className="cr-vocab-termline">
                          <h2 className="cr-vocab-term">{item.term}</h2>
                          <StatusPill status={item.status} />
                          {high && (
                            <span
                              className="cr-vocab-repeat"
                              title={`Repeat Offender · looked up ${item.lookupCount} times`}
                            >
                              <Flame size={12} aria-hidden="true" />
                              {item.lookupCount}× repeat
                            </span>
                          )}
                        </div>

                        <p className="cr-vocab-def">
                          {item.contextualDefinition || item.simpleEnglish || 'No definition saved yet.'}
                        </p>

                        {(item.simpleEnglish || item.nativeGloss) && (
                          <div className="cr-vocab-glosses">
                            {item.simpleEnglish && (
                              <span className="cr-vocab-gloss">
                                <span className="cr-vocab-gloss-label">Simple</span>
                                {item.simpleEnglish}
                              </span>
                            )}
                            {item.nativeGloss && item.nativeLang !== 'none' && (
                              <span className="cr-vocab-gloss" lang={item.nativeLang}>
                                <span className="cr-vocab-gloss-label">
                                  {nativeLabelFor(item.nativeLang)}
                                </span>
                                {item.nativeGloss}
                              </span>
                            )}
                          </div>
                        )}

                        {item.exampleSentence && (
                          <p className="cr-vocab-example">“{item.exampleSentence}”</p>
                        )}
                      </div>

                      <div className="cr-vocab-actions">
                        {confirming ? (
                          <div className="cr-vocab-confirm" role="group" aria-label="Confirm delete">
                            <span>Delete?</span>
                            <button
                              type="button"
                              className="cr-vocab-confirm-yes"
                              onClick={() => void removeWord(item)}
                              disabled={busy}
                            >
                              {busy ? (
                                <LoaderCircle size={13} className="cr-vocab-spin" aria-hidden="true" />
                              ) : (
                                'Delete'
                              )}
                            </button>
                            <button
                              type="button"
                              className="cr-vocab-confirm-no"
                              onClick={() => setDeleteId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="cr-vocab-icon-btn"
                              onClick={() => speak(item.term)}
                              aria-label={`Pronounce ${item.term}`}
                              title={`Pronounce ${item.term}`}
                            >
                              <Volume2 size={16} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className={`cr-vocab-toggle ${
                                item.status === 'KNOWN' ? 'is-known' : ''
                              }`}
                              onClick={() => void toggleStatus(item)}
                              disabled={pendingId !== null}
                              aria-busy={busy}
                            >
                              {busy ? (
                                <LoaderCircle size={13} className="cr-vocab-spin" aria-hidden="true" />
                              ) : item.status === 'KNOWN' ? (
                                <RotateCcw size={13} aria-hidden="true" />
                              ) : (
                                <BookMarked size={13} aria-hidden="true" />
                              )}
                              {item.status === 'KNOWN' ? 'Move to Learning' : 'Mark as Known'}
                            </button>
                            <button
                              type="button"
                              className="cr-vocab-icon-btn is-danger"
                              onClick={() => {
                                setDeleteId(item.id);
                                setActionError(null);
                              }}
                              aria-label={`Delete ${item.term}`}
                              title={`Delete ${item.term}`}
                              disabled={pendingId !== null}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

const VOCAB_STYLES = `
.cr-vocab {
  --ink: #211f1b;
  --ink-soft: #5c554b;
  --muted: #8b8377;
  --card: #fffdf9;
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
  max-width: 880px;
  margin: 0 auto;
  padding: clamp(20px, 3.4vw, 40px) clamp(14px, 3vw, 28px) 64px;
  color: var(--ink);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cr-vocab *, .cr-vocab *::before, .cr-vocab *::after { box-sizing: border-box; }
.cr-vocab button, .cr-vocab input { font: inherit; }
.cr-vocab-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.cr-vocab-eyebrow {
  margin: 0;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--accent);
}
.cr-vocab-title {
  margin: 7px 0 0;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, ui-serif, serif;
  font-size: clamp(26px, 3.8vw, 35px);
  line-height: 1.1;
  letter-spacing: -0.024em;
  font-weight: 600;
}
.cr-vocab-sub {
  margin: 8px 0 0;
  max-width: 52ch;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ink-soft);
}
.cr-vocab-total {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  margin-top: 4px;
  padding: 7px 11px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--card);
  font-size: 11.5px;
  font-weight: 650;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cr-vocab-toolbar {
  margin-top: 22px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.cr-vocab-search {
  position: relative;
  display: flex;
  align-items: center;
}
.cr-vocab-search-icon {
  position: absolute;
  left: 13px;
  color: var(--muted);
  pointer-events: none;
}
.cr-vocab-search input {
  width: 100%;
  height: 44px;
  padding: 0 38px 0 38px;
  border-radius: 11px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--ink);
  font-size: 13.5px;
  outline: none;
  transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
  -webkit-appearance: none;
  appearance: none;
}
.cr-vocab-search input::placeholder { color: var(--muted); }
.cr-vocab-search input:focus {
  border-color: #c9b49a;
  box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.14);
}
.cr-vocab-search input::-webkit-search-cancel-button { display: none; }
.cr-vocab-search-clear {
  position: absolute;
  right: 9px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: #f0e9dd;
  color: var(--ink-soft);
  cursor: pointer;
}
.cr-vocab-search-clear:hover { background: #e8dfd0; }
.cr-vocab-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.cr-vocab-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: #faf6ee;
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.cr-vocab-tab:hover { background: #f3ecdf; border-color: #d5c7b2; }
.cr-vocab-tab.is-active {
  background: var(--ink);
  border-color: var(--ink);
  color: #f8f4eb;
}
.cr-vocab-tab-count {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(33, 31, 27, 0.08);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.cr-vocab-tab.is-active .cr-vocab-tab-count { background: rgba(248, 244, 235, 0.18); }
.cr-vocab-banner {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 14px 0 0;
  padding: 9px 13px;
  border-radius: 9px;
  font-size: 12px;
  line-height: 1.45;
}
.cr-vocab-banner.is-error { background: #fbebe7; color: var(--danger); }
.cr-vocab-banner.is-notice { background: var(--success-soft); color: var(--success); }
.cr-vocab-banner svg { flex: none; margin-top: 1px; }
.cr-vocab-count-line {
  margin: 18px 0 0;
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.cr-vocab-list {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.cr-vocab-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 14px;
  align-items: start;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 16px 17px;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.cr-vocab-row:hover {
  border-color: #d9cbb6;
  box-shadow: 0 10px 26px -24px rgba(33, 31, 27, 0.55);
}
.cr-vocab-row.is-high { border-left: 3px solid #d7a45c; padding-left: 15px; }
.cr-vocab-main { min-width: 0; }
.cr-vocab-termline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.cr-vocab-term {
  margin: 0;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, ui-serif, serif;
  font-size: 19.5px;
  line-height: 1.2;
  letter-spacing: -0.012em;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.cr-vocab-status {
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  white-space: nowrap;
}
.cr-vocab-status.is-learning { background: var(--warn-soft); color: var(--warn); }
.cr-vocab-status.is-known { background: var(--success-soft); color: var(--success); }
.cr-vocab-status.is-unknown { background: #eee9e0; color: var(--muted); }
.cr-vocab-repeat {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 999px;
  background: #f8eeda;
  border: 1px solid #ebd9b9;
  color: var(--warn);
  font-size: 9.5px;
  font-weight: 680;
  white-space: nowrap;
}
.cr-vocab-def {
  margin: 7px 0 0;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--ink);
  text-wrap: pretty;
}
.cr-vocab-glosses {
  display: flex;
  flex-wrap: wrap;
  gap: 7px 18px;
  margin-top: 8px;
}
.cr-vocab-gloss {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-soft);
}
.cr-vocab-gloss-label {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  white-space: nowrap;
}
.cr-vocab-example {
  margin: 9px 0 0;
  padding-left: 10px;
  border-left: 2px solid #e5d9c7;
  font-size: 12px;
  line-height: 1.55;
  font-style: italic;
  color: var(--muted);
  text-wrap: pretty;
}
.cr-vocab-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.cr-vocab-icon-btn {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: #faf6ee;
  color: var(--ink-soft);
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.cr-vocab-icon-btn:hover:not(:disabled) { background: #f2ebde; border-color: #d5c7b2; }
.cr-vocab-icon-btn.is-danger:hover:not(:disabled) {
  background: #fbeae6;
  border-color: #e9c6bc;
  color: var(--danger);
}
.cr-vocab-icon-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.cr-vocab-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid var(--line-strong);
  background: #f9f4eb;
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 620;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-vocab-toggle:hover:not(:disabled) { background: #f2eadd; border-color: #cdbda6; }
.cr-vocab-toggle.is-known { background: var(--success-soft); border-color: #c6ddcf; color: var(--success); }
.cr-vocab-toggle.is-known:hover:not(:disabled) { background: #d9eadf; }
.cr-vocab-toggle:disabled { opacity: 0.6; cursor: progress; }
.cr-vocab-confirm {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 5px 4px 9px;
  border-radius: 9px;
  border: 1px solid #e9c6bc;
  background: #fdf1ee;
  font-size: 11px;
  color: var(--danger);
}
.cr-vocab-confirm-yes, .cr-vocab-confirm-no {
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 640;
  cursor: pointer;
  border: 1px solid transparent;
}
.cr-vocab-confirm-yes { background: var(--danger); color: #fff8f6; }
.cr-vocab-confirm-yes:hover:not(:disabled) { background: #8f3024; }
.cr-vocab-confirm-no { background: transparent; border-color: #e2bdb3; color: var(--ink-soft); }
.cr-vocab-confirm-no:hover:not(:disabled) { background: #fbe5df; }
.cr-vocab-confirm button:disabled { opacity: 0.6; cursor: progress; }
.cr-vocab-empty {
  margin-top: 22px;
  padding: clamp(30px, 5vw, 44px) 24px;
  text-align: center;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 18px;
}
.cr-vocab-empty.is-compact { margin-top: 14px; padding: 30px 22px; }
.cr-vocab-empty-icon {
  display: inline-grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  margin-bottom: 5px;
}
.cr-vocab-empty-icon.is-error { background: #fbebe7; color: var(--danger); }
.cr-vocab-empty h2 {
  margin: 9px 0 0;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, ui-serif, serif;
  font-size: 23px;
  letter-spacing: -0.018em;
  font-weight: 600;
}
.cr-vocab-empty p {
  margin: 9px auto 0;
  max-width: 42ch;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink-soft);
}
.cr-vocab-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 38px;
  margin-top: 16px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid var(--line-strong);
  background: #f9f4eb;
  color: var(--ink);
  font-size: 12px;
  font-weight: 630;
  cursor: pointer;
}
.cr-vocab-secondary:hover { background: #f2eadd; border-color: #cdbda6; }
.cr-vocab-skel {
  padding: 18px 17px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 14px;
}
.cr-vocab-skel-line {
  height: 14px;
  margin-top: 10px;
  border-radius: 7px;
  background: linear-gradient(90deg, #f0e9dd 0%, #f7f2e9 45%, #f0e9dd 100%);
  background-size: 220% 100%;
  animation: cr-vocab-shimmer 1.25s linear infinite;
}
.cr-vocab-skel-line.is-short { width: 34%; height: 17px; margin-top: 0; }
.cr-vocab-skel-line.is-medium { width: 68%; }
.cr-vocab-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.cr-vocab-spin { animation: cr-vocab-spin 850ms linear infinite; }
.cr-vocab button:focus-visible,
.cr-vocab input:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.24);
}
@keyframes cr-vocab-spin { to { transform: rotate(360deg); } }
@keyframes cr-vocab-shimmer { to { background-position: -220% 0; } }
@media (max-width: 640px) {
  .cr-vocab-row { grid-template-columns: minmax(0, 1fr); }
  .cr-vocab-actions { justify-content: flex-start; }
  .cr-vocab-head { flex-direction: column; gap: 12px; }
  .cr-vocab-total { margin-top: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .cr-vocab *, .cr-vocab *::before, .cr-vocab *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
