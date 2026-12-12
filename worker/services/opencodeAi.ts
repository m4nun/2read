import { buildClozeSentence, extractWords, normalizeLemma } from '../../shared/text';
import type { LookupResult, SimplifyResult, WarmupBrief, WarmupTerm } from '../../shared/types';
import type { CloudflareEnv } from '../env';
import { asString, sha256Hex, simpleHash, truncate } from '../lib/util';

const DEFAULT_BASE_URL = 'https://opencode.ai/zen/go/v1';
const DEFAULT_MODEL = 'deepseek-v4.1-flash';
const DEFAULT_FALLBACK_MODEL = 'muse-ember-1.1-free';
const CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const PROMPT_VERSION = 'v1';
const REQUEST_TIMEOUT_MS = 15_000;

const LANGUAGE_NAMES: Record<string, string> = {
  th: 'Thai',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  vi: 'Vietnamese',
  es: 'Spanish',
  de: 'German',
  fr: 'French',
  none: 'English only',
};

const SYSTEM_PROMPT =
  'You are ContextRead, a precise bilingual reading assistant for English non-fiction and finance readers. ' +
  'You always answer with a single valid JSON object only — no markdown fences, no commentary, no extra keys.';

export interface LookupParams {
  term: string;
  sentence: string;
  surroundingText?: string;
  bookTitle?: string;
  nativeLang: string;
  model?: string;
}

export interface SimplifyParams {
  text: string;
  context?: string;
  nativeLang?: string;
  model?: string;
}

export interface WarmupParams {
  chapterKey: string;
  chapterTitle: string;
  chapterText: string;
  nativeLang: string;
  model?: string;
}

export interface FreshContextParams {
  term: string;
  contextualDefinition: string;
  simpleEnglish: string;
  model?: string;
}

export interface FreshContextResult {
  sentence: string;
  cloze: string;
}

interface ChatSettings {
  model?: string;
  messages: Array<{ role: 'system' | 'user'; content: string }>;
  temperature?: number;
  maxTokens?: number;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string } | string;
}

type JsonObject = Record<string, unknown>;

interface Attempt<T> {
  value: T;
  fromAi: boolean;
}

/* ------------------------------------------------------------------ */
/* Low-level transport + cache                                         */
/* ------------------------------------------------------------------ */

function apiKey(env: CloudflareEnv): string {
  return typeof env.OPENCODE_GO_API_KEY === 'string' ? env.OPENCODE_GO_API_KEY.trim() : '';
}

function baseUrl(env: CloudflareEnv): string {
  const raw = env.OPENCODE_GO_BASE_URL || DEFAULT_BASE_URL;
  return raw.replace(/\/+$/, '');
}

function modelChain(env: CloudflareEnv, requested?: string): string[] {
  const primary = (requested && requested.trim()) || env.OPENCODE_GO_MODEL || DEFAULT_MODEL;
  const fallback = env.OPENCODE_GO_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL;
  return primary === fallback ? [primary] : [primary, fallback];
}

function languageName(code: string): string {
  return LANGUAGE_NAMES[(code || 'th').toLowerCase()] ?? code;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function readContent(payload: ChatCompletionResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
  }
  return '';
}

/** Calls the OpenAI-compatible endpoint, retrying once with the fallback model. */
async function chat(env: CloudflareEnv, settings: ChatSettings): Promise<string | null> {
  const key = apiKey(env);
  if (!key) return null;

  const endpoint = `${baseUrl(env)}/chat/completions`;

  for (const model of modelChain(env, settings.model)) {
    try {
      const response = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: settings.messages,
            temperature: settings.temperature ?? 0.3,
            max_tokens: settings.maxTokens ?? 500,
            stream: false,
          }),
        },
        REQUEST_TIMEOUT_MS
      );

      if (!response.ok) continue;

      const payload = (await response.json()) as ChatCompletionResponse;
      const content = readContent(payload);
      if (content) return content;
    } catch {
      // Network error / timeout — fall through to the next model.
    }
  }

  return null;
}

async function cacheGet<T>(env: CloudflareEnv, key: string): Promise<T | null> {
  if (!env.AI_CACHE) return null;
  try {
    const raw = await env.AI_CACHE.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function cachePut(env: CloudflareEnv, key: string, value: unknown): Promise<void> {
  if (!env.AI_CACHE) return;
  try {
    await env.AI_CACHE.put(key, JSON.stringify(value), {
      expirationTtl: CACHE_TTL_SECONDS,
    });
  } catch {
    // Cache writes are best-effort; never fail a request because of KV.
  }
}

/* ------------------------------------------------------------------ */
/* JSON parsing helpers                                               */
/* ------------------------------------------------------------------ */

function extractJsonObject(raw: string): JsonObject | null {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as JsonObject) : null;
  } catch {
    return null;
  }
}

