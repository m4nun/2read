import { strToU8, zipSync } from 'fflate';
import type { Zippable } from 'fflate';

import {
  countWords,
  decodeHtmlEntities,
  escapeXml,
  htmlToPlainText,
  stripTags,
  truncate,
} from '../lib/util';

export interface EpubInput {
  title: string;
  author?: string;
  paragraphs: string[];
  language?: string;
}

export interface CleanedArticle {
  title: string;
  author: string;
  paragraphs: string[];
  wordCount: number;
}

const USER_AGENT =
  'Mozilla/5.0 (compatible; ContextRead/1.0; +https://contextread.app) article reader';

/* ------------------------------------------------------------------ */
/* EPUB 3 packaging                                                    */
/* ------------------------------------------------------------------ */

function sanitizeParagraphs(paragraphs: string[]): string[] {
  return paragraphs
    .map((paragraph) => htmlToPlainText(paragraph))
    .filter((paragraph) => paragraph.length > 0);
}

/** Splits pasted plain text into readable paragraphs. */
export function paragraphsFromText(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n\s*\n+/)
    .map((block) => block.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  if (blocks.length >= 2) return blocks;

  // A single dense block: regroup sentences into comfortable paragraphs.
  const compact = normalized.replace(/\s+/g, ' ').trim();
  const sentences = compact.match(/[^.!?\u2026]+[.!?\u2026]+(?:["'\u201d\u2019)]*)|[^.!?\u2026]+$/g);
  if (!sentences || sentences.length <= 1) return compact ? [compact] : [];

  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    const next = current ? `${current} ${piece}` : piece;
    if (next.length > 700 && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function buildChapterXhtml(title: string, paragraphs: string[]): string {
  const body = paragraphs
    .map((paragraph) => `    <p>${escapeXml(paragraph)}</p>`)
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(title)}</title>
    <style>
      body { font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.65; margin: 0 1.2em; }
      h1 { font-size: 1.5em; line-height: 1.25; margin: 1.2em 0 1em; }
      p { margin: 0 0 0.9em; text-align: justify; }
    </style>
  </head>
  <body>
    <h1>${escapeXml(title)}</h1>
${body}
  </body>
</html>
`;
}

function buildNavXhtml(title: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>Contents</title>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        <li><a href="chapter1.xhtml">${escapeXml(title)}</a></li>
      </ol>
    </nav>
  </body>
</html>
`;
}

function buildContentOpf(title: string, author: string, language: string): string {
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const identifier = `urn:uuid:${crypto.randomUUID()}`;
  const creator = author.trim()
    ? `    <dc:creator>${escapeXml(author.trim())}</dc:creator>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${escapeXml(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${identifier}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(language)}</dc:language>
${creator}    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="chapter1"/>
  </spine>
</package>
`;
}

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

/** Builds a valid, minimal EPUB 3 archive as an uncompressed-mimetype Uint8Array. */
export function buildEpub(input: EpubInput): Uint8Array {
  const title = (input.title || 'Untitled').trim() || 'Untitled';
  const author = (input.author ?? '').trim();
  const language = (input.language ?? 'en').trim() || 'en';
  const paragraphs = sanitizeParagraphs(input.paragraphs);

  const files: Zippable = {
    // The mimetype entry must be first and stored (level 0) per the EPUB spec.
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(CONTAINER_XML),
    'OEBPS/content.opf': strToU8(buildContentOpf(title, author, language)),
    'OEBPS/nav.xhtml': strToU8(buildNavXhtml(title)),
    'OEBPS/chapter1.xhtml': strToU8(buildChapterXhtml(title, paragraphs)),
  };

  return zipSync(files, { level: 6 });
}

/** Convenience wrapper: builds an EPUB directly from pasted plain text. */
export function buildEpubFromText(title: string, author: string, text: string): Uint8Array {
  return buildEpub({
    title,
    author,
    paragraphs: paragraphsFromText(text),
  });
}

/* ------------------------------------------------------------------ */
/* Web article fetching + readability cleaning                         */
/* ------------------------------------------------------------------ */

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  if (host === '::1' || host === '0:0:0:0:0:0:0:1' || host === '::' || host === '0.0.0.0') {
    return true;
  }
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a >= 224) return true; // multicast / reserved
  }

  return false;
}

/** Parses a user-supplied URL and rejects non-http(s) and private targets (SSRF). */
export function assertPublicHttpUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('Invalid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https URLs are supported.');
  }
  if (isPrivateHostname(url.hostname)) {
    throw new Error('Refusing to fetch private or local network URLs.');
  }
  return url;
}

function firstMetaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const propertyFirst = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`,
      'i'
    ).exec(html);
    if (propertyFirst?.[1]) return htmlToPlainText(propertyFirst[1]);
    const contentFirst = new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`,
      'i'
    ).exec(html);
    if (contentFirst?.[1]) return htmlToPlainText(contentFirst[1]);
  }
  return '';
}

function extractParagraphs(scopedHtml: string): string[] {
  const paragraphs: string[] = [];
  const seen = new Set<string>();
  const pattern = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(scopedHtml)) !== null) {
    const text = htmlToPlainText(match[1]);
    if (text.length < 40) continue;
    const key = text.slice(0, 100).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(text);
    if (paragraphs.length >= 600) break;
  }

  return paragraphs;
}

function fallbackParagraphs(scopedHtml: string): string[] {
  const text = decodeHtmlEntities(
    stripTags(
      scopedHtml
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|section|article|h[1-6]|li|blockquote)>/gi, '\n\n')
    )
  );
  return paragraphsFromText(text);
}

export async function fetchAndCleanArticle(url: string): Promise<CleanedArticle> {
  const target = assertPublicHttpUrl(url);

  let response: Response;
  try {
    response = await fetch(target.toString(), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
    });
  } catch {
    throw new Error('Could not reach that URL.');
  }

  if (!response.ok) {
    throw new Error(`The article could not be fetched (HTTP ${response.status}).`);
  }

  if (response.url) {
    const finalUrl = new URL(response.url);
    if (isPrivateHostname(finalUrl.hostname)) {
      throw new Error('Refusing to fetch private or local network URLs.');
    }
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) {
    throw new Error('That URL does not point to a readable HTML page.');
  }

  const raw = (await response.text()).slice(0, 2_000_000);

  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] ?? '';
  const h1Tag = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(raw)?.[1] ?? '';
  const title = truncate(
    firstMetaContent(raw, ['og:title', 'twitter:title']) ||
      htmlToPlainText(titleTag) ||
      htmlToPlainText(h1Tag) ||
      'Untitled article',
    300
  );

  const author = truncate(
    firstMetaContent(raw, ['author', 'article:author', 'twitter:creator']) ||
      htmlToPlainText(/<a[^>]+rel=["']author["'][^>]*>([\s\S]*?)<\/a>/i.exec(raw)?.[1] ?? '') ||
      'Unknown',
    200
  );

  const stripped = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<canvas[\s\S]*?<\/canvas>/gi, ' ')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const mainMatch =
    /<article\b[^>]*>[\s\S]*?<\/article>/i.exec(stripped)?.[0] ??
    /<main\b[^>]*>[\s\S]*?<\/main>/i.exec(stripped)?.[0] ??
    null;

  const scoped = mainMatch ?? stripped;
  let paragraphs = extractParagraphs(scoped);
  if (paragraphs.length < 2) {
    const fallback = fallbackParagraphs(scoped);
    paragraphs = fallback.length >= paragraphs.length ? fallback : paragraphs;
  }

  paragraphs = paragraphs
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter((paragraph) => paragraph.length > 0);

  if (paragraphs.length === 0) {
    throw new Error('No readable article text was found at that URL.');
  }

  return {
    title,
    author: author || 'Unknown',
    paragraphs,
    wordCount: countWords(paragraphs.join(' ')),
  };
}
