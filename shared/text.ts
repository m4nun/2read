/**
 * Lightweight, zero-dependency text utilities for ContextRead:
 * - Lemma normalization
 * - Cloze masking for contextual flashcards
 * - Fast word tokenization & Chapter Comprehension Score (% Known Words)
 */

// Common high-frequency English words assumed known even before user builds a large bank.
const CORE_ENGLISH_STOPWORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not',
  'on', 'with', 'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by', 'from',
  'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one', 'all', 'would',
  'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which',
  'go', 'me', 'when', 'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know',
  'take', 'people', 'into', 'year', 'your', 'good', 'some', 'could', 'them', 'see',
  'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think',
  'also', 'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way',
  'even', 'new', 'want', 'because', 'any', 'these', 'give', 'day', 'most', 'us', 'is',
  'are', 'was', 'were', 'been', 'being', 'has', 'had', 'does', 'did', 'done', 'may',
  'might', 'must', 'shall', 'should', 'am', 'very', 'more', 'much', 'many', 'such',
  'here', 'where', 'why', 'while', 'before', 'between', 'under', 'through', 'during',
  'each', 'few', 'both', 'own', 'same', 'too', 'still', 'again', 'further', 'once',
  'off', 'down', 'above', 'below', 'against', 'without', 'within', 'around', 'among',
  'high', 'low', 'long', 'small', 'large', 'next', 'early', 'young', 'important',
  'public', 'bad', 'able', 'made', 'said', 'went', 'found', 'used', 'part', 'place',
  'case', 'week', 'company', 'system', 'program', 'question', 'number', 'night',
  'point', 'home', 'water', 'room', 'mother', 'area', 'money', 'story', 'fact',
  'month', 'lot', 'right', 'study', 'book', 'eye', 'job', 'word', 'business', 'issue',
  'side', 'kind', 'head', 'house', 'service', 'friend', 'father', 'power', 'hour',
  'game', 'line', 'end', 'member', 'law', 'car', 'city', 'community', 'name', 'three',
  'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'however', 'therefore',
]);

export function normalizeLemma(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '')
    .replace(/\s+/g, ' ');
  if (!clean || clean.includes(' ')) return clean;
  // Simple light English stemmer for single-word lookups (AI returns canonical lemma when available)
  if (clean.length > 5 && clean.endsWith('ies')) return clean.slice(0, -3) + 'y';
  if (clean.length > 5 && clean.endsWith('ing')) return clean.slice(0, -3);
  if (clean.length > 4 && clean.endsWith('ed') && !clean.endsWith('eed')) return clean.slice(0, -2);
  if (clean.length > 4 && clean.endsWith('es') && /(s|x|z|ch|sh)es$/.test(clean)) return clean.slice(0, -2);
  if (clean.length > 3 && clean.endsWith('s') && !clean.endsWith('ss')) return clean.slice(0, -1);
  return clean;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Generates a contextual cloze-masked sentence:
 * "Central banks raise interest rates to cool down entrenched inflation."
 * -> "Central banks raise interest rates to cool down _______ inflation."
 */
export function buildClozeSentence(sentence: string, term: string): string {
  const trimmedSentence = sentence.trim().replace(/\s+/g, ' ');
  const cleanTerm = term.trim();
  if (!trimmedSentence || !cleanTerm) return trimmedSentence;

  const exactRegex = new RegExp(`\\b${escapeRegExp(cleanTerm)}\\b`, 'i');
  if (exactRegex.test(trimmedSentence)) {
    return trimmedSentence.replace(exactRegex, '_______');
  }

  // Fallback: match stem/inflection for single words
  const stem = normalizeLemma(cleanTerm);
  if (stem.length >= 3 && !stem.includes(' ')) {
    const stemRegex = new RegExp(`\\b${escapeRegExp(stem)}[a-z]*\\b`, 'i');
    if (stemRegex.test(trimmedSentence)) {
      return trimmedSentence.replace(stemRegex, '_______');
    }
  }

  return `${trimmedSentence} [_______]`;
}

/**
 * Fast regex word extractor (avoids allocating heavy NLP structures).
 */
export function extractWords(text: string): string[] {
  const matches = text.match(/[A-Za-z][A-Za-z'-]{1,}/g);
  return matches ?? [];
}

export interface ComprehensionScore {
  totalWords: number;
  uniqueWords: number;
  knownPercentage: number;
  learningMatches: number;
  unknownHardWords: string[];
}

/**
 * Computes Chapter Comprehension Score (% Known Words) in O(N) time.
 * Treats common English words + user's KNOWN words as known, and flags LEARNING + unfamiliar words.
 */
export function computeComprehensionScore(
  chapterText: string,
  knownLemmas: Set<string>,
  learningLemmas: Set<string>
): ComprehensionScore {
  const words = extractWords(chapterText);
  if (words.length === 0) {
    return {
      totalWords: 0,
      uniqueWords: 0,
      knownPercentage: 100,
      learningMatches: 0,
      unknownHardWords: [],
    };
  }

  let knownTokens = 0;
  let learningMatches = 0;
  const uniqueSet = new Set<string>();
  const unknownCounts = new Map<string, number>();

  for (let i = 0; i < words.length; i++) {
    const lower = words[i].toLowerCase();
    const lemma = normalizeLemma(lower);
    uniqueSet.add(lemma);

    if (learningLemmas.has(lower) || learningLemmas.has(lemma)) {
      learningMatches++;
      continue;
    }

    if (
      knownLemmas.has(lower) ||
      knownLemmas.has(lemma) ||
      CORE_ENGLISH_STOPWORDS.has(lower) ||
      lower.length <= 3
    ) {
      knownTokens++;
    } else {
      unknownCounts.set(lower, (unknownCounts.get(lower) ?? 0) + 1);
    }
  }

  // Weight baseline English comprehension realistically:
  // Words in stopwords/known count as known; short common words count as known;
  // unfamiliar domain vocabulary lowers the score proportionally.
  const knownPercentage = Math.round((knownTokens / words.length) * 100);

  const unknownHardWords = Array.from(unknownCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w]) => w);

  return {
    totalWords: words.length,
    uniqueWords: uniqueSet.size,
    knownPercentage,
    learningMatches,
    unknownHardWords,
  };
}

/**
 * Extracts the surrounding sentence for a word offset inside a paragraph string.
 */
export function extractSentenceAtOffset(paragraph: string, offset: number): string {
  const clean = paragraph.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= 280) return clean;

  const clamped = Math.max(0, Math.min(offset, clean.length - 1));
  let start = clamped;
  while (start > 0 && !/[.!?]\s/.test(clean.slice(start - 2, start))) {
    start--;
    if (clamped - start > 240) break;
  }
  let end = clamped;
  while (end < clean.length && !/[.!?]/.test(clean[end])) {
    end++;
    if (end - clamped > 240) break;
  }
  if (end < clean.length) end++;
  return clean.slice(start, end).trim();
}