function field(record: JsonObject, ...names: string[]): unknown {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(record, name)) return record[name];
  }
  return undefined;
}

function stringField(record: JsonObject, ...names: string[]): string {
  return asString(field(record, ...names)).trim();
}

function nullableString(record: JsonObject, ...names: string[]): string | null {
  const value = asString(field(record, ...names)).trim();
  if (!value) return null;
  const lowered = value.toLowerCase();
  return lowered === 'null' || lowered === 'none' || lowered === 'n/a' ? null : value;
}

/* ------------------------------------------------------------------ */
/* Deterministic fallbacks (used when no API key / AI unavailable)     */
/* ------------------------------------------------------------------ */

function fallbackLookup(params: LookupParams): LookupResult {
  const term = params.term.trim();
  const lemma = normalizeLemma(term) || term.toLowerCase();
  const sentence = params.sentence.replace(/\s+/g, ' ').trim();
  const shortSentence = truncate(sentence, 220);

  return {
    term,
    lemma,
    contextualDefinition: shortSentence
      ? `In this passage, "${term}" appears in: "${shortSentence}"`
      : `"${term}" appears in this passage.`,
    simpleEnglish: `"${term}" is the key word here — read the whole sentence to see how it is used.`,
    nativeGloss: '',
    partOfSpeech: 'unknown',
    suggestedPhrase: null,
    suggestedPhraseMeaning: null,
    cached: false,
  };
}

function fallbackSimplify(params: SimplifyParams): SimplifyResult {
  const clean = params.text.replace(/\s+/g, ' ').trim();
  const firstSentence = clean.match(/[^.!?]+[.!?]+/)?.[0]?.trim() ?? clean;
  return {
    simplified: clean,
    keyTakeaway: truncate(firstSentence, 200) || 'No text to simplify.',
    cached: false,
  };
}

const COMMON_WORDS = new Set([
  'because', 'between', 'through', 'however', 'without', 'another', 'something',
  'anything', 'nothing', 'everything', 'everyone', 'someone', 'themselves', 'themself',
  'important', 'different', 'possible', 'perhaps', 'already', 'always', 'never',
  'actually', 'usually', 'really', 'simply', 'example', 'number', 'people', 'things',
  'before', 'after', 'during', 'against', 'around', 'within', 'becomes', 'became',
  'happens', 'happened', 'making', 'taking', 'getting', 'going', 'coming', 'looking',
  'market', 'company', 'business', 'chapter', 'section', 'following', 'including',
]);

function fallbackWarmup(params: WarmupParams): WarmupBrief {
  const text = truncate(params.chapterText || '', 10_000);
  const sentences = (text.match(/[^.!?]+[.!?]+/g) ?? [])
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => sentence.length >= 45)
    .slice(0, 3);

  const summaryBullets =
    sentences.length > 0
      ? sentences.map((sentence) => truncate(sentence, 220))
      : [
          `This chapter${params.chapterTitle ? `, "${params.chapterTitle}",` : ''} introduces the key ideas you are about to read.`,
        ];

  const counts = new Map<string, { surface: string; count: number }>();
  for (const raw of extractWords(text)) {
    const lower = raw.toLowerCase();
    if (lower.length < 7 || COMMON_WORDS.has(lower)) continue;
    const lemma = normalizeLemma(lower);
    const entry = counts.get(lemma) ?? { surface: raw, count: 0 };
    entry.count += 1;
    counts.set(lemma, entry);
  }

  const keyTerms: WarmupTerm[] = Array.from(counts.entries())
    .sort((a, b) => b[1].count - a[1].count || b[0].length - a[0].length)
    .slice(0, 9)
    .map(([lemma, entry]) => ({
      term: entry.surface,
      meaning: `A recurring term in this chapter (${entry.count} mention${entry.count === 1 ? '' : 's'}) — watch how the author uses "${lemma}".`,
      nativeGloss: params.nativeLang === 'none' ? '' : '',
    }));

  return {
    chapterKey: params.chapterKey,
    summaryBullets,
    keyTerms,
    cached: false,
  };
}

