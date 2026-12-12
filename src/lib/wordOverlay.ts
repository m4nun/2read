import { extractSentenceAtOffset, normalizeLemma } from '@shared/text';
import type { ReadingMode, ReaderTheme, WordStatus } from '@shared/types';

/**
 * DOM overlay for the foliate-js chapter iframe:
 * - one idempotent <style> for learning-word underlines, read-along
 *   highlight and inline simplifications,
 * - time-sliced decoration that ONLY wraps LEARNING words (UNKNOWN/KNOWN
 *   words stay plain text nodes — a large DOM/memory saving),
 * - tap-target extraction for the lookup popover.
 */

const STYLE_ID = 'cr-overlay-style';
const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, dd';
const WORD_RE = /[A-Za-z][A-Za-z'-]*/g;
const SHOW_TEXT = 0x0004; // NodeFilter.SHOW_TEXT, realm-safe constant

const THEME_VARS: Record<ReaderTheme, { underline: string; ttsBg: string; simplifyBg: string; simplifyBorder: string; simplifyInk: string }> = {
  paper: {
    underline: '#c26a2b',
    ttsBg: 'rgba(194, 106, 43, 0.18)',
    simplifyBg: '#eef3f1',
    simplifyBorder: '#1c4e4a',
    simplifyInk: '#1b1a18',
  },
  sepia: {
    underline: '#a85f1f',
    ttsBg: 'rgba(122, 75, 30, 0.16)',
    simplifyBg: '#efe3cb',
    simplifyBorder: '#7a4b1e',
    simplifyInk: '#2c2419',
  },
  dark: {
    underline: '#d99a4e',
    ttsBg: 'rgba(79, 179, 168, 0.22)',
    simplifyBg: '#1d2b29',
    simplifyBorder: '#4fb3a8',
    simplifyInk: '#e6e2da',
  },
};

function overlayCss(theme: ReaderTheme): string {
  const v = THEME_VARS[theme];
  return [
    `:root{--cr-learning-underline:${v.underline};--cr-tts-bg:${v.ttsBg};--cr-simplify-bg:${v.simplifyBg};--cr-simplify-border:${v.simplifyBorder};--cr-simplify-ink:${v.simplifyInk};}`,
    `.cr-word-learning{text-decoration:underline dotted 1.5px;text-decoration-style:dotted;text-underline-offset:3px;text-decoration-color:var(--cr-learning-underline,#c26a2b);cursor:pointer;}`,
    `body.cr-mode-flow .cr-word-learning{text-decoration:none;}`,
    `.cr-tts-active{background:var(--cr-tts-bg,rgba(194,106,43,0.18));border-radius:3px;box-decoration-break:clone;-webkit-box-decoration-break:clone;}`,
    `.cr-simplify-inline{display:block;margin:.6em 0;padding:.65em .85em;background:var(--cr-simplify-bg,#eef3f1);border:1px solid var(--cr-simplify-border,#1c4e4a);border-radius:8px;font-size:.92em;line-height:1.55;color:var(--cr-simplify-ink,inherit);position:relative;}`,
    `.cr-simplify-inline__text{margin:0;}`,
    `.cr-simplify-inline__takeaway{margin:.45em 0 0;font-size:.92em;opacity:.85;}`,
    `.cr-simplify-inline__close{position:absolute;top:.25em;right:.4em;border:0;background:transparent;color:inherit;font:inherit;line-height:1;padding:.2em .35em;cursor:pointer;opacity:.65;}`,
  ].join('\n');
}

export function injectReaderOverlayStyles(
  doc: Document,
  mode: ReadingMode,
  theme: ReaderTheme,
): void {
  const css = overlayCss(theme);
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    (doc.head ?? doc.documentElement).appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  setReaderBodyMode(doc, mode);
}

export function setReaderBodyMode(doc: Document, mode: ReadingMode): void {
  const body = doc.body;
  if (!body) return;
  body.classList.toggle('cr-mode-flow', mode === 'flow');
  body.classList.toggle('cr-mode-deep', mode === 'deep');
}

/* ------------------------------------------------------------------ */
/* Learning-word decoration                                            */
/* ------------------------------------------------------------------ */

interface IdleWindow {
  requestIdleCallback?: (
    cb: (deadline: { timeRemaining: () => number; didTimeout: boolean }) => void,
    options?: { timeout?: number },
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
}

function isSkippableTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return true;
  const tag = parent.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') return true;
  if (parent.closest('.cr-word-learning, .cr-simplify-inline, script, style')) return true;
  return false;
}

export function decorateLearningWords(
  doc: Document,
  learningLemmas: Set<string>,
): () => void {
  let cancelled = false;
  let idleHandle: number | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cancel = (): void => {
    cancelled = true;
    const win = doc.defaultView as unknown as IdleWindow | null;
    if (idleHandle !== null && win?.cancelIdleCallback) win.cancelIdleCallback(idleHandle);
    idleHandle = null;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  if (learningLemmas.size === 0 || !doc.body) return cancel;

  const body = doc.body;
  const walker = doc.createTreeWalker(body, SHOW_TEXT);
  const textNodes: Text[] = [];
  let current: Node | null;
  while ((current = walker.nextNode()) !== null) {
    const node = current as Text;
    if (node.textContent && node.textContent.length >= 3 && !isSkippableTextNode(node)) {
      textNodes.push(node);
    }
  }
  if (textNodes.length === 0) return cancel;

  let index = 0;

  const wrapNode = (node: Text): void => {
    const text = node.textContent ?? '';
    WORD_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let lastIndex = 0;
    let hit = false;
    // Cheap pre-scan collects only matching ranges; plain nodes are never
    // rebuilt, replaced, or wrapped.
    const ranges: Array<{ start: number; end: number; lemma: string }> = [];
    while ((match = WORD_RE.exec(text)) !== null) {
      const raw = match[0];
      const lower = raw.toLowerCase();
      const lemma = normalizeLemma(lower);
      if (learningLemmas.has(lemma) || learningLemmas.has(lower)) {
        ranges.push({ start: match.index, end: match.index + raw.length, lemma });
        hit = true;
      }
    }
    if (!hit) return;

    const parent = node.parentNode;
    if (!parent) return;
    const fragment = doc.createDocumentFragment();
    for (const range of ranges) {
      if (range.start > lastIndex) {
        fragment.appendChild(doc.createTextNode(text.slice(lastIndex, range.start)));
      }
      const span = doc.createElement('span');
      span.className = 'cr-w cr-word-learning';
      span.dataset.lemma = range.lemma;
      span.textContent = text.slice(range.start, range.end);
      fragment.appendChild(span);
      lastIndex = range.end;
    }
    if (lastIndex < text.length) fragment.appendChild(doc.createTextNode(text.slice(lastIndex)));
    parent.replaceChild(fragment, node);
  };

  const processBatch = (): void => {
    if (cancelled) return;
    const deadline = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 6;
    let processed = 0;
    while (index < textNodes.length) {
      const node = textNodes[index];
      index += 1;
      processed += 1;
      if (node.isConnected) wrapNode(node);
      // Check the clock sparingly — every 16 nodes keeps overhead negligible.
      if (processed % 16 === 0 && (typeof performance !== 'undefined' ? performance.now() : Date.now()) > deadline) {
        break;
      }
    }
    if (index < textNodes.length && !cancelled) scheduleNext();
  };

  const win = doc.defaultView as unknown as IdleWindow | null;
  const scheduleNext = (): void => {
    if (cancelled) return;
    if (win?.requestIdleCallback) {
      idleHandle = win.requestIdleCallback(() => {
        idleHandle = null;
        processBatch();
      }, { timeout: 250 });
    } else {
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        processBatch();
      }, 0);
    }
  };

  scheduleNext();
  return cancel;
}

