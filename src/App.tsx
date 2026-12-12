import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { BookOpen, Brain, Library, BarChart3, Settings } from 'lucide-react';
import {
  DEFAULT_USER_SETTINGS,
  type BookItem,
  type Lexeme,
  type User,
  type UserSettings,
} from '@shared/types';
import { api } from './lib/api';
import { initPlatform, setStoredAuthToken, syncStatusBarTheme } from './lib/platform';
import { AuthGate } from './components/AuthGate';
import { LibraryView } from './components/LibraryView';

// Code-split heavy/secondary routes for minimal startup RAM & CPU
const ReaderView = lazy(() =>
  import('./components/ReaderView').then((m) => ({ default: m.ReaderView }))
);
const ReviewView = lazy(() =>
  import('./components/ReviewView').then((m) => ({ default: m.ReviewView }))
);
const VocabView = lazy(() =>
  import('./components/VocabView').then((m) => ({ default: m.VocabView }))
);
const TelemetryView = lazy(() =>
  import('./components/TelemetryView').then((m) => ({ default: m.TelemetryView }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

type TabId = 'library' | 'review' | 'vocab' | 'telemetry';

export const App: React.FC = () => {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [devAuthBypass, setDevAuthBypass] = useState(false);

  const [tab, setTab] = useState<TabId>('library');
  const [activeBook, setActiveBook] = useState<BookItem | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [books, setBooks] = useState<BookItem[]>([]);
  const [booksLoading, setBooksLoading] = useState(false);
  const [lexemes, setLexemes] = useState<Lexeme[]>([]);
  const [dueCount, setDueCount] = useState(0);

  const loadUserData = useCallback(async () => {
    setBooksLoading(true);
    try {
      const [fetchedSettings, fetchedBooks, fetchedVocab, queue] = await Promise.all([
        api.getSettings().catch(() => DEFAULT_USER_SETTINGS),
        api.listBooks().catch(() => []),
        api.listVocab().catch(() => []),
        api.getReviewQueue().catch(() => ({ cards: [], totalDue: 0 })),
      ]);
      setSettings(fetchedSettings);
      setBooks(fetchedBooks);
      setLexemes(fetchedVocab);
      setDueCount(queue.totalDue);
      void api.flushOfflineQueue();
    } finally {
      setBooksLoading(false);
    }
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      const res = await api.getMe();
      setUser(res.user);
      setDevAuthBypass(res.devAuthBypass);
      if (res.user) {
        await loadUserData();
      }
    } catch {
      setUser(null);
    } finally {
      setAuthReady(true);
    }
  }, [loadUserData]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  // Platform lifecycle (Capacitor Android OAuth deep link + hardware back button)
  useEffect(() => {
    return initPlatform(
      (token) => {
        setStoredAuthToken(token);
        void checkAuth();
      },
      () => {
        if (settingsOpen) {
          setSettingsOpen(false);
          return true;
        }
        if (activeBook) {
          setActiveBook(null);
          return true;
        }
        if (tab !== 'library') {
          setTab('library');
          return true;
        }
        return false;
      }
    );
  }, [activeBook, checkAuth, settingsOpen, tab]);

  // Flush offline progress queue on network reconnect
  useEffect(() => {
    const onOnline = () => void api.flushOfflineQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  // Apply root theme + Android/iPad status bar color
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    void syncStatusBarTheme(settings.theme);
  }, [settings.theme]);

  const handleUpdateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    void api.updateSettings(patch).catch(() => {});
  }, []);

  const refreshBooks = useCallback(async () => {
    const list = await api.listBooks();
    setBooks(list);
  }, []);

  const refreshVocab = useCallback(async () => {
    const [list, queue] = await Promise.all([
      api.listVocab().catch(() => []),
      api.getReviewQueue().catch(() => ({ cards: [], totalDue: 0 })),
    ]);
    setLexemes(list);
    setDueCount(queue.totalDue);
  }, []);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredAuthToken(null);
    setUser(null);
    setActiveBook(null);
    setSettingsOpen(false);
  };

  if (!authReady) {
    return (
      <div className="cr-boot-screen">
        <span className="cr-dot-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        devAuthBypass={devAuthBypass}
        onAuthenticated={(u, token) => {
          if (token) setStoredAuthToken(token);
          setUser(u);
          void loadUserData();
        }}
      />
    );
  }

  // Full-screen distraction-free ReaderView when a book is open
  if (activeBook) {
    return (
      <>
        <Suspense
          fallback={
            <div className="cr-boot-screen">
              <span className="cr-dot-pulse" />
            </div>
          }
        >
          <ReaderView
            book={activeBook}
            settings={settings}
            lexemes={lexemes}
            onUpdateSettings={handleUpdateSettings}
            onVocabChanged={() => void refreshVocab()}
            onOpenSettings={() => setSettingsOpen(true)}
            onClose={() => {
              setActiveBook(null);
              void refreshBooks();
            }}
          />
        </Suspense>
        {settingsOpen && (
          <Suspense fallback={null}>
            <SettingsModal
              user={user}
              settings={settings}
              onChange={handleUpdateSettings}
              onClose={() => setSettingsOpen(false)}
              onLogout={() => void handleLogout()}
            />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="cr-app-shell">
      {/* Minimal icon-first navigation */}
      <nav className="cr-nav cr-nav-minimal" aria-label="Main navigation">
        <button
          type="button"
          className="cr-nav-brand cr-icon-btn"
          onClick={() => setTab('library')}
          title="ContextRead"
          aria-label="ContextRead Library"
        >
          <img src="/icon.svg" alt="ContextRead" width={24} height={24} />
        </button>

        <div className="cr-nav-links">
          <button
            type="button"
            className={`cr-nav-item ${tab === 'library' ? 'active' : ''}`}
            onClick={() => setTab('library')}
            title="Library"
            aria-label="Library"
          >
            <Library size={19} />
          </button>
          <button
            type="button"
            className={`cr-nav-item ${tab === 'review' ? 'active' : ''}`}
            onClick={() => setTab('review')}
            title={dueCount > 0 ? `Review (${dueCount} due)` : 'Review'}
            aria-label="Review"
          >
            <Brain size={19} />
            {dueCount > 0 && <span className="cr-nav-badge">{dueCount}</span>}
          </button>
          <button
            type="button"
            className={`cr-nav-item ${tab === 'vocab' ? 'active' : ''}`}
            onClick={() => setTab('vocab')}
            title="Vocabulary"
            aria-label="Vocabulary"
          >
            <BookOpen size={19} />
          </button>
          <button
            type="button"
            className={`cr-nav-item ${tab === 'telemetry' ? 'active' : ''}`}
            onClick={() => setTab('telemetry')}
            title="Progress"
            aria-label="Progress"
          >
            <BarChart3 size={19} />
          </button>
        </div>

        <div className="cr-nav-user">
          <button
            type="button"
            className="cr-icon-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Settings"
          >
            <Settings size={19} />
          </button>
        </div>
      </nav>

      <main className="cr-main">
        {tab === 'library' && (
          <LibraryView
            books={books}
            loading={booksLoading}
            dueCount={dueCount}
            driveFolderPath={settings.driveFolderPath}
            driveConnected={Boolean(user.driveConnected)}
            onOpenBook={(b) => setActiveBook(b)}
            onOpenReview={() => setTab('review')}
            onBooksChanged={refreshBooks}
          />
        )}

        <Suspense
          fallback={
            <div className="cr-empty-state">
              <span className="cr-dot-pulse" />
            </div>
          }
        >
          {tab === 'review' && <ReviewView onVocabChanged={() => void refreshVocab()} />}
          {tab === 'vocab' && <VocabView onVocabChanged={() => void refreshVocab()} />}
          {tab === 'telemetry' && <TelemetryView books={books} />}
        </Suspense>
      </main>

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            user={user}
            settings={settings}
            onChange={handleUpdateSettings}
            onClose={() => setSettingsOpen(false)}
            onLogout={() => void handleLogout()}
          />
        </Suspense>
      )}
    </div>
  );
};