function fallbackFreshContext(params: FreshContextParams): FreshContextResult {
  const term = params.term.trim();
  const templates = [
    `Analysts pointed to "${term}" as the key factor behind the sudden shift in the market.`,
    `The briefing used "${term}" to explain why investors are rethinking their long-term strategy.`,
    `Understanding "${term}" is essential before making any serious financial decision.`,
    `In the report, "${term}" described a trend that few people had noticed before.`,
  ];
  const sentence = templates[simpleHash(term) % templates.length];
  return {
    sentence,
    cloze: buildClozeSentence(sentence, term),
  };
}

/* ------------------------------------------------------------------ */
/* Public typed functions                                             */
/* ------------------------------------------------------------------ */

export async function aiContextualLookup(
  env: CloudflareEnv,
  params: LookupParams
): Promise<LookupResult> {
  const term = params.term.trim();
  const sentence = truncate(params.sentence.replace(/\s+/g, ' ').trim(), 800);
  const surroundingText = truncate((params.surroundingText ?? '').replace(/\s+/g, ' ').trim(), 1_800);
  const bookTitle = truncate((params.bookTitle ?? '').trim(), 200);
  const nativeLang = (params.nativeLang || 'th').toLowerCase();
  const model = params.model?.trim() || env.OPENCODE_GO_MODEL || DEFAULT_MODEL;

  const cacheKey = `ai:lookup:${PROMPT_VERSION}:${await sha256Hex(
    JSON.stringify({ term, sentence, surroundingText, bookTitle, nativeLang, model })
  )}`;

  const cached = await cacheGet<LookupResult>(env, cacheKey);
  if (cached) {
    return { ...cached, term, cached: true };
  }

  const attempt = await runLookup(env, {
    term,
    sentence,
    surroundingText,
    bookTitle,
    nativeLang,
    model,
  });

  if (attempt.fromAi) {
    const { cached: _omit, ...toCache } = attempt.value;
    await cachePut(env, cacheKey, toCache);
  }

  return attempt.value;
}

async function runLookup(env: CloudflareEnv, params: LookupParams): Promise<Attempt<LookupResult>> {
  const fallback = fallbackLookup(params);
  if (!apiKey(env)) return { value: fallback, fromAi: false };

  const langName = languageName(params.nativeLang);
  const nativeInstruction =
    params.nativeLang === 'none'
      ? 'nativeGloss must be an empty string (the reader only wants English).'
      : `nativeGloss must be a concise ${langName} translation of the contextual meaning (2-8 words).`;

  const content = await chat(env, {
    model: params.model,
    maxTokens: 450,
    temperature: 0.25,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          `The reader tapped this word or phrase: "${params.term}"`,
          `Sentence: "${params.sentence || params.term}"`,
          params.surroundingText ? `Surrounding text: "${params.surroundingText}"` : '',
          params.bookTitle ? `Book: "${params.bookTitle}"` : '',
          `Reader's native language: ${params.nativeLang} (${langName}).`,
          '',
          'Return a single JSON object with exactly these keys:',
          '{',
          '  "lemma": "canonical lowercase dictionary form; keep a phrase as a phrase",',
          '  "partOfSpeech": "noun | verb | adjective | adverb | phrase | idiom ...",',
          '  "contextualDefinition": "one precise sentence defining the term AS USED in this sentence",',
          '  "simpleEnglish": "plain English explanation at CEFR B1 level, max 25 words",',
          `  "nativeGloss": "concise translation of the contextual meaning",`,
          '  "suggestedPhrase": "a common multi-word collocation or phrase from the sentence containing the term that is worth learning (e.g. \\"treasury yield curve\\", \\"hedge against inflation\\"), or null",',
          '  "suggestedPhraseMeaning": "plain-English meaning of suggestedPhrase, or null"',
          '}',
          '',
          `Rules: ${nativeInstruction} contextualDefinition must reflect this exact context, not a generic dictionary entry.`,
          'Only suggest suggestedPhrase when it is a real, reusable collocation containing the term (2-4 words); otherwise use null for both phrase fields.',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ],
  });

  if (!content) return { value: fallback, fromAi: false };

  const parsed = extractJsonObject(content);
  if (!parsed) return { value: fallback, fromAi: false };

  const lemma = normalizeLemma(stringField(parsed, 'lemma') || params.term) || params.term.toLowerCase();
  const contextualDefinition =
    stringField(parsed, 'contextualDefinition', 'contextual_definition') ||
    fallback.contextualDefinition;
  const simpleEnglish =
    stringField(parsed, 'simpleEnglish', 'simple_english') || fallback.simpleEnglish;
  const nativeGloss =
    params.nativeLang === 'none'
      ? ''
      : stringField(parsed, 'nativeGloss', 'native_gloss') || fallback.nativeGloss;

  let suggestedPhrase = nullableString(parsed, 'suggestedPhrase', 'suggested_phrase');
  let suggestedPhraseMeaning = nullableString(
    parsed,
    'suggestedPhraseMeaning',
    'suggested_phrase_meaning'
  );

  if (!suggestedPhrase) {
    suggestedPhraseMeaning = null;
  } else if (!suggestedPhraseMeaning) {
    suggestedPhraseMeaning = `A common expression built around "${params.term}".`;
  }

  // A "phrase" identical to the tapped single word is not worth surfacing.
  if (
    suggestedPhrase &&
    suggestedPhrase.toLowerCase() === params.term.toLowerCase() &&
    !suggestedPhrase.includes(' ')
  ) {
    suggestedPhrase = null;
    suggestedPhraseMeaning = null;
  }

  return {
    fromAi: true,
    value: {
      term: params.term,
      lemma,
      contextualDefinition,
      simpleEnglish,
      nativeGloss,
      partOfSpeech: stringField(parsed, 'partOfSpeech', 'part_of_speech') || 'unknown',
      suggestedPhrase,
      suggestedPhraseMeaning,
      cached: false,
    },
  };
}