/* ------------------------------------------------------------------ */
/* Live status updates                                                 */
/* ------------------------------------------------------------------ */

function escapeAttrValue(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

function findLearningSpans(doc: Document, lemma: string): HTMLElement[] {
  const normalized = normalizeLemma(lemma);
  const raw = lemma.trim().toLowerCase();
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];
  for (const key of new Set([normalized, raw])) {
    if (!key) continue;
    const spans = doc.querySelectorAll<HTMLElement>(
      `.cr-word-learning[data-lemma="${escapeAttrValue(key)}"]`,
    );
    for (let i = 0; i < spans.length; i++) {
      const el = spans[i];
      if (!seen.has(el)) {
        seen.add(el);
        result.push(el);
      }
    }
  }
  return result;
}

export function updateWordStatusInDocument(
  doc: Document,
  lemma: string,
  status: WordStatus,
): void {
  const spans = findLearningSpans(doc, lemma);
  if (status === 'LEARNING') {
    if (spans.length > 0) {
      for (const span of spans) span.classList.add('cr-word-learning');
      return;
    }
    // Not decorated yet (e.g. just captured via lookup): decorate this
    // lemma time-sliced in the background instead of blocking on a scan.
    decorateLearningWords(doc, new Set([normalizeLemma(lemma), lemma.trim().toLowerCase()]));
    return;
  }
  // KNOWN / UNKNOWN: unwrap back to a plain text node immediately.
  for (const span of spans) {
    const parent = span.parentNode;
    if (!parent) continue;
    parent.replaceChild(doc.createTextNode(span.textContent ?? ''), span);
  }
}

