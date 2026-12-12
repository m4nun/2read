import { useState } from 'react';
import { ArrowRight, BookOpen, LoaderCircle, Sparkles, Timer } from 'lucide-react';
import { api } from '../lib/api';
import { startGoogleLogin } from '../lib/platform';
import type { User } from '@shared/types';

interface AuthGateProps {
  devAuthBypass: boolean;
  onAuthenticated: (user: User, token?: string) => void;
}

type PendingAction = 'google' | 'dev' | null;

function GoogleMark() {
  return (
    <svg className="cr-auth-google-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

const LOOP_STEPS = [
  {
    icon: Timer,
    step: '01',
    title: 'Warm Up',
    meta: '30 seconds',
    copy: 'A short chapter brief and a handful of key terms before you turn the page.',
  },
  {
    icon: BookOpen,
    step: '02',
    title: 'Read in Flow',
    meta: 'No tab-switching',
    copy: 'Tap any word for a gloss in context. Your place, your pace, your page.',
  },
  {
    icon: Sparkles,
    step: '03',
    title: '5-Minute Review',
    meta: '10–15 cards',
    copy: 'FSRS cloze cards made from the exact sentences you just read.',
  },
] as const;

export function AuthGate({ devAuthBypass, onAuthenticated }: AuthGateProps) {
  const [pending, setPending] = useState<PendingAction>(null);
  const [error, setError] = useState<string | null>(null);

  const busy = pending !== null;

  async function handleGoogle() {
    if (busy) return;
    setError(null);
    setPending('google');
    try {
      await startGoogleLogin();
    } catch {
      setError('Could not open Google sign-in. Please try again.');
      setPending(null);
    }
  }

  async function handleDevLogin() {
    if (busy) return;
    setError(null);
    setPending('dev');
    try {
      const { user, token } = await api.devLogin();
      onAuthenticated(user, token);
    } catch {
      setError('Local dev sign-in failed. Is the API worker running?');
      setPending(null);
    }
  }

  return (
    <div className="cr-auth">
      <style>{AUTH_STYLES}</style>

      <main className="cr-auth-card">
        <section className="cr-auth-copy" aria-labelledby="cr-auth-title">
          <a className="cr-auth-brand" href="#main" aria-label="ContextRead home">
            <span className="cr-auth-brand-mark">
              <BookOpen size={16} strokeWidth={2.2} aria-hidden="true" />
            </span>
            <span>ContextRead</span>
          </a>

          <p className="cr-auth-eyebrow">A quieter way to build a reading life</p>

          <h1 id="cr-auth-title" className="cr-auth-title">
            Read in flow.
            <br />
            Remember for good.
          </h1>

          <p className="cr-auth-lede">
            Look up a word without leaving the page. ContextRead turns the words you meet into a
            five-minute daily review — so they stay with you long after the chapter ends.
          </p>

          <ol className="cr-auth-steps" aria-label="How ContextRead works">
            {LOOP_STEPS.map(({ icon: Icon, step, title, meta, copy }) => (
              <li className="cr-auth-step" key={step}>
                <span className="cr-auth-step-icon" aria-hidden="true">
                  <Icon size={17} strokeWidth={1.9} />
                </span>
                <span className="cr-auth-step-body">
                  <span className="cr-auth-step-heading">
                    <span className="cr-auth-step-title">{title}</span>
                    <span className="cr-auth-step-meta">{meta}</span>
                  </span>
                  <span className="cr-auth-step-copy">{copy}</span>
                </span>
                <span className="cr-auth-step-number" aria-hidden="true">
                  {step}
                </span>
              </li>
            ))}
          </ol>

          <div className="cr-auth-actions">
            <button
              type="button"
              className="cr-auth-btn cr-auth-btn-primary"
              onClick={handleGoogle}
              disabled={busy}
              aria-busy={pending === 'google'}
            >
              {pending === 'google' ? (
                <LoaderCircle className="cr-auth-spin" size={19} aria-hidden="true" />
              ) : (
                <GoogleMark />
              )}
              <span>{pending === 'google' ? 'Connecting…' : 'Continue with Google'}</span>
              {pending !== 'google' && (
                <ArrowRight className="cr-auth-btn-arrow" size={18} aria-hidden="true" />
              )}
            </button>

            {devAuthBypass && (
              <button
                type="button"
                className="cr-auth-btn cr-auth-btn-ghost"
                onClick={handleDevLogin}
                disabled={busy}
                aria-busy={pending === 'dev'}
              >
                {pending === 'dev' && (
                  <LoaderCircle className="cr-auth-spin" size={17} aria-hidden="true" />
                )}
                <span>{pending === 'dev' ? 'Preparing session…' : 'Enter Local Dev Mode'}</span>
              </button>
            )}

            <p className="cr-auth-error" role="status" aria-live="polite">
              {error ?? ''}
            </p>
          </div>

          <p className="cr-auth-footnote">
            Free to start · Your books stay yours · Works offline
          </p>
        </section>

        <aside className="cr-auth-preview" aria-hidden="true">
          <div className="cr-auth-preview-glow" />
          <div className="cr-auth-preview-card">
            <div className="cr-auth-preview-top">
              <span className="cr-auth-preview-kicker">Daily review</span>
              <span className="cr-auth-preview-count">Card 3 of 12</span>
            </div>

            <div className="cr-auth-preview-bar">
              <span style={{ width: '25%' }} />
            </div>

            <p className="cr-auth-preview-sentence">
              Central banks raise interest rates to cool down <span className="cr-auth-blank" />{' '}
              inflation.
            </p>

            <p className="cr-auth-preview-hint">Hint: firmly established and hard to reverse</p>

            <div className="cr-auth-preview-rates">
              <span>
                <b>1</b> Again
              </span>
              <span>
                <b>2</b> Hard
              </span>
              <span className="is-good">
                <b>3</b> Good
              </span>
              <span>
                <b>4</b> Easy
              </span>
            </div>
          </div>

          <div className="cr-auth-preview-note">
            <Sparkles size={14} strokeWidth={2} />
            <span>Built from the sentence where you found the word.</span>
          </div>
        </aside>
      </main>
    </div>
  );
}

const AUTH_STYLES = `
.cr-auth {
  --ink: #211f1b;
  --ink-soft: #5c554b;
  --muted: #8b8377;
  --paper: #f6f1e8;
  --card: #fffdf9;
  --line: #e6ddcf;
  --accent: #9c4a2f;
  --accent-strong: #823a23;
  --accent-soft: #f4e3d8;
  --success: #2f6f52;
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: clamp(18px, 4vw, 56px);
  box-sizing: border-box;
  background:
    radial-gradient(900px 520px at 8% -10%, #fbf3e5 0%, transparent 62%),
    radial-gradient(760px 480px at 100% 110%, #efe4d3 0%, transparent 58%),
    var(--paper);
  color: var(--ink);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cr-auth *, .cr-auth *::before, .cr-auth *::after { box-sizing: border-box; }
.cr-auth-card {
  width: 100%;
  max-width: 1010px;
  display: grid;
  grid-template-columns: minmax(0, 1.06fr) minmax(0, 0.94fr);
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 26px;
  overflow: hidden;
  box-shadow:
    0 40px 90px -52px rgba(33, 31, 27, 0.55),
    0 2px 8px rgba(33, 31, 27, 0.05);
}
.cr-auth-copy {
  padding: clamp(28px, 4.2vw, 54px);
  display: flex;
  flex-direction: column;
}
.cr-auth-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: var(--ink);
  text-decoration: none;
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  width: fit-content;
}
.cr-auth-brand-mark {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--ink);
  color: #fffdf9;
}
.cr-auth-eyebrow {
  margin: 30px 0 0;
  font-size: 11.5px;
  font-weight: 650;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent);
}
.cr-auth-title {
  margin: 12px 0 0;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, ui-serif, serif;
  font-size: clamp(34px, 4.4vw, 51px);
  line-height: 1.04;
  letter-spacing: -0.028em;
  font-weight: 600;
  text-wrap: balance;
}
.cr-auth-lede {
  margin: 18px 0 0;
  max-width: 46ch;
  font-size: 15px;
  line-height: 1.62;
  color: var(--ink-soft);
  text-wrap: pretty;
}
.cr-auth-steps {
  list-style: none;
  margin: 30px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cr-auth-step {
  position: relative;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 13px;
  align-items: start;
  padding: 13px 10px 13px 0;
  border-top: 1px solid var(--line);
}
.cr-auth-step:last-child { border-bottom: 1px solid var(--line); }
.cr-auth-step-icon {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: #f5efe4;
  color: var(--accent);
  margin-top: 1px;
}
.cr-auth-step-body { display: block; min-width: 0; }
.cr-auth-step-heading {
  display: flex;
  align-items: baseline;
  gap: 9px;
  flex-wrap: wrap;
}
.cr-auth-step-title { font-size: 14.5px; font-weight: 640; letter-spacing: -0.01em; }
.cr-auth-step-meta {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-auth-step-copy {
  display: block;
  margin-top: 3px;
  font-size: 13.2px;
  line-height: 1.5;
  color: var(--ink-soft);
}
.cr-auth-step-number {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: var(--muted);
  padding-top: 4px;
}
.cr-auth-actions { margin-top: 26px; display: flex; flex-direction: column; gap: 10px; }
.cr-auth-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  min-height: 50px;
  padding: 0 18px;
  border-radius: 12px;
  border: 1px solid transparent;
  font: inherit;
  font-size: 14.5px;
  font-weight: 640;
  letter-spacing: -0.005em;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease, transform 120ms ease,
    box-shadow 160ms ease;
}
.cr-auth-btn:disabled { cursor: progress; opacity: 0.72; }
.cr-auth-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.28);
}
.cr-auth-btn-primary {
  background: var(--accent);
  color: #fffaf5;
  box-shadow: 0 12px 26px -16px rgba(130, 58, 35, 0.75);
}
.cr-auth-btn-primary:hover:not(:disabled) { background: var(--accent-strong); }
.cr-auth-btn-primary:active:not(:disabled) { transform: translateY(1px); }
.cr-auth-btn-ghost {
  background: transparent;
  border-color: var(--line);
  color: var(--ink-soft);
}
.cr-auth-btn-ghost:hover:not(:disabled) { background: #f7f1e7; border-color: #d9cebc; }
.cr-auth-google-mark { width: 18px; height: 18px; flex: none; }
.cr-auth-btn-arrow { margin-left: auto; opacity: 0.75; }
.cr-auth-spin { animation: cr-auth-spin 900ms linear infinite; }
.cr-auth-error {
  min-height: 18px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: #a33a2b;
}
.cr-auth-footnote {
  margin: 18px 0 0;
  font-size: 11.5px;
  letter-spacing: 0.01em;
  color: var(--muted);
}
.cr-auth-preview {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
  padding: clamp(28px, 3.6vw, 46px);
  background:
    radial-gradient(520px 340px at 88% 6%, #f7ecdd 0%, transparent 70%),
    linear-gradient(160deg, #f2ebdf 0%, #eae2d3 100%);
  border-left: 1px solid var(--line);
}
.cr-auth-preview-glow {
  position: absolute;
  inset: auto -60px -80px auto;
  width: 260px;
  height: 260px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(156, 74, 47, 0.18), transparent 66%);
  z-index: -1;
}
.cr-auth-preview-card {
  background: var(--card);
  border: 1px solid #e2d8c7;
  border-radius: 18px;
  padding: 22px;
  box-shadow: 0 26px 50px -34px rgba(33, 31, 27, 0.6);
  transform: rotate(-0.5deg);
}
.cr-auth-preview-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.cr-auth-preview-kicker {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-auth-preview-count { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
.cr-auth-preview-bar {
  height: 4px;
  border-radius: 999px;
  background: #ece4d6;
  margin-top: 12px;
  overflow: hidden;
}
.cr-auth-preview-bar > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #b8623f, #9c4a2f);
}
.cr-auth-preview-sentence {
  margin: 22px 0 0;
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, ui-serif, serif;
  font-size: 19.5px;
  line-height: 1.52;
  letter-spacing: -0.008em;
  color: #26231e;
  text-wrap: pretty;
}
.cr-auth-blank {
  display: inline-block;
  min-width: 76px;
  border-bottom: 2px solid #c9b8a0;
  transform: translateY(-2px);
  background: linear-gradient(to top, rgba(156, 74, 47, 0.09), transparent 70%);
}
.cr-auth-preview-hint {
  margin: 14px 0 0;
  font-size: 12px;
  color: var(--muted);
  font-style: italic;
}
.cr-auth-preview-rates {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  margin-top: 22px;
}
.cr-auth-preview-rates > span {
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  gap: 5px;
  padding: 8px 4px;
  border-radius: 8px;
  border: 1px solid #e7decf;
  background: #faf6ef;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ink-soft);
}
.cr-auth-preview-rates b { font-size: 10px; color: var(--muted); font-family: ui-monospace, monospace; }
.cr-auth-preview-rates .is-good {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff9f3;
}
.cr-auth-preview-rates .is-good b { color: rgba(255, 249, 243, 0.7); }
.cr-auth-preview-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: #6f6558;
  padding: 0 4px;
}
.cr-auth-preview-note svg { flex: none; margin-top: 2px; color: var(--accent); }
@keyframes cr-auth-spin { to { transform: rotate(360deg); } }
@media (max-width: 860px) {
  .cr-auth-card { grid-template-columns: minmax(0, 1fr); }
  .cr-auth-preview {
    border-left: 0;
    border-top: 1px solid var(--line);
    padding: 28px clamp(24px, 5vw, 36px) 34px;
  }
  .cr-auth-preview-card { transform: none; }
}
@media (max-width: 520px) {
  .cr-auth { padding: 10px; }
  .cr-auth-card { border-radius: 20px; }
  .cr-auth-copy { padding: 26px 22px 30px; }
  .cr-auth-eyebrow { margin-top: 24px; }
  .cr-auth-step-number { display: none; }
  .cr-auth-step { grid-template-columns: 34px minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .cr-auth *, .cr-auth *::before, .cr-auth *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
