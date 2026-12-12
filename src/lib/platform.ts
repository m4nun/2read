import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { QueueStrategy, TextToSpeech } from '@capacitor-community/text-to-speech';
import type { ReaderTheme } from '@shared/types';

/**
 * Platform detection, auth-token storage, native bridge wiring and speech.
 * Every export is a cheap no-op / web fallback off Android so callers never
 * need their own platform branches.
 */

const AUTH_TOKEN_KEY = 'cr_auth_token';

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

let cachedIsIPad: boolean | null = null;

export function isIPad(): boolean {
  if (cachedIsIPad !== null) return cachedIsIPad;
  let result = false;
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent ?? '';
    // iPadOS 13+ reports a desktop Mac UA; multi-touch is the tell.
    result =
      /iPad/i.test(ua) ||
      (ua.includes('Macintosh') && navigator.maxTouchPoints > 1) ||
      (Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === 'ios' &&
        /iPad/i.test(ua));
  }
  cachedIsIPad = result;
  return result;
}

export function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
  return raw.replace(/\/+$/, '');
}

export function getStoredAuthToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(AUTH_TOKEN_KEY, token);
    else window.localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Storage unavailable (private mode / opaque origin): stay silent.
  }
}

/**
 * Wires native-only events. Returns a cleanup function that removes every
 * listener registered. On web/iPad this is a no-op (the Google OAuth flow
 * returns via a normal page redirect instead of a deep link).
 *
 * `onBackButton` should return true when it consumed the press (e.g. it
 * closed a drawer/popover); returning false lets the app exit, matching the
 * Android default.
 */
export function initPlatform(
  onAuthToken: (token: string) => void,
  onBackButton?: () => boolean,
): () => void {
  if (!isNativeAndroid()) return () => undefined;

  let cancelled = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];

  const track = (pending: Promise<{ remove: () => Promise<void> }>): void => {
    void pending.then(
      (handle) => {
        if (cancelled) void handle.remove().catch(() => undefined);
        else handles.push(handle);
      },
      () => undefined,
    );
  };

  track(
    App.addListener('appUrlOpen', (event) => {
      const token = extractAuthToken(event.url);
      if (!token) return;
      void Browser.close().catch(() => undefined);
      setStoredAuthToken(token);
      onAuthToken(token);
    }),
  );

  track(
    App.addListener('backButton', () => {
      const handled = onBackButton?.() ?? false;
      if (!handled) void App.exitApp().catch(() => undefined);
    }),
  );

  return () => {
    cancelled = true;
    for (const handle of handles) void handle.remove().catch(() => undefined);
    handles.length = 0;
  };
}

function extractAuthToken(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const isCallback =
      url.startsWith('contextread://auth/callback') ||
      (parsed.hostname === 'auth' && parsed.pathname === '/callback');
    if (!isCallback) return null;
    return parsed.searchParams.get('token');
  } catch {
    const match = /[?&]token=([^&]+)/.exec(url);
    return match ? decodeURIComponent(match[1]) : null;
  }
}

export async function startGoogleLogin(): Promise<void> {
  const base = getApiBaseUrl();
  if (isNativeAndroid()) {
    await Browser.open({ url: `${base}/api/auth/google?platform=android` });
    return;
  }
  window.location.href = `${base}/api/auth/google`;
}

const THEME_BAR_COLORS: Record<ReaderTheme, string> = {
  paper: '#faf8f5',
  sepia: '#f3ead8',
  dark: '#141413',
};

export async function syncStatusBarTheme(theme: ReaderTheme): Promise<void> {
  const color = THEME_BAR_COLORS[theme];
  if (isNativeAndroid()) {
    // Style.Dark = light icons/text (for dark backgrounds).
    await Promise.allSettled([
      StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light }),
      StatusBar.setBackgroundColor({ color }),
    ]);
    return;
  }
  if (typeof document === 'undefined') return;
  const meta =
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])') ??
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.content = color;
  } else {
    const created = document.createElement('meta');
    created.name = 'theme-color';
    created.content = color;
    document.head.appendChild(created);
  }
}

export function tapHaptic(): void {
  if (!isNativeAndroid()) return;
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Speech                                                              */
/* ------------------------------------------------------------------ */

let cachedVoice: SpeechSynthesisVoice | null = null;
let voicesListenerBound = false;

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  if (cachedVoice) return cachedVoice;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;

  const english = voices.filter((v) => /^en(-|_)/i.test(v.lang) || v.lang.toLowerCase() === 'en');
  const pool = english.length > 0 ? english : voices;
  const score = (v: SpeechSynthesisVoice): number => {
    const lang = v.lang.toLowerCase();
    const name = v.name.toLowerCase();
    let s = 0;
    if (lang.startsWith('en-us')) s += 40;
    else if (lang.startsWith('en-gb')) s += 30;
    else if (lang.startsWith('en')) s += 20;
    if (v.localService) s += 10;
    if (/natural|premium|enhanced|neural/.test(name)) s += 25;
    if (name.includes('google us english')) s += 20;
    if (name.includes('google uk english')) s += 12;
    if (v.default) s += 5;
    return s;
  };
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const voice of pool) {
    const s = score(voice);
    if (s > bestScore) {
      bestScore = s;
      best = voice;
    }
  }
  cachedVoice = best;
  return best;
}

function bindVoicesChanged(): void {
  if (voicesListenerBound || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  voicesListenerBound = true;
  const invalidate = (): void => {
    cachedVoice = null;
    pickEnglishVoice();
  };
  window.speechSynthesis.addEventListener?.('voiceschanged', invalidate);
}

function speakOnWeb(text: string, rate: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    bindVoicesChanged();
    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    const voice = pickEnglishVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.rate = Math.min(2, Math.max(0.5, rate));
    utterance.pitch = 1;

    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    utterance.onend = settle;
    // 'canceled' / 'interrupted' / 'synthesis-failed' all end this utterance
    // from the caller's point of view; resolve (never reject) so sequencing
    // loops can simply check their generation token and bail out.
    utterance.onerror = settle;
    synth.speak(utterance);
  });
}

export async function stopSpeaking(): Promise<void> {
  if (isNativeAndroid()) {
    await TextToSpeech.stop().catch(() => undefined);
    return;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

/** Speaks `text`, resolving when the utterance finishes (or is cancelled). */
export async function speakText(text: string, rate = 1): Promise<void> {
  const clean = text.trim();
  if (!clean) return;
  if (isNativeAndroid()) {
    await TextToSpeech.stop().catch(() => undefined);
    await TextToSpeech.speak({
      text: clean,
      lang: 'en-US',
      rate: Math.min(2, Math.max(0.5, rate)),
      pitch: 1,
      queueStrategy: QueueStrategy.Flush,
    }).catch(() => undefined);
    return;
  }
  await speakOnWeb(clean, rate);
}

export async function pronounceWord(text: string, rate = 1): Promise<void> {
  await speakText(text, rate);
}