export async function aiSimplifySentence(
  env: CloudflareEnv,
  params: SimplifyParams
): Promise<SimplifyResult> {
  const text = truncate(params.text.replace(/\s+/g, ' ').trim(), 4_000);
  const context = truncate((params.context ?? '').replace(/\s+/g, ' ').trim(), 1_200);
  const nativeLang = (params.nativeLang || 'en').toLowerCase();
  const model = params.model?.trim() || env.OPENCODE_GO_MODEL || DEFAULT_MODEL;

  const cacheKey = `ai:simplify:${PROMPT_VERSION}:${await sha256Hex(
    JSON.stringify({ text, context, nativeLang, model })
  )}`;

  const cached = await cacheGet<SimplifyResult>(env, cacheKey);
  if (cached) return { ...cached, cached: true };

  const fallback = fallbackSimplify(params);
  if (!apiKey(env)) return fallback;

  const content = await chat(env, {
    model,
    maxTokens: 550,
    temperature: 0.3,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          'Rewrite the passage below in clear, plain English while preserving every technical or domain-specific fact, number, and nuance.',
          context ? `Surrounding context: "${context}"` : '',
          `Passage: "${text}"`,
          '',
          'Return a JSON object with exactly these keys:',
          '{',
          '  "simplified": "the rewritten passage, same meaning, simpler sentences",',
          '  "keyTakeaway": "one short sentence capturing the core point"',
          '}',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ],
  });

  if (!content) return fallback;
  const parsed = extractJsonObject(content);
  if (!parsed) return fallback;

  const simplified = stringField(parsed, 'simplified') || fallback.simplified;
  const keyTakeaway = stringField(parsed, 'keyTakeaway', 'key_takeaway') || fallback.keyTakeaway;

  const result: SimplifyResult = { simplified, keyTakeaway, cached: false };
  const { cached: _omit, ...toCache } = result;
  await cachePut(env, cacheKey, toCache);
  return result;
}