/* ------------------------------------------------------------------ */
/* Tap target extraction                                               */
/* ------------------------------------------------------------------ */

export interface TapTarget {
  term: string;
  sentence: string;
  rect: DOMRect;
  blockEl: HTMLElement | null;
}

function closestBlock(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement) ?? null;
  return el?.closest(BLOCK_SELECTOR) ?? el;
}

function blockOffsetOf(block: HTMLElement | null, targetNode: Text, targetOffset: number): number {
  if (!block) return targetOffset;
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, SHOW_TEXT);
  let accumulated = 0;
  let currentNode: Node | null;
  while ((currentNode = walker.nextNode()) !== null) {
    if (currentNode === targetNode) return accumulated + targetOffset;
    accumulated += currentNode.textContent?.length ?? 0;
  }
  return targetOffset;
}

function sentenceFor(blockEl: HTMLElement | null, fallbackText: string, offset: number): string {
  const text = (blockEl?.textContent ?? fallbackText).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  // extractSentenceAtOffset cleans internally; offset drift from whitespace
  // collapsing in long blocks only shifts the window slightly.
  return extractSentenceAtOffset(text, offset) || text.slice(0, 280);
}

export function extractTapTarget(
  doc: Document,
  clientX: number,
  clientY: number,
): TapTarget | null {
  const view = doc.defaultView;

  // 1) Live selection (1–5 words; phrases supported).
  const selection = (view?.getSelection?.() ?? doc.getSelection?.()) as Selection | null;
  if (selection && !selection.isCollapsed && selection.anchorNode) {
    const term = selection.toString().replace(/\s+/g, ' ').trim();
    const wordCount = term ? term.split(' ').length : 0;
    if (term && wordCount >= 1 && wordCount <= 5 && selection.rangeCount > 0) {
      try {
        const range = selection.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        const blockEl = closestBlock(range.startContainer);
        const blockText = (blockEl?.textContent ?? '').replace(/\s+/g, ' ');
        const at = blockText.toLowerCase().indexOf(term.toLowerCase());
        return { term, sentence: sentenceFor(blockEl, term, at >= 0 ? at : 0), rect, blockEl };
      } catch {
        // fall through to caret detection
      }
    }
  }

  // 2) Caret under the tap point.
  const caretDoc = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let node: Node | null = null;
  let offset = 0;
  if (typeof caretDoc.caretRangeFromPoint === 'function') {
    const range = caretDoc.caretRangeFromPoint(clientX, clientY);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node && typeof caretDoc.caretPositionFromPoint === 'function') {
    const position = caretDoc.caretPositionFromPoint(clientX, clientY);
    if (position) {
      node = position.offsetNode;
      offset = position.offset;
    }
  }
  if (!node) return null;

  // Element caret: descend to the text child at the offset when possible.
  if (node.nodeType !== 3) {
    const elementNode = node as HTMLElement;
    const child = elementNode.childNodes[offset] ?? elementNode.firstChild;
    if (child?.nodeType === 3) {
      node = child;
      offset = 0;
    } else {
      node = child?.firstChild ?? null;
      offset = 0;
      if (!node || node.nodeType !== 3) return null;
    }
  }
  const textNode = node as Text;
  const parentEl = textNode.parentElement;
  if (!parentEl || parentEl.closest('.cr-simplify-inline, script, style')) return null;

  const text = textNode.textContent ?? '';
  WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let found: RegExpExecArray | null = null;
  let last: RegExpExecArray | null = null;
  while ((match = WORD_RE.exec(text)) !== null) {
    if (offset >= match.index && offset <= match.index + match[0].length) {
      found = match;
      break;
    }
    if (match.index + match[0].length <= offset) last = match;
  }
  const target = found ?? last;
  if (!target) return null;

  const blockEl = closestBlock(textNode);
  const start = (found ?? last)!.index;
  const end = start + (found ?? last)![0].length;
  const term = text.slice(start, end);
  if (!term) return null;

  let rect: DOMRect;
  try {
    const range = doc.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, end);
    rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      const spanRect = parentEl.getBoundingClientRect();
      rect = spanRect;
    }
  } catch {
    rect = parentEl.getBoundingClientRect();
  }

  const blockOffset = blockOffsetOf(blockEl, textNode, start);
  return { term, sentence: sentenceFor(blockEl, text, blockOffset), rect, blockEl };
}

