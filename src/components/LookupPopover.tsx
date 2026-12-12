import React, { useEffect, useRef, useState } from 'react';
import { Volume2, X, Sparkles, Check, Flame, BookMarked, Wand2 } from 'lucide-react';
import type { LookupResult } from '@shared/types';
import { pronounceWord, tapHaptic } from '../lib/platform';

interface LookupPopoverProps {
  term: string;
  sentence: string;
  anchorRect: { x: number; y: number; width: number; height: number };
  loading: boolean;
  result: LookupResult | null;
  error: string | null;
  onSavePhrase: (phrase: string, meaning: string) => Promise<void>;
  onMarkKnown: (lexemeId: string) => Promise<void>;
  onSimplifySentence: () => void;
  onClose: () => void;
}

export const LookupPopover: React.FC<LookupPopoverProps> = ({
  term,
  sentence,
  anchorRect,
  loading,
  result,
  error,
  onSavePhrase,
  onMarkKnown,
  onSimplifySentence,
  onClose,
}) => {
  const popRef = useRef<HTMLDivElement>(null);
  const [phraseSaved, setPhraseSaved] = useState(false);
  const [markedKnown, setMarkedKnown] = useState(false);

  useEffect(() => {
    setPhraseSaved(false);
    setMarkedKnown(false);
  }, [term, result?.lemma]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Compute smart viewport-safe position (works on Monitor, iPad, and Android phones)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const isMobile = vw < 640;
  const popWidth = isMobile ? vw - 24 : 368;
  const estimatedHeight = 290;

  let left = Math.max(12, Math.min(anchorRect.x - popWidth / 2 + anchorRect.width / 2, vw - popWidth - 12));
  let top = anchorRect.y + anchorRect.height + 10;
  if (top + estimatedHeight > vh - 16) {
    top = Math.max(12, anchorRect.y - estimatedHeight - 10);
  }

  const style: React.CSSProperties = isMobile
    ? {
        position: 'fixed',
        left: 12,
        right: 12,
        bottom: 'max(16px, env(safe-area-inset-bottom))',
        width: 'auto',
      }
    : {
        position: 'fixed',
        left,
        top,
        width: popWidth,
      };

  const handlePronounce = () => {
    tapHaptic();
    void pronounceWord(result?.term || term, 0.95);
  };

  const handleSavePhrase = async () => {
    if (!result?.suggestedPhrase || phraseSaved) return;
    tapHaptic();
    await onSavePhrase(
      result.suggestedPhrase,
      result.suggestedPhraseMeaning || result.contextualDefinition
    );
    setPhraseSaved(true);
  };

  const handleMarkKnown = async () => {
    if (!result?.lexeme?.id || markedKnown) return;
    tapHaptic();
    await onMarkKnown(result.lexeme.id);
    setMarkedKnown(true);
  };

  const lookupCount = result?.lexeme?.lookupCount ?? 1;
  const isRepeatOffender = lookupCount >= 2;

  return (
    <div
      ref={popRef}
      className="cr-popover"
      style={style}
      role="dialog"
      aria-label={`Contextual definition for ${term}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="cr-popover-header">
        <div className="cr-popover-title-group">
          <strong className="cr-popover-term">{result?.term || term}</strong>
          {result?.partOfSpeech && (
            <span className="cr-pill cr-pill-muted">{result.partOfSpeech}</span>
          )}
          {isRepeatOffender && (
            <span className="cr-pill cr-pill-warn" title="Looked up multiple times — prioritized in FSRS review">
              <Flame size={12} /> {lookupCount}×
            </span>
          )}
        </div>
        <div className="cr-popover-actions">
          <button
            type="button"
            className="cr-icon-btn"
            onClick={handlePronounce}
            title="Pronounce"
            aria-label="Pronounce word"
          >
            <Volume2 size={16} />
          </button>
          <button
            type="button"
            className="cr-icon-btn"
            onClick={onClose}
            title="Close"
            aria-label="Close popover"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {loading && (
        <div className="cr-popover-loading">
          <span className="cr-dot-pulse" />
          <span>Analyzing in context…</span>
        </div>
      )}

      {error && !loading && (
        <div className="cr-popover-error">{error}</div>
      )}

      {!loading && result && (
        <div className="cr-popover-body">
          <p className="cr-popover-context-def">{result.contextualDefinition}</p>

          <div className="cr-popover-gloss-grid">
            <div className="cr-popover-gloss-row">
              <span className="cr-label">Plain English</span>
              <span>{result.simpleEnglish}</span>
            </div>
            {result.nativeGloss && (
              <div className="cr-popover-gloss-row">
                <span className="cr-label">Translation</span>
                <span className="cr-native-gloss">{result.nativeGloss}</span>
              </div>
            )}
          </div>

          {result.suggestedPhrase &&
            result.suggestedPhrase.toLowerCase() !== result.term.toLowerCase() && (
              <div className="cr-phrase-chip-box">
                <div className="cr-phrase-meta">
                  <Sparkles size={13} />
                  <span>
                    Phrase chunk: <strong>{result.suggestedPhrase}</strong>
                  </span>
                </div>
                {result.suggestedPhraseMeaning && (
                  <p className="cr-phrase-meaning">{result.suggestedPhraseMeaning}</p>
                )}
                <button
                  type="button"
                  className="cr-btn cr-btn-sm cr-btn-secondary"
                  onClick={handleSavePhrase}
                  disabled={phraseSaved}
                >
                  {phraseSaved ? (
                    <>
                      <Check size={13} /> Phrase Saved
                    </>
                  ) : (
                    <>
                      <BookMarked size={13} /> Save Full Phrase
                    </>
                  )}
                </button>
              </div>
            )}

          <div className="cr-popover-footer">
            <span className="cr-auto-saved-note">
              {markedKnown ? 'Marked as Known' : 'Auto-captured to Learning bank'}
            </span>
            <div className="cr-popover-footer-btns">
              {sentence.length > 50 && (
                <button
                  type="button"
                  className="cr-btn cr-btn-xs cr-btn-ghost"
                  onClick={onSimplifySentence}
                  title="Simplify surrounding sentence into Plain English"
                >
                  <Wand2 size={13} /> Simplify
                </button>
              )}
              {result.lexeme?.id && (
                <button
                  type="button"
                  className="cr-btn cr-btn-xs cr-btn-ghost"
                  onClick={handleMarkKnown}
                  disabled={markedKnown}
                >
                  <Check size={13} /> {markedKnown ? 'Known' : 'Already Know'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