export async function aiWarmupBrief(
  env: CloudflareEnv,
  params: WarmupParams
): Promise<WarmupBrief> {
  const chapterText = truncate(params.chapterText || '', 10_000);
  const chapterTitle = truncate((params.chapterTitle ?? '').trim(), 300);
  const nativeLang = (params.nativeLang || 'th').toLowerCase();
  const model = params.model?.trim() || env.OPENCODE_GO_MODEL || DEFAULT_MODEL;

  const cacheKey = `ai:warmup:${PROMPT_VERSION}:${await sha256Hex(
    JSON.stringify({ chapterKey: params.chapterKey, chapterText, chapterTitle, nativeLang, model })
  )}`;

  const cached = await cacheGet<WarmupBrief>(env, cacheKey);
  if (cached) return { ...cached, chapterKey: params.chapterKey, cached: true };

  const fallback = fallbackWarmup(params);
  if (!apiKey(env)) return fallback;

  const langName = languageName(nativeLang);
  const content = await chat(env, {
    model,
    maxTokens: 750,
    temperature: 0.3,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          `Chapter title: "${chapterTitle || 'Untitled chapter'}"`,
          `Reader's native language: ${nativeLang} (${langName}).`,
          '',
          'Chapter text:',
          chapterText,
          '',
          'Return a JSON object with exactly these keys:',
          '{',
          '  "summaryBullets": ["3 concise bullets: what this chapter is about and why it matters"],',
          '  "keyTerms": [',
          '    { "term": "important domain term from the chapter", "meaning": "clear plain-English meaning in this chapter", "nativeGloss": "concise translation or empty string" }',
          '  ]',
          '}',
          '',
          'Rules: exactly 3 summaryBullets. 8-10 keyTerms, ordered by importance, each a real term or collocation that appears in the text.',
          nativeLang === 'none'
            ? 'nativeGloss must be "" for every key term.'
            : `nativeGloss must be a short ${langName} translation of the meaning.`,
        ].join('\n'),
      },
    ],
  });

  if (!content) return fallback;
  const parsed = extractJsonObject(content);
  if (!parsed) return fallback;

  const summaryRaw = field(parsed, 'summaryBullets', 'summary_bullets', 'summary');
  const termsRaw = field(parsed, 'keyTerms', 'key_terms');

  const summaryBullets = Array.isArray(summaryRaw)
    ? summaryRaw
        .map((item) => asString(item).trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];

  const keyTerms: WarmupTerm[] = Array.isArray(termsRaw)
    ? termsRaw
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const record = item as JsonObject;
          const term = stringField(record, 'term');
          const meaning = stringField(record, 'meaning', 'definition');
          if (!term || !meaning) return null;
          return {
            term,
            meaning,
            nativeGloss:
              nativeLang === 'none' ? '' : stringField(record, 'nativeGloss', 'native_gloss'),
          } satisfies WarmupTerm;
        })
        .filter((item): item is WarmupTerm => item !== null)
        .slice(0, 10)
    : [];

  const result: WarmupBrief = {
    chapterKey: params.chapterKey,
    summaryBullets: summaryBullets.length > 0 ? summaryBullets : fallback.summaryBullets,
    keyTerms: keyTerms.length > 0 ? keyTerms : fallback.keyTerms,
    cached: false,
  };

  const { cached: _omit, ...toCache } = result;
  await cachePut(env, cacheKey, toCache);
  return result;
}

export async function aiFreshContext(
  env: CloudflareEnv,
  params: FreshContextParams
): Promise<FreshContextResult> {
  const term = params.term.trim();
  const contextualDefinition = truncate((params.contextualDefinition ?? '').trim(), 400);
  const simpleEnglish = truncate((params.simpleEnglish ?? '').trim(), 300);
  const model = params.model?.trim() || env.OPENCODE_GO_MODEL || DEFAULT_MODEL;

  const cacheKey = `ai:fresh:${PROMPT_VERSION}:${await sha256Hex(
    JSON.stringify({ term, contextualDefinition, simpleEnglish, model })
  )}`;

  const cached = await cacheGet<FreshContextResult>(env, cacheKey);
  if (cached) return cached;

  const fallback = fallbackFreshContext(params);
  if (!apiKey(env)) return fallback;

  const content = await chat(env, {
    model,
    maxTokens: 160,
    temperature: 0.7,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          `Target term: "${term}"`,
          contextualDefinition ? `Its meaning in the reader's book: "${contextualDefinition}"` : '',
          simpleEnglish ? `Simple explanation: "${simpleEnglish}"` : '',
          '',
          'Write ONE brand-new, crisp, natural sentence in the style of a finance or non-fiction book that uses the term exactly once, in the same sense as above.',
          'Then return a JSON object with exactly these keys:',
          '{',
          '  "sentence": "the new sentence"',
          '}',
          'The sentence must be self-contained, 12-30 words, and never mention the reader or the study process.',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ],
  });

  if (!content) return fallback;
  const parsed = extractJsonObject(content);
  const sentence = parsed ? stringField(parsed, 'sentence').replace(/\s+/g, ' ').trim() : '';
  if (!sentence || !sentence.toLowerCase().includes(term.toLowerCase())) return fallback;

  const result: FreshContextResult = {
    sentence: truncate(sentence, 320),
    cloze: buildClozeSentence(sentence, term),
  };
  await cachePut(env, cacheKey, result);
  return result;
}
