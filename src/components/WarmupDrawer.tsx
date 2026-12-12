import React from 'react';
import { X, Sparkles, Volume2, RefreshCw, BookOpenCheck } from 'lucide-react';
import type { WarmupBrief } from '@shared/types';
import type { ComprehensionScore } from '@shared/text';
import { pronounceWord } from '../lib/platform';

interface WarmupDrawerProps {
  chapterTitle: string;
  comprehension: ComprehensionScore | null;
  brief: WarmupBrief | null;
  loading: boolean;
  error: string | null;
  onGenerate: () => void;
  onClose: () => void;
}

export const WarmupDrawer: React.FC<WarmupDrawerProps> = ({
  chapterTitle,
  comprehension,
  brief,
  loading,
  error,
  onGenerate,
  onClose,
}) => {
  return (
    <div className="cr-drawer-backdrop" onClick={onClose}>
      <aside
        className="cr-drawer cr-drawer-right"
        role="dialog"
        aria-label="Pre-Chapter Warm-Up Brief"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cr-drawer-header">
          <div>
            <span className="cr-kicker">30-Second Warm-Up</span>
            <h3 className="cr-drawer-title">{chapterTitle || 'Current Chapter'}</h3>
          </div>
          <button type="button" className="cr-icon-btn" onClick={onClose} aria-label="Close warm-up">
            <X size={18} />
          </button>
        </div>

        {comprehension && (
          <div className="cr-comprehension-card">
            <div className="cr-comprehension-top">
              <span className="cr-comprehension-label">
                <BookOpenCheck size={15} /> Chapter Comprehension Score
              </span>
              <strong className="cr-comprehension-pct">{comprehension.knownPercentage}%</strong>
            </div>
            <div className="cr-progress-track">
              <div
                className="cr-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, comprehension.knownPercentage))}%` }}
              />
            </div>
            <div className="cr-comprehension-meta">
              <span>{comprehension.totalWords.toLocaleString()} words</span>
              <span>{comprehension.learningMatches} learning terms in chapter</span>
            </div>
          </div>
        )}

        <div className="cr-drawer-body">
          {!brief && !loading && (
            <div className="cr-empty-panel">
              <Sparkles size={26} />
              <p>
                Generate a 3-bullet overview and the top 8–10 key domain terms in this chapter
                before you dive in.
              </p>
              <button type="button" className="cr-btn cr-btn-primary" onClick={onGenerate}>
                <Sparkles size={15} /> Generate 30s Warm-Up Brief
              </button>
            </div>
          )}

          {loading && (
            <div className="cr-empty-panel">
              <span className="cr-dot-pulse" />
              <p>Scanning chapter domain vocabulary & key arguments…</p>
            </div>
          )}

          {error && !loading && (
            <div className="cr-error-banner">
              <p>{error}</p>
              <button type="button" className="cr-btn cr-btn-sm cr-btn-secondary" onClick={onGenerate}>
                <RefreshCw size={13} /> Retry
              </button>
            </div>
          )}

          {brief && !loading && (
            <>
              <section className="cr-warmup-section">
                <h4>Key Ideas (3-Bullet Summary)</h4>
                <ul className="cr-warmup-bullets">
                  {brief.summaryBullets.map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>
              </section>

              <section className="cr-warmup-section">
                <h4>Top Domain Terms ({brief.keyTerms.length})</h4>
                <div className="cr-warmup-terms">
                  {brief.keyTerms.map((item, idx) => (
                    <div key={idx} className="cr-warmup-term-card">
                      <div className="cr-warmup-term-head">
                        <strong>{item.term}</strong>
                        <button
                          type="button"
                          className="cr-icon-btn cr-icon-btn-sm"
                          onClick={() => void pronounceWord(item.term, 0.95)}
                          aria-label={`Pronounce ${item.term}`}
                        >
                          <Volume2 size={14} />
                        </button>
                      </div>
                      <p className="cr-warmup-term-meaning">{item.meaning}</p>
                      {item.nativeGloss && (
                        <span className="cr-native-gloss">{item.nativeGloss}</span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>

        <div className="cr-drawer-footer">
          <button type="button" className="cr-btn cr-btn-primary cr-btn-block" onClick={onClose}>
            Start Reading in Flow
          </button>
        </div>
      </aside>
    </div>
  );
};
