import React from 'react';
import { X, Wand2 } from 'lucide-react';
import type { SimplifyResult } from '@shared/types';

interface SimplifyBarProps {
  originalText: string;
  loading: boolean;
  result: SimplifyResult | null;
  error: string | null;
  onClose: () => void;
}

export const SimplifyBar: React.FC<SimplifyBarProps> = ({
  originalText,
  loading,
  result,
  error,
  onClose,
}) => {
  return (
    <div className="cr-simplify-sheet" role="region" aria-label="Plain English Simplifier">
      <div className="cr-simplify-header">
        <div className="cr-simplify-title">
          <Wand2 size={15} />
          <strong>Plain English Simplifier</strong>
        </div>
        <button type="button" className="cr-icon-btn cr-icon-btn-sm" onClick={onClose} aria-label="Close simplifier">
          <X size={16} />
        </button>
      </div>

      {loading && (
        <div className="cr-popover-loading">
          <span className="cr-dot-pulse" />
          <span>Translating dense prose into clear English…</span>
        </div>
      )}

      {error && !loading && <p className="cr-popover-error">{error}</p>}

      {!loading && result && (
        <div className="cr-simplify-content">
          <p className="cr-simplify-main">{result.simplified}</p>
          {result.keyTakeaway && (
            <p className="cr-simplify-takeaway">
              <strong>Takeaway:</strong> {result.keyTakeaway}
            </p>
          )}
          <details className="cr-simplify-orig">
            <summary>Original passage</summary>
            <p>{originalText}</p>
          </details>
        </div>
      )}
    </div>
  );
};