/* ------------------------------------------------------------------ */
/* Inline simplification callout                                       */
/* ------------------------------------------------------------------ */

export function insertInlineSimplification(
  blockEl: HTMLElement,
  simplified: string,
  keyTakeaway: string,
): void {
  const doc = blockEl.ownerDocument;
  const parent = blockEl.parentNode;
  if (!parent || !doc) return;

  // Replace any existing callout sitting directly beneath this block.
  let sibling = blockEl.nextSibling;
  while (sibling && sibling.nodeType === 1 && (sibling as HTMLElement).classList?.contains('cr-simplify-inline')) {
    const next = sibling.nextSibling;
    sibling.remove();
    sibling = next;
  }

  const cleanSimplified = simplified.trim();
  const cleanTakeaway = keyTakeaway.trim();
  if (!cleanSimplified && !cleanTakeaway) return;

  const box = doc.createElement('aside');
  box.className = 'cr-simplify-inline';
  box.setAttribute('role', 'note');

  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'cr-simplify-inline__close';
  close.setAttribute('aria-label', 'Dismiss simplification');
  close.textContent = '×';
  close.addEventListener('click', () => box.remove(), { once: true });
  box.appendChild(close);

  if (cleanSimplified) {
    const p = doc.createElement('p');
    p.className = 'cr-simplify-inline__text';
    p.textContent = cleanSimplified;
    box.appendChild(p);
  }
  if (cleanTakeaway) {
    const p = doc.createElement('p');
    p.className = 'cr-simplify-inline__takeaway';
    const strong = doc.createElement('strong');
    strong.textContent = 'Key takeaway: ';
    p.appendChild(strong);
    p.appendChild(doc.createTextNode(cleanTakeaway));
    box.appendChild(p);
  }

  parent.insertBefore(box, blockEl.nextSibling);
}
