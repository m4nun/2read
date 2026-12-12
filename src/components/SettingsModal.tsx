import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  HardDrive,
  Languages,
  LoaderCircle,
  LogOut,
  Sparkles,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import { getCacheStats, clearBookCache } from '../lib/offlineCache';
import { SUPPORTED_LANGUAGES } from '@shared/types';
import type { FontFamily, ReaderTheme, User, UserSettings } from '@shared/types';

interface SettingsModalProps {
  user: User;
  settings: UserSettings;
  onChange: (patch: Partial<UserSettings>) => void;
  onClose: () => void;
  onLogout: () => void;
}

interface CacheStats {
  count: number;
  totalBytes: number;
}

const AI_MODELS = [
  { value: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', note: 'Balanced · default' },
  { value: 'deepseek-v4.1-flash-fast', label: 'DeepSeek V4.1 Flash Fast', note: 'Lowest latency' },
  { value: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', note: 'Richest definitions' },
  { value: 'muse-ember-1.1-free', label: 'Muse Ember 1.1 Free', note: 'Free tier' },
] as const;

const THEMES: Array<{ value: ReaderTheme; label: string }> = [
  { value: 'paper', label: 'Paper' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'dark', label: 'Dark' },
];

const FONTS: Array<{ value: FontFamily; label: string; stack: string }> = [
  {
    value: 'serif',
    label: 'Serif',
    stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
  },
  {
    value: 'sans',
    label: 'Sans',
    stack: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif',
  },
  { value: 'mono', label: 'Mono', stack: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

const REVIEW_CAPS = [10, 12, 15, 20] as const;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function initialsFor(user: User): string {
  const source = (user.name || user.email || '?').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function Field({
  label,
  hint,
  stacked = false,
  children,
}: {
  label: string;
  hint?: string;
  stacked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`cr-set-field ${stacked ? 'is-stacked' : ''}`}>
      <div className="cr-set-field-copy">
        <span className="cr-set-label">{label}</span>
        {hint && <span className="cr-set-hint">{hint}</span>}
      </div>
      <div className="cr-set-control">{children}</div>
    </div>
  );
}

export function SettingsModal({
  user,
  settings,
  onChange,
  onClose,
  onLogout,
}: SettingsModalProps) {
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [cacheLoading, setCacheLoading] = useState(true);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const loadCache = useCallback(async () => {
    setCacheLoading(true);
    setCacheError(null);
    try {
      const stats = await getCacheStats();
      setCache(stats);
    } catch {
      setCacheError('Offline cache stats are unavailable right now.');
    } finally {
      setCacheLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCache();
  }, [loadCache]);

  const handleClearCache = useCallback(async () => {
    if (clearing) return;
    if (!clearConfirm) {
      setClearConfirm(true);
      setCacheNotice(null);
      return;
    }
    setClearing(true);
    setCacheError(null);
    setCacheNotice(null);
    try {
      await clearBookCache();
      setClearConfirm(false);
      setCacheNotice('Offline cache cleared.');
      await loadCache();
    } catch {
      setCacheError('Could not clear the offline cache. Please try again.');
    } finally {
      setClearing(false);
    }
  }, [clearConfirm, clearing, loadCache]);

  const models = AI_MODELS.some((model) => model.value === settings.aiModel)
    ? AI_MODELS
    : [{ value: settings.aiModel, label: settings.aiModel, note: 'Current model' }, ...AI_MODELS];

  return (
    <div
      className="cr-set-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <style>{SETTINGS_STYLES}</style>

      <div
        className="cr-set-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cr-set-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="cr-set-head">
          <div>
            <p className="cr-set-eyebrow">Preferences</p>
            <h2 className="cr-set-title" id="cr-set-title">
              Settings
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="cr-set-close"
            onClick={onClose}
            aria-label="Close settings"
            title="Close settings"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <div className="cr-set-scroll">
          <section className="cr-set-section" aria-labelledby="cr-set-lang-title">
            <div className="cr-set-section-head">
              <span className="cr-set-section-icon">
                <Languages size={15} aria-hidden="true" />
              </span>
              <div>
                <h3 id="cr-set-lang-title">Language & intelligence</h3>
                <p>How meanings are translated and which model writes them.</p>
              </div>
            </div>

            <Field label="Native translation" hint="Glosses appear in this language.">
              <select
                className="cr-set-select"
                value={settings.nativeLang}
                onChange={(event) => onChange({ nativeLang: event.target.value })}
                aria-label="Native translation language"
              >
                {SUPPORTED_LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="OpenCode-Go AI model" hint="Used for lookups, warm-ups, and fresh context.">
              <select
                className="cr-set-select"
                value={settings.aiModel}
                onChange={(event) => onChange({ aiModel: event.target.value })}
                aria-label="AI model"
              >
                {models.map((model) => (
                  <option key={model.value} value={model.value}>
                    {model.label} — {model.note}
                  </option>
                ))}
              </select>
            </Field>
          </section>

          <section className="cr-set-section" aria-labelledby="cr-set-reader-title">
            <div className="cr-set-section-head">
              <span className="cr-set-section-icon">
                <Type size={15} aria-hidden="true" />
              </span>
              <div>
                <h3 id="cr-set-reader-title">Reader</h3>
                <p>Typography that follows you across every book.</p>
              </div>
            </div>

            <Field label="Theme" stacked>
              <div className="cr-set-seg" role="group" aria-label="Reader theme">
                {THEMES.map((theme) => (
                  <button
                    key={theme.value}
                    type="button"
                    className={`cr-set-seg-btn ${settings.theme === theme.value ? 'is-active' : ''}`}
                    aria-pressed={settings.theme === theme.value}
                    onClick={() => onChange({ theme: theme.value })}
                  >
                    <span className={`cr-set-swatch is-${theme.value}`} aria-hidden="true" />
                    {theme.label}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Font family" stacked>
              <div className="cr-set-seg" role="group" aria-label="Reader font family">
                {FONTS.map((font) => (
                  <button
                    key={font.value}
                    type="button"
                    className={`cr-set-seg-btn is-font ${
                      settings.fontFamily === font.value ? 'is-active' : ''
                    }`}
                    style={{ fontFamily: font.stack }}
                    aria-pressed={settings.fontFamily === font.value}
                    onClick={() => onChange({ fontFamily: font.value })}
                  >
                    Aa <span>{font.label}</span>
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Font size" hint="Reading text size." stacked>
              <div className="cr-set-range-row">
                <input
                  type="range"
                  min={14}
                  max={28}
                  step={1}
                  value={settings.fontSize}
                  onChange={(event) => onChange({ fontSize: Number(event.target.value) })}
                  aria-label="Reader font size in pixels"
                />
                <output className="cr-set-value">{settings.fontSize}px</output>
              </div>
            </Field>

            <Field label="Line height" hint="Space between lines." stacked>
              <div className="cr-set-range-row">
                <input
                  type="range"
                  min={1.4}
                  max={2}
                  step={0.05}
                  value={settings.lineHeight}
                  onChange={(event) => onChange({ lineHeight: Number(event.target.value) })}
                  aria-label="Reader line height"
                />
                <output className="cr-set-value">{settings.lineHeight.toFixed(2)}</output>
              </div>
            </Field>

            <Field label="Two-page spread" hint="A spread layout for monitors and iPad landscape.">
              <button
                type="button"
                role="switch"
                aria-checked={settings.twoPageSpread}
                aria-label="Two-page spread"
                className={`cr-set-switch ${settings.twoPageSpread ? 'is-on' : ''}`}
                onClick={() => onChange({ twoPageSpread: !settings.twoPageSpread })}
              >
                <span className="cr-set-switch-thumb" />
              </button>
            </Field>
          </section>

          <section className="cr-set-section" aria-labelledby="cr-set-review-title">
            <div className="cr-set-section-head">
              <span className="cr-set-section-icon">
                <Volume2 size={15} aria-hidden="true" />
              </span>
              <div>
                <h3 id="cr-set-review-title">Audio & review</h3>
                <p>Small pacing choices for pronunciation and daily practice.</p>
              </div>
            </div>

            <Field label="Text-to-speech speed" hint="Playback rate for pronunciation and read-aloud." stacked>
              <div className="cr-set-range-row">
                <input
                  type="range"
                  min={1}
                  max={1.4}
                  step={0.05}
                  value={settings.ttsRate}
                  onChange={(event) => onChange({ ttsRate: Number(event.target.value) })}
                  aria-label="Text-to-speech speed"
                />
                <output className="cr-set-value">{settings.ttsRate.toFixed(2)}×</output>
              </div>
            </Field>

            <Field label="Daily FSRS review cap" hint="Maximum cards in a single daily queue." stacked>
              <div className="cr-set-cap" role="group" aria-label="Daily review cap">
                {REVIEW_CAPS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    className={`cr-set-cap-btn ${settings.dailyReviewCap === cap ? 'is-active' : ''}`}
                    aria-pressed={settings.dailyReviewCap === cap}
                    onClick={() => onChange({ dailyReviewCap: cap })}
                  >
                    {cap}
                  </button>
                ))}
              </div>
            </Field>
          </section>

          <section className="cr-set-section" aria-labelledby="cr-set-offline-title">
            <div className="cr-set-section-head">
              <span className="cr-set-section-icon">
                <HardDrive size={15} aria-hidden="true" />
              </span>
              <div>
                <h3 id="cr-set-offline-title">Offline</h3>
                <p>Books downloaded to this device for reading without a connection.</p>
              </div>
            </div>

            <div className="cr-set-cache">
              <div className="cr-set-cache-copy">
                <span className="cr-set-cache-value">
                  {cacheLoading ? (
                    <span className="cr-set-loading">
                      <LoaderCircle size={14} className="cr-set-spin" aria-hidden="true" />
                      Checking…
                    </span>
                  ) : cacheError ? (
                    <span className="cr-set-error">{cacheError}</span>
                  ) : (
                    <>
                      {cache?.count ?? 0} {cache?.count === 1 ? 'book' : 'books'} cached
                      <span className="cr-set-cache-size">
                        {formatBytes(cache?.totalBytes ?? 0)}
                      </span>
                    </>
                  )}
                </span>
                <span className="cr-set-hint">
                  {cacheNotice ?? 'Clearing removes downloaded books; your progress stays safe.'}
                </span>
              </div>

              <button
                type="button"
                className={`cr-set-btn ${clearConfirm ? 'is-danger' : ''}`}
                onClick={() => void handleClearCache()}
                disabled={clearing || cacheLoading}
              >
                {clearing ? (
                  <LoaderCircle size={14} className="cr-set-spin" aria-hidden="true" />
                ) : (
                  <HardDrive size={14} aria-hidden="true" />
                )}
                {clearConfirm ? 'Confirm clear' : 'Clear Offline Cache'}
              </button>
              {clearConfirm && (
                <button
                  type="button"
                  className="cr-set-link"
                  onClick={() => setClearConfirm(false)}
                  disabled={clearing}
                >
                  Cancel
                </button>
              )}
            </div>
          </section>

          <section className="cr-set-section" aria-labelledby="cr-set-account-title">
            <div className="cr-set-section-head">
              <span className="cr-set-section-icon">
                <BookOpen size={15} aria-hidden="true" />
              </span>
              <div>
                <h3 id="cr-set-account-title">Account</h3>
                <p>Signed in to keep your vocabulary in sync.</p>
              </div>
            </div>

            <div className="cr-set-account">
              <span className="cr-set-avatar" aria-hidden="true">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />
                ) : (
                  initialsFor(user)
                )}
              </span>
              <div className="cr-set-account-copy">
                <span className="cr-set-account-name">{user.name || 'Reader'}</span>
                <span className="cr-set-account-email">{user.email}</span>
              </div>
              <button type="button" className="cr-set-btn is-signout" onClick={onLogout}>
                <LogOut size={14} aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </section>
        </div>

        <footer className="cr-set-foot">
          <span className="cr-set-foot-note">
            <Sparkles size={13} aria-hidden="true" />
            Changes save automatically
          </span>
          <button type="button" className="cr-set-primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

const SETTINGS_STYLES = `
.cr-set-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(12px, 3vw, 32px);
  background: rgba(28, 25, 21, 0.46);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  animation: cr-set-fade 160ms ease;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  -webkit-font-smoothing: antialiased;
  color: #211f1b;
}
.cr-set-backdrop *, .cr-set-backdrop *::before, .cr-set-backdrop *::after { box-sizing: border-box; }
.cr-set-backdrop button, .cr-set-backdrop select, .cr-set-backdrop input { font: inherit; }
.cr-set-panel {
  --ink: #211f1b;
  --ink-soft: #5c554b;
  --muted: #8b8377;
  --card: #fffdf9;
  --line: #e6ddcf;
  --line-strong: #d8ccb9;
  --accent: #9c4a2f;
  --accent-strong: #823a23;
  --accent-soft: #f6e7dc;
  --success: #2f6f52;
  --success-soft: #e4efe8;
  --danger: #a33a2b;
  width: 100%;
  max-width: 660px;
  max-height: min(88vh, 860px);
  display: flex;
  flex-direction: column;
  background: var(--card);
  border: 1px solid #ddd2c1;
  border-radius: 18px;
  box-shadow: 0 40px 90px -34px rgba(24, 21, 18, 0.68);
  overflow: hidden;
  animation: cr-set-pop 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cr-set-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 20px 22px 15px;
  border-bottom: 1px solid #efe7da;
}
.cr-set-eyebrow {
  margin: 0;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--accent);
}
.cr-set-title {
  margin: 5px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 25px;
  line-height: 1.1;
  letter-spacing: -0.022em;
  font-weight: 600;
}
.cr-set-close {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: #faf6ee;
  color: var(--ink-soft);
  cursor: pointer;
  flex: none;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-set-close:hover { background: #f2ebde; border-color: var(--line-strong); }
.cr-set-scroll {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-bottom: 2px;
}
.cr-set-section { padding: 17px 22px 19px; border-top: 1px solid #f0e9dd; }
.cr-set-section:first-child { border-top: 0; padding-top: 18px; }
.cr-set-section-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 13px;
}
.cr-set-section-icon {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: #f3ecdf;
  color: var(--accent);
  flex: none;
  margin-top: 1px;
}
.cr-set-section-head h3 { margin: 0; font-size: 13px; font-weight: 680; letter-spacing: -0.005em; }
.cr-set-section-head p { margin: 2px 0 0; font-size: 11px; line-height: 1.45; color: var(--muted); }
.cr-set-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 14px;
  align-items: center;
  padding: 9px 0;
}
.cr-set-field + .cr-set-field { border-top: 1px dashed #eee6d9; }
.cr-set-field.is-stacked { grid-template-columns: minmax(0, 1fr); gap: 8px; align-items: stretch; }
.cr-set-field-copy { min-width: 0; }
.cr-set-label { display: block; font-size: 12.5px; font-weight: 620; letter-spacing: -0.005em; }
.cr-set-hint { display: block; margin-top: 2px; font-size: 10.5px; line-height: 1.4; color: var(--muted); }
.cr-set-control { min-width: 0; }
.cr-set-select {
  width: min(280px, 52vw);
  height: 36px;
  padding: 0 30px 0 11px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background-color: #fbf7ef;
  color: var(--ink);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, #8b8377 50%),
    linear-gradient(135deg, #8b8377 50%, transparent 50%);
  background-position: calc(100% - 15px) 15px, calc(100% - 10px) 15px;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  outline: none;
}
.cr-set-select:focus { border-color: #c9b49a; box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.16); }
.cr-set-seg {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 3px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: #f7f1e7;
}
.cr-set-seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 31px;
  padding: 0 12px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-soft);
  font-size: 11.5px;
  font-weight: 610;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}
.cr-set-seg-btn:hover { background: rgba(255, 253, 249, 0.7); }
.cr-set-seg-btn.is-active {
  background: var(--card);
  border-color: #ded2bf;
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(33, 31, 27, 0.08);
}
.cr-set-swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(33, 31, 27, 0.18);
  display: inline-block;
}
.cr-set-swatch.is-paper { background: #fffdf9; }
.cr-set-swatch.is-sepia { background: #efe2c9; }
.cr-set-swatch.is-dark { background: #232220; }
.cr-set-seg-btn.is-font { font-size: 15px; min-width: 74px; justify-content: center; }
.cr-set-seg-btn.is-font span {
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 10px;
  font-weight: 600;
  color: var(--muted);
}
.cr-set-seg-btn.is-font.is-active span { color: var(--ink-soft); }
.cr-set-range-row { display: flex; align-items: center; gap: 12px; }
.cr-set-range-row input[type="range"] {
  flex: 1;
  min-width: 0;
  height: 22px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.cr-set-value {
  flex: none;
  min-width: 56px;
  text-align: center;
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: #faf6ee;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}
.cr-set-switch {
  position: relative;
  width: 44px;
  height: 25px;
  border-radius: 999px;
  border: 1px solid #d6c8b5;
  background: #eae2d4;
  cursor: pointer;
  padding: 0;
  transition: background-color 160ms ease, border-color 160ms ease;
}
.cr-set-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: #fffdf9;
  box-shadow: 0 1px 3px rgba(33, 31, 27, 0.22);
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cr-set-switch.is-on { background: var(--accent); border-color: var(--accent); }
.cr-set-switch.is-on .cr-set-switch-thumb { transform: translateX(19px); }
.cr-set-cap { display: flex; gap: 6px; flex-wrap: wrap; }
.cr-set-cap-btn {
  min-width: 54px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background: #faf6ee;
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 620;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.cr-set-cap-btn:hover { background: #f2ebde; border-color: #cdbda6; }
.cr-set-cap-btn.is-active {
  background: var(--ink);
  border-color: var(--ink);
  color: #f8f4eb;
}
.cr-set-cache {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 13px;
  border-radius: 11px;
  border: 1px solid var(--line);
  background: #fbf7ef;
}
.cr-set-cache-copy { min-width: 0; flex: 1 1 240px; }
.cr-set-cache-value {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12.5px;
  font-weight: 630;
}
.cr-set-cache-size { font-size: 10.5px; font-weight: 500; color: var(--muted); }
.cr-set-loading { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-soft); }
.cr-set-error { color: var(--danger); font-size: 11.5px; }
.cr-set-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background: var(--card);
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 620;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-set-btn:hover:not(:disabled) { background: #f2ebde; border-color: #cdbda6; }
.cr-set-btn:disabled { opacity: 0.6; cursor: progress; }
.cr-set-btn.is-danger { background: var(--danger); border-color: var(--danger); color: #fff8f6; }
.cr-set-btn.is-danger:hover:not(:disabled) { background: #8f3024; border-color: #8f3024; }
.cr-set-btn.is-signout { color: var(--danger); border-color: #e6c4ba; background: #fdf3f0; }
.cr-set-btn.is-signout:hover { background: #fbe7e1; border-color: #dcb1a5; }
.cr-set-link {
  border: 0;
  background: none;
  padding: 4px 2px;
  color: var(--muted);
  font-size: 11px;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.cr-set-link:hover { color: var(--ink-soft); }
.cr-set-account {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 13px;
  border-radius: 11px;
  border: 1px solid var(--line);
  background: #fbf7ef;
}
.cr-set-avatar {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  overflow: hidden;
}
.cr-set-avatar img { width: 100%; height: 100%; object-fit: cover; }
.cr-set-account-copy { min-width: 0; flex: 1 1 180px; display: flex; flex-direction: column; gap: 1px; }
.cr-set-account-name { font-size: 12.5px; font-weight: 640; overflow-wrap: anywhere; }
.cr-set-account-email { font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
.cr-set-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 22px;
  border-top: 1px solid #efe7da;
  background: #fdfaf4;
}
.cr-set-foot-note {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--muted);
}
.cr-set-foot-note svg { color: var(--accent); }
.cr-set-primary {
  min-height: 36px;
  padding: 0 18px;
  border-radius: 8px;
  border: 1px solid var(--accent);
  background: var(--accent);
  color: #fff9f3;
  font-size: 12px;
  font-weight: 640;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-set-primary:hover { background: var(--accent-strong); border-color: var(--accent-strong); }
.cr-set-spin { animation: cr-set-spin 850ms linear infinite; }
.cr-set-backdrop button:focus-visible,
.cr-set-backdrop select:focus-visible,
.cr-set-backdrop input:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.24);
}
@keyframes cr-set-spin { to { transform: rotate(360deg); } }
@keyframes cr-set-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cr-set-pop {
  from { opacity: 0; transform: translateY(10px) scale(0.985); }
  to { opacity: 1; transform: none; }
}
@media (max-width: 560px) {
  .cr-set-backdrop { padding: 0; align-items: flex-end; }
  .cr-set-panel { max-height: 92dvh; border-radius: 18px 18px 0 0; border-bottom: 0; }
  .cr-set-field { grid-template-columns: minmax(0, 1fr); gap: 7px; align-items: stretch; }
  .cr-set-select { width: 100%; }
  .cr-set-control { width: 100%; }
  .cr-set-seg { width: 100%; }
  .cr-set-seg-btn { flex: 1; justify-content: center; }
  .cr-set-head { padding: 17px 18px 13px; }
  .cr-set-section { padding: 16px 18px 17px; }
  .cr-set-foot { padding: 12px 18px; }
}
@media (prefers-reduced-motion: reduce) {
  .cr-set-backdrop *, .cr-set-backdrop *::before, .cr-set-backdrop *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
