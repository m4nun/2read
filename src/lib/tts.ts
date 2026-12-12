import { speakText, stopSpeaking } from './platform';

/**
 * Karaoke-style, sentence-by-sentence read-along inside a foliate-js
 * chapter document.
 *
 * Performance rules honored here:
 * - Units are extracted lazily per chapter (element references + plain
 *   strings only — no DOM wrapping, no clones, no per-word nodes).
 * - Exactly one `.cr-tts-active` class mutation pair per sentence change.
 * - Smooth scrolling happens only when the active block is off-screen.
 * - Every async utterance races an "interrupt" deferred, because Android
 *   TTS `speak()` promises may never settle after `stop()` clears its
 *   pending requests; a monotonically increasing generation token makes
 *   stale continuations no-ops.
 */

export interface TtsState {
  playing: boolean;
  rate: number;
  currentIndex: number;
  total: number;
  currentText: string;
}

type StateCallback = (state: TtsState) => void;
type SectionEndCallback = () => void;

interface TtsUnit {
  el: HTMLElement;
  text: string;
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, dd';
const ACTIVE_CLASS = 'cr-tts-active';
const MIN_RATE = 0.8;
const MAX_RATE = 1.6;

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
}

function splitSentences(text: string): string[] {
  if (text.length <= 240) return [text];
  const sentences: string[] = [];
  const parts = text.match(/[^.!?]+(?:[.!?]+["')\]]*)?\s*/g) ?? [text];
  for (const part of parts) {
    const clean = part.replace(/\s+/g, ' ').trim();
    if (clean) sentences.push(clean);
  }
  return sentences.length > 0 ? sentences : [text];
}

export class ReadAlongController {
  private doc: Document | null = null;
  private units: TtsUnit[] = [];
  private extracted = false;

  private playing = false;
  private rate: number;
  private currentIndex = 0;

  private generation = 0;
  private interrupt: (() => void) | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  private readonly stateCallbacks = new Set<StateCallback>();
  private readonly sectionEndCallbacks = new Set<SectionEndCallback>();

  constructor(options?: { rate?: number } | number) {
    const initial = typeof options === 'number' ? options : options?.rate;
    this.rate = clampRate(initial ?? 1.15);
  }

  /* ------------------------------ lifecycle ------------------------------ */

  loadDocument(doc: Document): void {
    if (this.destroyed) return;
    this.invalidate();
    this.clearHighlight();
    this.doc = doc;
    this.units = [];
    this.extracted = false;
    this.currentIndex = 0;
    this.playing = false;
    this.emitState();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.invalidate();
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.clearHighlight();
    this.stateCallbacks.clear();
    this.sectionEndCallbacks.clear();
    this.doc = null;
    this.units = [];
    void stopSpeaking().catch(() => undefined);
  }

  /* ------------------------------ transport ------------------------------ */

  play(startIndex?: number): void {
    if (this.destroyed || !this.doc) return;
    this.ensureExtracted();
    if (this.units.length === 0) return;
    if (startIndex !== undefined) {
      this.currentIndex = Math.min(this.units.length - 1, Math.max(0, Math.floor(startIndex)));
    } else if (this.currentIndex >= this.units.length) {
      this.currentIndex = 0;
    }
    this.playing = true;
    void this.speakFrom(this.currentIndex);
  }

  pause(): void {
    if (this.destroyed) return;
    this.playing = false;
    this.invalidate(); // keeps highlight + position; speech is cancelled
    this.emitState();
  }

  stop(): void {
    if (this.destroyed) return;
    this.playing = false;
    this.invalidate();
    this.clearHighlight();
    this.currentIndex = 0;
    this.emitState();
  }

  next(): void {
    if (this.destroyed || !this.doc) return;
    this.ensureExtracted();
    if (this.units.length === 0) return;
    if (this.currentIndex >= this.units.length - 1) {
      if (this.playing) this.finishSection();
      else {
        this.currentIndex = this.units.length - 1;
        this.applyHighlight();
        this.emitState();
      }
      return;
    }
    this.currentIndex += 1;
    if (this.playing) void this.speakFrom(this.currentIndex);
    else {
      this.applyHighlight();
      this.emitState();
    }
  }

  prev(): void {
    if (this.destroyed || !this.doc) return;
    this.ensureExtracted();
    if (this.units.length === 0) return;
    this.currentIndex = Math.max(0, this.currentIndex - 1);
    if (this.playing) void this.speakFrom(this.currentIndex);
    else {
      this.applyHighlight();
      this.emitState();
    }
  }

  setRate(rate: number): void {
    if (this.destroyed) return;
    this.rate = clampRate(rate);
    this.emitState();
    if (!this.playing) return;
    // The slider fires continuously; debounce the value into one restart.
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.playing && !this.destroyed) void this.speakFrom(this.currentIndex);
    }, 180);
  }

  /* ------------------------------ callbacks ------------------------------ */

  onStateChange(cb: StateCallback): () => void {
    this.stateCallbacks.add(cb);
    cb(this.getState());
    return () => {
      this.stateCallbacks.delete(cb);
    };
  }

  onSectionEnd(cb: SectionEndCallback): () => void {
    this.sectionEndCallbacks.add(cb);
    return () => {
      this.sectionEndCallbacks.delete(cb);
    };
  }

  getState(): TtsState {
    return {
      playing: this.playing,
      rate: this.rate,
      currentIndex: this.currentIndex,
      total: this.units.length,
      currentText: this.units[this.currentIndex]?.text ?? '',
    };
  }

  /* ------------------------------ internals ------------------------------ */

  /** Bumps the generation, wakes any raced utterance, cancels speech. */
  private invalidate(): void {
    this.generation += 1;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.interrupt?.();
    this.interrupt = null;
    void stopSpeaking().catch(() => undefined);
  }

  private ensureExtracted(): void {
    if (this.extracted || !this.doc) return;
    this.extracted = true;
    const doc = this.doc;
    const units: TtsUnit[] = [];
    const elements = doc.querySelectorAll<HTMLElement>(BLOCK_SELECTOR);
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.closest('.cr-simplify-inline')) continue;
      const raw = el.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (!raw) continue;
      const isHeading = el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3' || el.tagName === 'H4';
      if (isHeading || raw.length <= 240) {
        units.push({ el, text: raw });
      } else {
        for (const sentence of splitSentences(raw)) units.push({ el, text: sentence });
      }
    }
    this.units = units;
    if (this.currentIndex >= units.length) this.currentIndex = 0;
  }

  private async speakFrom(startIndex: number): Promise<void> {
    const gen = ++this.generation;
    this.interrupt?.();
    await stopSpeaking().catch(() => undefined);
    if (this.destroyed || gen !== this.generation || !this.playing) return;

    let index = startIndex;
    while (!this.destroyed && gen === this.generation && this.playing) {
      const unit = this.units[index];
      if (!unit) break;
      this.currentIndex = index;
      this.highlightUnit(unit);
      this.emitState();

      // Never-settling Android stop() promises are raced against invalidate().
      let wake: () => void = () => undefined;
      const interrupted = new Promise<void>((resolve) => {
        wake = resolve;
      });
      this.interrupt = wake;
      await Promise.race([speakText(unit.text, this.rate), interrupted]);
      this.interrupt = null;

      if (this.destroyed || gen !== this.generation || !this.playing) return;
      index += 1;
    }

    if (!this.destroyed && gen === this.generation && this.playing && index >= this.units.length) {
      this.finishSection();
    }
  }

  private finishSection(): void {
    this.playing = false;
    this.invalidate();
    this.clearHighlight();
    this.emitState();
    for (const cb of this.sectionEndCallbacks) {
      try {
        cb();
      } catch {
        // A broken subscriber must not break playback teardown.
      }
    }
  }

  private highlightUnit(unit: TtsUnit): void {
    const doc = this.doc;
    if (!doc) return;
    const previous = doc.querySelector(`.${ACTIVE_CLASS}`);
    if (previous && previous !== unit.el) previous.classList.remove(ACTIVE_CLASS);
    unit.el.classList.add(ACTIVE_CLASS);
    this.scrollIfOutsideViewport(unit.el);
  }

  private applyHighlight(): void {
    const unit = this.units[this.currentIndex];
    if (unit) this.highlightUnit(unit);
  }

  private clearHighlight(): void {
    const doc = this.doc;
    if (!doc) return;
    const active = doc.querySelectorAll(`.${ACTIVE_CLASS}`);
    for (let i = 0; i < active.length; i++) active[i].classList.remove(ACTIVE_CLASS);
  }

  private scrollIfOutsideViewport(el: HTMLElement): void {
    try {
      const doc = this.doc;
      const viewHeight = doc?.documentElement?.clientHeight || doc?.body?.clientHeight || 0;
      if (!viewHeight) return;
      const rect = el.getBoundingClientRect();
      // Generous margin: only nudge when the block is clearly off-screen.
      if (rect.bottom < 64 || rect.top > viewHeight - 64 || rect.right < 0 || rect.left > (doc?.documentElement?.clientWidth ?? rect.left + 1)) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    } catch {
      // Paginated custom layouts may reject native scrolling — highlighting
      // alone is still correct behaviour.
    }
  }

  private emitState(): void {
    if (this.destroyed) return;
    const state = this.getState();
    for (const cb of this.stateCallbacks) {
      try {
        cb(state);
      } catch {
        // Subscriber errors must not kill playback.
      }
    }
  }
}
