import { useState } from 'react';
import { BookOpen, Sparkles, Timer, Terminal, ArrowRight } from 'lucide-react';
import { api } from '../lib/api';
import { startGoogleLogin } from '../lib/platform';
import type { User } from '@shared/types';

interface AuthGateProps {
  devAuthBypass: boolean;
  onAuthenticated: (user: User, token?: string) => void;
}

function GoogleMark() {
  return (
    <svg width={18} height={18} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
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

export function AuthGate({ devAuthBypass, onAuthenticated }: AuthGateProps) {
  const [pending, setPending] = useState<'google' | 'dev' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = pending !== null;

  async function handleGoogle() {
    if (busy) return;
    setError(null);
    setPending('google');
    try {
      await startGoogleLogin();
    } catch {
      setError('Google sign-in unavailable.');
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
      setError('Local dev login failed.');
      setPending(null);
    }
  }

  return (
    <div className="cr-auth-min">
      <main className="cr-auth-min-card">
        <div className="cr-auth-min-logo" aria-hidden="true">
          <BookOpen size={24} strokeWidth={1.9} />
        </div>

        <h1 className="cr-auth-min-title">ContextRead</h1>
        <p className="cr-auth-min-sub">Read. Tap. Remember.</p>

        <div className="cr-auth-min-icons" aria-label="Features">
          <span className="cr-auth-min-chip" title="30-second Pre-Chapter Warm-Up">
            <Timer size={15} />
            <span>30s</span>
          </span>
          <span className="cr-auth-min-chip" title="Zero-Friction Flow Reader">
            <BookOpen size={15} />
            <span>Flow</span>
          </span>
          <span className="cr-auth-min-chip" title="5-Minute Daily FSRS Cloze Review">
            <Sparkles size={15} />
            <span>FSRS</span>
          </span>
        </div>

        <div className="cr-auth-min-actions">
          <button
            type="button"
            className="cr-btn cr-btn-primary cr-auth-min-btn"
            onClick={handleGoogle}
            disabled={busy}
          >
            <GoogleMark />
            <span>{pending === 'google' ? 'Connecting…' : 'Google'}</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>

          {devAuthBypass && (
            <button
              type="button"
              className="cr-btn cr-btn-secondary cr-auth-min-btn"
              onClick={handleDevLogin}
              disabled={busy}
              title="Sign in with Local Dev Mode"
            >
              <Terminal size={15} />
              <span>{pending === 'dev' ? 'Entering…' : 'Dev Mode'}</span>
            </button>
          )}
        </div>

        {error && <p className="cr-auth-min-err" role="alert">{error}</p>}
      </main>
    </div>
  );
}
