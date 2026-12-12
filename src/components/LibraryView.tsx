import React, { useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Globe,
  BookOpen,
  Trash2,
  Plus,
  X,
  Clock,
  Sparkles,
  RefreshCw,
  FolderSync,
} from 'lucide-react';
import type { BookItem } from '@shared/types';
import { api } from '../lib/api';

interface LibraryViewProps {
  books: BookItem[];
  loading: boolean;
  dueCount: number;
  driveFolderPath: string;
  driveConnected: boolean;
  onOpenBook: (book: BookItem) => void;
  onOpenReview: () => void;
  onBooksChanged: () => Promise<void>;
}

type ImportTab = 'file' | 'text' | 'url';

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  books,
  loading,
  dueCount,
  driveFolderPath,
  driveConnected,
  onOpenBook,
  onOpenReview,
  onBooksChanged,
}) => {
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<ImportTab>('file');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Paste text form
  const [textTitle, setTextTitle] = useState('');
  const [textAuthor, setTextAuthor] = useState('');
  const [pastedText, setPastedText] = useState('');

  // Web URL form
  const [articleUrl, setArticleUrl] = useState('');
  const [articleTitle, setArticleTitle] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileUpload = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      await api.uploadBook(fd);
      await onBooksChanged();
      setImportOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImportText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastedText.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await api.importText({
        title: textTitle.trim() || 'Pasted Reading Note',
        author: textAuthor.trim() || 'Personal Note',
        text: pastedText.trim(),
      });
      setTextTitle('');
      setTextAuthor('');
      setPastedText('');
      await onBooksChanged();
      setImportOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Text import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!articleUrl.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await api.importUrl({
        url: articleUrl.trim(),
        title: articleTitle.trim() || undefined,
      });
      setArticleUrl('');
      setArticleTitle('');
      await onBooksChanged();
      setImportOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Article import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, book: BookItem) => {
    e.stopPropagation();
    if (!window.confirm(`Move "${book.title}" to Trash and remove from your shelf?`)) return;
    try {
      await api.deleteBook(book.id);
      await onBooksChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete book');
    }
  };

  const handleSyncDrive = async () => {
    setSyncing(true);
    setSyncNotice(null);
    try {
      const res = await api.syncDrive();
      await onBooksChanged();
      setSyncNotice(
        `Synced My Drive/${res.folderPath}: ${res.added} added, ${res.removed} removed (${res.totalInFolder} total)`
      );
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : 'Google Drive sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileUpload(file);
  };

  return (
    <div
      className={`cr-page cr-library ${dragActive ? 'cr-drop-active' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      <header className="cr-page-header">
        <div>
          <h1>Your Reading Shelf</h1>
          <p className="cr-subtitle">
            {driveConnected
              ? `Google Drive: My Drive/${driveFolderPath} · Cached offline on this device`
              : `Local Dev Storage (Sign in with Google for My Drive/${driveFolderPath}) · Readest core`}
          </p>
        </div>
        <div className="cr-header-actions">
          {dueCount > 0 && (
            <button type="button" className="cr-btn cr-btn-secondary" onClick={onOpenReview}>
              <Sparkles size={15} /> Daily Review ({dueCount})
            </button>
          )}
          <button
            type="button"
            className="cr-btn cr-btn-secondary"
            disabled={syncing}
            onClick={() => void handleSyncDrive()}
            title={`Scan My Drive/${driveFolderPath} for newly added books`}
          >
            {syncing ? <RefreshCw size={15} /> : <FolderSync size={15} />}
            <span>{syncing ? 'Syncing…' : 'Sync Drive'}</span>
          </button>
          <button type="button" className="cr-btn cr-btn-primary" onClick={() => setImportOpen(true)}>
            <Plus size={16} /> Import Book / Article
          </button>
        </div>
      </header>

      {syncNotice && (
        <div className="cr-card" style={{ marginBottom: 16, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{syncNotice}</span>
          <button type="button" className="cr-icon-btn cr-icon-btn-sm" onClick={() => setSyncNotice(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {loading && books.length === 0 ? (
        <div className="cr-empty-state">
          <span className="cr-dot-pulse" />
          <p>Loading library…</p>
        </div>
      ) : books.length === 0 ? (
        <div className="cr-empty-state cr-empty-hero">
          <BookOpen size={40} strokeWidth={1.5} />
          <h2>Import your first book or article</h2>
          <p>
            Drop an <code>.epub</code> or <code>.pdf</code> right here, paste dense English text,
            or save a web article. Every word lookup automatically builds your FSRS review deck.
          </p>
          <div className="cr-empty-actions">
            <button
              type="button"
              className="cr-btn cr-btn-primary"
              onClick={() => {
                setImportTab('file');
                setImportOpen(true);
              }}
            >
              <Upload size={15} /> Upload EPUB / PDF
            </button>
            <button
              type="button"
              className="cr-btn cr-btn-secondary"
              onClick={() => {
                setImportTab('text');
                setImportOpen(true);
              }}
            >
              <FileText size={15} /> Paste Text
            </button>
            <button
              type="button"
              className="cr-btn cr-btn-secondary"
              onClick={() => {
                setImportTab('url');
                setImportOpen(true);
              }}
            >
              <Globe size={15} /> Save Web Article
            </button>
          </div>
        </div>
      ) : (
        <div className="cr-book-grid">
          {books.map((book) => {
            const pct = Math.round((book.progressFraction || 0) * 100);
            return (
              <article
                key={book.id}
                className="cr-book-card"
                onClick={() => onOpenBook(book)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenBook(book);
                  }
                }}
              >
                <div className="cr-book-cover">
                  {book.hasCover ? (
                    <img
                      src={api.getCoverUrl(book.id)}
                      alt={book.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="cr-book-cover-fallback">
                      <span className="cr-book-format-badge">{book.format.toUpperCase()}</span>
                      <span className="cr-book-cover-title">{book.title}</span>
                      <span className="cr-book-cover-author">{book.author}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    className="cr-book-delete"
                    onClick={(e) => void handleDelete(e, book)}
                    aria-label={`Delete ${book.title}`}
                    title="Move to Google Drive Trash & remove"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="cr-book-info">
                  <h3 className="cr-book-title" title={book.title}>
                    {book.title}
                  </h3>
                  <p className="cr-book-author">{book.author}</p>

                  <div className="cr-book-progress-row">
                    <div className="cr-progress-track">
                      <div className="cr-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="cr-book-pct">{pct}%</span>
                  </div>

                  <div className="cr-book-meta">
                    <span>{book.format.toUpperCase()}</span>
                    <span>{formatBytes(book.fileSize)}</span>
                    {book.lastOpenedAt && (
                      <span className="cr-book-opened">
                        <Clock size={11} /> {new Date(book.lastOpenedAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {importOpen && (
        <div className="cr-modal-backdrop" onClick={() => !busy && setImportOpen(false)}>
          <div className="cr-modal" role="dialog" aria-label="Import reading material" onClick={(e) => e.stopPropagation()}>
            <div className="cr-modal-header">
              <h2>Import Reading Material</h2>
              <button
                type="button"
                className="cr-icon-btn"
                onClick={() => !busy && setImportOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="cr-tabs">
              <button
                type="button"
                className={`cr-tab ${importTab === 'file' ? 'active' : ''}`}
                onClick={() => setImportTab('file')}
              >
                <Upload size={14} /> EPUB / PDF / File
              </button>
              <button
                type="button"
                className={`cr-tab ${importTab === 'text' ? 'active' : ''}`}
                onClick={() => setImportTab('text')}
              >
                <FileText size={14} /> Paste Text
              </button>
              <button
                type="button"
                className={`cr-tab ${importTab === 'url' ? 'active' : ''}`}
                onClick={() => setImportTab('url')}
              >
                <Globe size={14} /> Web Article
              </button>
            </div>

            {error && <div className="cr-error-banner">{error}</div>}

            {importTab === 'file' && (
              <div className="cr-import-dropzone">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".epub,.pdf,.mobi,.azw3,.fb2,.cbz,.txt"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileUpload(f);
                  }}
                />
                <Upload size={32} />
                <p>Select an EPUB, PDF, MOBI, AZW3, FB2, CBZ, or TXT file (saved directly to <code>My Drive/{driveFolderPath}</code>)</p>
                <button
                  type="button"
                  className="cr-btn cr-btn-primary"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {busy ? 'Uploading to Google Drive…' : 'Choose File'}
                </button>
              </div>
            )}

            {importTab === 'text' && (
              <form className="cr-form" onSubmit={handleImportText}>
                <label className="cr-field">
                  <span>Title</span>
                  <input
                    type="text"
                    placeholder="e.g., Fed Monetary Policy Speech"
                    value={textTitle}
                    onChange={(e) => setTextTitle(e.target.value)}
                    required
                  />
                </label>
                <label className="cr-field">
                  <span>Author / Source (optional)</span>
                  <input
                    type="text"
                    placeholder="e.g., Financial Times"
                    value={textAuthor}
                    onChange={(e) => setTextAuthor(e.target.value)}
                  />
                </label>
                <label className="cr-field">
                  <span>Paste English text</span>
                  <textarea
                    rows={7}
                    placeholder="Paste paragraphs from a report, essay, or book excerpt…"
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    required
                  />
                </label>
                <button type="submit" className="cr-btn cr-btn-primary" disabled={busy}>
                  {busy ? 'Saving EPUB to Google Drive…' : 'Save & Import'}
                </button>
              </form>
            )}

            {importTab === 'url' && (
              <form className="cr-form" onSubmit={handleImportUrl}>
                <label className="cr-field">
                  <span>Article URL</span>
                  <input
                    type="url"
                    placeholder="https://example.com/article"
                    value={articleUrl}
                    onChange={(e) => setArticleUrl(e.target.value)}
                    required
                  />
                </label>
                <label className="cr-field">
                  <span>Custom Title (optional)</span>
                  <input
                    type="text"
                    placeholder="Auto-detected from page if blank"
                    value={articleTitle}
                    onChange={(e) => setArticleTitle(e.target.value)}
                  />
                </label>
                <button type="submit" className="cr-btn cr-btn-primary" disabled={busy}>
                  {busy ? 'Fetching & Converting…' : 'Fetch & Save Article'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
