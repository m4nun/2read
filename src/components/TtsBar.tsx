import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Square } from 'lucide-react';

interface TtsBarProps {
  playing: boolean;
  rate: number;
  currentIndex: number;
  total: number;
  currentText: string;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRateChange: (rate: number) => void;
  onStop: () => void;
}

const SPEED_PRESETS = [1.0, 1.15, 1.25, 1.4] as const;

export const TtsBar: React.FC<TtsBarProps> = ({
  playing,
  rate,
  currentIndex,
  total,
  currentText,
  onTogglePlay,
  onPrev,
  onNext,
  onRateChange,
  onStop,
}) => {
  return (
    <div className="cr-tts-bar" role="region" aria-label="Synchronized Read-Along Controls">
      <div className="cr-tts-controls">
        <button type="button" className="cr-icon-btn" onClick={onPrev} title="Previous sentence" aria-label="Previous sentence">
          <SkipBack size={16} />
        </button>
        <button
          type="button"
          className="cr-btn cr-btn-primary cr-btn-sm cr-tts-play"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause Read-Along' : 'Play Read-Along'}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
          <span>{playing ? 'Pause' : 'Read Along'}</span>
        </button>
        <button type="button" className="cr-icon-btn" onClick={onNext} title="Next sentence" aria-label="Next sentence">
          <SkipForward size={16} />
        </button>
      </div>

      <div className="cr-tts-snippet" title={currentText}>
        <span className="cr-tts-counter">
          {total > 0 ? `${currentIndex + 1}/${total}` : 'Ready'}
        </span>
        <span className="cr-tts-text">{currentText || 'Synchronized karaoke read-along'}</span>
      </div>

      <div className="cr-tts-speeds">
        {SPEED_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={`cr-speed-pill ${Math.abs(rate - preset) < 0.03 ? 'active' : ''}`}
            onClick={() => onRateChange(preset)}
          >
            {preset.toFixed(preset === 1.0 || preset === 1.4 ? 1 : 2)}×
          </button>
        ))}
        <button type="button" className="cr-icon-btn" onClick={onStop} title="Stop Read-Along" aria-label="Stop Read-Along">
          <Square size={14} />
        </button>
      </div>
    </div>
  );
};
