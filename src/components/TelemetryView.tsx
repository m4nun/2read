import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  CalendarDays,
  CircleAlert,
  Clock3,
  Flame,
  Gauge,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { api } from '../lib/api';
import type { BookItem, TelemetrySummary } from '@shared/types';

interface TelemetryViewProps {
  books: BookItem[];
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours}h ${remainder}m` : `${hours}h`;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function shortDate(value: string): string {
  const parts = value.split('-');
  if (parts.length < 3) return value;
  return `${parts[1]}/${parts[2]}`;
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="cr-tele-chart-empty">
      <svg viewBox="0 0 520 180" role="img" aria-label={message}>
        <line
          x1="30"
          y1="140"
          x2="505"
          y2="140"
          stroke="#e0d6c6"
          strokeWidth="1"
          strokeDasharray="4 5"
        />
        <line
          x1="30"
          y1="90"
          x2="505"
          y2="90"
          stroke="#ece4d7"
          strokeWidth="1"
          strokeDasharray="3 6"
        />
      </svg>
      <p>{message}</p>
    </div>
  );
}

function WpmChart({ sessions }: { sessions: TelemetrySummary['sessions'] }) {
  const points = useMemo(
    () => sessions.slice().sort((a, b) => a.endedAt - b.endedAt).slice(-14),
    [sessions]
  );

  if (points.length === 0) {
    return <EmptyChart message="Read a session to see your pace take shape." />;
  }

  const W = 520;
  const H = 180;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 28;

  const values = points.map((point) => point.wpm);
  const rawMax = Math.max(...values, 120);
  const rawMin = Math.min(...values);
  const min = Math.max(0, Math.floor(rawMin * 0.8));
  const max = Math.ceil(rawMax * 1.08);
  const span = Math.max(1, max - min);

  const x = (i: number) =>
    points.length === 1
      ? padL + (W - padL - padR) / 2
      : padL + i * ((W - padL - padR) / (points.length - 1));
  const y = (value: number) => padT + (1 - (value - min) / span) * (H - padT - padB);

  const line = points
    .map((point, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(point.wpm).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - padB} L${x(0).toFixed(1)},${H - padB} Z`;

  const gridValues = [min, min + span * 0.5, max];

  return (
    <svg
      className="cr-tele-chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Reading speed in words per minute across ${points.length} recent sessions`}
    >
      <defs>
        <linearGradient id="cr-tele-wpm-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#b8623f" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#b8623f" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {gridValues.map((value) => {
        const gy = y(value);
        return (
          <g key={value}>
            <line x1={padL} y1={gy} x2={W - padR} y2={gy} stroke="#ece4d7" strokeWidth="1" />
            <text x={padL - 7} y={gy + 3} textAnchor="end" fontSize="8.5" fill="#8b8377">
              {Math.round(value)}
            </text>
          </g>
        );
      })}

      <path d={area} fill="url(#cr-tele-wpm-fill)" />
      <path
        d={line}
        fill="none"
        stroke="#9c4a2f"
        strokeWidth="2.2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {points.map((point, i) => (
        <circle
          key={point.id}
          cx={x(i)}
          cy={y(point.wpm)}
          r={i === points.length - 1 ? 4 : 2.6}
          fill="#fffdf9"
          stroke="#9c4a2f"
          strokeWidth="1.8"
        >
          <title>
            {`${point.bookTitle || 'Session'} · ${Math.round(point.wpm)} wpm · ${formatDate(
              point.endedAt
            )}`}
          </title>
        </circle>
      ))}

      <text x={padL} y={H - 8} fontSize="8.5" fill="#8b8377">
        {shortDate(new Date(points[0].endedAt).toISOString().slice(0, 10))}
      </text>
      {points.length > 2 && (
        <text
          x={x(Math.floor((points.length - 1) / 2))}
          y={H - 8}
          fontSize="8.5"
          fill="#8b8377"
          textAnchor="middle"
        >
          {shortDate(
            new Date(points[Math.floor((points.length - 1) / 2)].endedAt).toISOString().slice(0, 10)
          )}
        </text>
      )}
      <text x={W - padR} y={H - 8} fontSize="8.5" fill="#8b8377" textAnchor="end">
        {shortDate(new Date(points[points.length - 1].endedAt).toISOString().slice(0, 10))}
      </text>
    </svg>
  );
}

function VocabGrowthChart({ growth }: { growth: TelemetrySummary['vocabGrowth'] }) {
  const data = useMemo(
    () => growth.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-14),
    [growth]
  );

  if (data.length === 0) {
    return <EmptyChart message="Daily learned and mastered counts will appear here." />;
  }

  const W = 520;
  const H = 190;
  const padL = 32;
  const padR = 12;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const baseline = H - padB;
  const max = Math.max(1, ...data.map((entry) => Math.max(entry.learned, entry.mastered)));
  const groupW = plotW / data.length;
  const barW = Math.min(9, Math.max(3, groupW * 0.26));
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  const barHeight = (value: number) => (value / max) * (baseline - padT);

  return (
    <svg
      className="cr-tele-chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Fourteen day vocabulary growth comparing learned and mastered words"
    >
      {[0, 0.5, 1].map((fraction) => {
        const value = max * fraction;
        const gy = baseline - barHeight(value);
        return (
          <g key={fraction}>
            <line x1={padL} y1={gy} x2={W - padR} y2={gy} stroke="#ece4d7" strokeWidth="1" />
            <text x={padL - 6} y={gy + 3} textAnchor="end" fontSize="8.5" fill="#8b8377">
              {Math.round(value)}
            </text>
          </g>
        );
      })}

      {data.map((entry, i) => {
        const center = padL + groupW * i + groupW / 2;
        const learnedH = barHeight(entry.learned);
        const masteredH = barHeight(entry.mastered);
        return (
          <g key={entry.date}>
            <rect
              x={center - barW - 1.5}
              y={baseline - learnedH}
              width={barW}
              height={Math.max(entry.learned > 0 ? 2 : 0, learnedH)}
              rx="1.5"
              fill="#d9a374"
            >
              <title>{`${entry.date} · learned ${entry.learned}`}</title>
            </rect>
            <rect
              x={center + 1.5}
              y={baseline - masteredH}
              width={barW}
              height={Math.max(entry.mastered > 0 ? 2 : 0, masteredH)}
              rx="1.5"
              fill="#3d7d5f"
            >
              <title>{`${entry.date} · mastered ${entry.mastered}`}</title>
            </rect>
            {(i % labelEvery === 0 || i === data.length - 1) && (
              <text x={center} y={H - 9} fontSize="8" fill="#8b8377" textAnchor="middle">
                {shortDate(entry.date)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function TelemetryView({ books }: TelemetryViewProps) {
  const [summary, setSummary] = useState<TelemetrySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.getTelemetry();
      setSummary(result);
    } catch {
      setError('Could not load telemetry. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const bookTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const book of books) map.set(book.id, book.title);
    return map;
  }, [books]);

  const sessionTitle = (bookId: string, bookTitle: string) =>
    bookTitle || bookTitles.get(bookId) || 'Untitled book';

  if (loading) {
    return (
      <section className="cr-tele" aria-labelledby="cr-tele-title">
        <style>{TELEMETRY_STYLES}</style>
        <header className="cr-tele-head">
          <div>
            <p className="cr-tele-eyebrow">Reading telemetry</p>
            <h1 id="cr-tele-title" className="cr-tele-title">
              Your reading, measured quietly
            </h1>
          </div>
        </header>
        <div className="cr-tele-skel-grid" role="status" aria-live="polite">
          <span className="cr-tele-sr">Loading telemetry…</span>
          {[0, 1, 2, 3].map((n) => (
            <div className="cr-tele-skel-card" key={n} />
          ))}
        </div>
        <div className="cr-tele-skel-panel" />
      </section>
    );
  }

  if (error || !summary) {
    return (
      <section className="cr-tele" aria-labelledby="cr-tele-title">
        <style>{TELEMETRY_STYLES}</style>
        <header className="cr-tele-head">
          <div>
            <p className="cr-tele-eyebrow">Reading telemetry</p>
            <h1 id="cr-tele-title" className="cr-tele-title">
              Your reading, measured quietly
            </h1>
          </div>
        </header>
        <div className="cr-tele-empty" role="alert">
          <span className="cr-tele-empty-icon is-error">
            <CircleAlert size={23} aria-hidden="true" />
          </span>
          <h2>Telemetry unavailable</h2>
          <p>{error ?? 'Something went wrong while loading your reading history.'}</p>
          <button type="button" className="cr-tele-secondary" onClick={() => void load()}>
            <RotateCcw size={14} aria-hidden="true" />
            Try again
          </button>
        </div>
      </section>
    );
  }

  const sessions = summary.sessions.slice(0, 12);

  const kpis = [
    {
      icon: Gauge,
      label: 'Average WPM',
      value: Math.round(summary.averageWpm).toLocaleString(),
      unit: 'wpm',
      sub: `Recent pace ${Math.round(summary.recentWpm)} wpm`,
      tone: 'accent',
    },
    {
      icon: BookMarked,
      label: 'Active Vocabulary',
      value: `${summary.knownCount}`,
      unit: 'known',
      sub: `${summary.learningCount} still learning`,
      tone: 'success',
    },
    {
      icon: Flame,
      label: 'Repeat Offenders',
      value: `${summary.highPriorityCount}`,
      unit: 'high priority',
      sub: 'Looked up 2× or more',
      tone: 'warn',
    },
    {
      icon: CalendarDays,
      label: 'Due Today',
      value: `${summary.dueTodayCount}`,
      unit: 'cards',
      sub: 'Waiting in your FSRS queue',
      tone: 'neutral',
    },
  ] as const;

  return (
    <section className="cr-tele" aria-labelledby="cr-tele-title">
      <style>{TELEMETRY_STYLES}</style>

      <header className="cr-tele-head">
        <div>
          <p className="cr-tele-eyebrow">Reading telemetry</p>
          <h1 id="cr-tele-title" className="cr-tele-title">
            Your reading, measured quietly
          </h1>
          <p className="cr-tele-sub">
            Pace, vocabulary, and attention — without turning reading into a dashboard you have to
            manage.
          </p>
        </div>
        <div className="cr-tele-head-side">
          <span className="cr-tele-chip">{numberFormat.format(summary.totalWordsRead)} words</span>
          <span className="cr-tele-chip">{formatDuration(summary.totalReadingMinutes * 60)}</span>
          <button
            type="button"
            className="cr-tele-icon-btn"
            onClick={() => void load()}
            aria-label="Refresh telemetry"
            title="Refresh telemetry"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="cr-tele-kpis">
        {kpis.map(({ icon: Icon, label, value, unit, sub, tone }) => (
          <article className={`cr-tele-kpi is-${tone}`} key={label}>
            <span className="cr-tele-kpi-icon" aria-hidden="true">
              <Icon size={16} strokeWidth={2} />
            </span>
            <p className="cr-tele-kpi-label">{label}</p>
            <p className="cr-tele-kpi-value">
              {value}
              <span>{unit}</span>
            </p>
            <p className="cr-tele-kpi-sub">{sub}</p>
          </article>
        ))}
      </div>

      <div className="cr-tele-charts">
        <section className="cr-tele-panel" aria-labelledby="cr-tele-wpm-title">
          <header className="cr-tele-panel-head">
            <div>
              <h2 id="cr-tele-wpm-title">Reading speed</h2>
              <p>Words per minute over recent sessions</p>
            </div>
            <span className="cr-tele-panel-note">Last {Math.min(summary.sessions.length, 14)}</span>
          </header>
          <WpmChart sessions={summary.sessions} />
        </section>

        <section className="cr-tele-panel" aria-labelledby="cr-tele-vocab-title">
          <header className="cr-tele-panel-head">
            <div>
              <h2 id="cr-tele-vocab-title">Vocabulary growth</h2>
              <p>Learned vs mastered · last 14 days</p>
            </div>
            <div className="cr-tele-legend" aria-hidden="true">
              <span>
                <i className="is-learned" /> Learned
              </span>
              <span>
                <i className="is-mastered" /> Mastered
              </span>
            </div>
          </header>
          <VocabGrowthChart growth={summary.vocabGrowth} />
        </section>
      </div>

      <section className="cr-tele-panel cr-tele-sessions" aria-labelledby="cr-tele-sessions-title">
        <header className="cr-tele-panel-head">
          <div>
            <h2 id="cr-tele-sessions-title">Recent sessions</h2>
            <p>Where your attention went, and how fast it moved</p>
          </div>
          <span className="cr-tele-panel-note">
            {summary.sessions.length} {summary.sessions.length === 1 ? 'session' : 'sessions'}
          </span>
        </header>

        {sessions.length === 0 ? (
          <div className="cr-tele-empty is-compact">
            <span className="cr-tele-empty-icon">
              <BookOpen size={22} aria-hidden="true" />
            </span>
            <h2>No sessions yet</h2>
            <p>Open a book and read for a few minutes. Your pace and lookups will show up here.</p>
          </div>
        ) : (
          <ul className="cr-tele-session-list">
            {sessions.map((session) => (
              <li className="cr-tele-session" key={session.id}>
                <div className="cr-tele-session-main">
                  <span className="cr-tele-session-title">
                    {sessionTitle(session.bookId, session.bookTitle)}
                  </span>
                  <span className="cr-tele-session-date">{formatDate(session.endedAt)}</span>
                </div>
                <div className="cr-tele-session-metrics">
                  <span title="Duration">
                    <Clock3 size={12} aria-hidden="true" />
                    {formatDuration(session.durationSec)}
                  </span>
                  <span title="Words read">
                    <BookOpen size={12} aria-hidden="true" />
                    {numberFormat.format(session.wordsRead)} words
                  </span>
                  <span className="is-wpm" title="Reading speed">
                    <Gauge size={12} aria-hidden="true" />
                    {Math.round(session.wpm)} wpm
                  </span>
                  <span title="Word lookups">
                    <Search size={12} aria-hidden="true" />
                    {session.lookupsCount} {session.lookupsCount === 1 ? 'lookup' : 'lookups'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}

const TELEMETRY_STYLES = `
.cr-tele {
  --ink: #211f1b;
  --ink-soft: #5c554b;
  --muted: #8b8377;
  --card: #fffdf9;
  --line: #e6ddcf;
  --line-strong: #d8ccb9;
  --accent: #9c4a2f;
  --accent-soft: #f6e7dc;
  --success: #2f6f52;
  --success-soft: #e4efe8;
  --warn: #9a6418;
  --warn-soft: #f7ecd8;
  --danger: #a33a2b;
  width: 100%;
  max-width: 980px;
  margin: 0 auto;
  padding: clamp(20px, 3.4vw, 40px) clamp(14px, 3vw, 28px) 64px;
  color: var(--ink);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cr-tele *, .cr-tele *::before, .cr-tele *::after { box-sizing: border-box; }
.cr-tele button { font: inherit; }
.cr-tele-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
}
.cr-tele-eyebrow {
  margin: 0;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--accent);
}
.cr-tele-title {
  margin: 7px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: clamp(26px, 3.8vw, 35px);
  line-height: 1.1;
  letter-spacing: -0.024em;
  font-weight: 600;
}
.cr-tele-sub {
  margin: 8px 0 0;
  max-width: 56ch;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ink-soft);
}
.cr-tele-head-side { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding-top: 4px; }
.cr-tele-chip {
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--card);
  font-size: 11px;
  font-weight: 620;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cr-tele-icon-btn {
  width: 31px;
  height: 31px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--card);
  color: var(--ink-soft);
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.cr-tele-icon-btn:hover { background: #f4eee4; border-color: var(--line-strong); }
.cr-tele-kpis {
  margin-top: 24px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.cr-tele-kpi {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 15px 15px 14px;
}
.cr-tele-kpi-icon {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  margin-bottom: 9px;
  background: #f2ece1;
  color: var(--ink-soft);
}
.cr-tele-kpi.is-accent .cr-tele-kpi-icon { background: var(--accent-soft); color: var(--accent); }
.cr-tele-kpi.is-success .cr-tele-kpi-icon { background: var(--success-soft); color: var(--success); }
.cr-tele-kpi.is-warn .cr-tele-kpi-icon { background: var(--warn-soft); color: var(--warn); }
.cr-tele-kpi-label {
  margin: 0;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-tele-kpi-value {
  display: flex;
  align-items: baseline;
  gap: 5px;
  margin: 6px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 30px;
  line-height: 1;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.cr-tele-kpi-value > span {
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}
.cr-tele-kpi-sub { margin: 7px 0 0; font-size: 11px; line-height: 1.4; color: var(--ink-soft); }
.cr-tele-charts {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.cr-tele-panel {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 17px 17px 13px;
}
.cr-tele-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.cr-tele-panel-head h2 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 660;
  letter-spacing: -0.008em;
}
.cr-tele-panel-head p { margin: 3px 0 0; font-size: 11px; color: var(--muted); }
.cr-tele-panel-note { font-size: 10px; color: var(--muted); white-space: nowrap; padding-top: 2px; }
.cr-tele-legend { display: flex; align-items: center; gap: 10px; padding-top: 2px; }
.cr-tele-legend span { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; color: var(--muted); }
.cr-tele-legend i { width: 7px; height: 7px; border-radius: 2px; display: inline-block; }
.cr-tele-legend i.is-learned { background: #d9a374; }
.cr-tele-legend i.is-mastered { background: #3d7d5f; }
.cr-tele-chart { display: block; width: 100%; height: auto; overflow: visible; }
.cr-tele-chart-empty { position: relative; }
.cr-tele-chart-empty p {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding-bottom: 16px;
  text-align: center;
  font-size: 11.5px;
  color: var(--muted);
  font-style: italic;
}
.cr-tele-sessions { margin-top: 10px; padding-bottom: 9px; }
.cr-tele-session-list { list-style: none; margin: 4px 0 0; padding: 0; }
.cr-tele-session {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 10px 4px;
  border-top: 1px solid #efe8dc;
}
.cr-tele-session:first-child { border-top: 0; }
.cr-tele-session-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cr-tele-session-title {
  font-size: 12.5px;
  font-weight: 620;
  letter-spacing: -0.005em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cr-tele-session-date { font-size: 10.5px; color: var(--muted); }
.cr-tele-session-metrics {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  justify-content: flex-end;
  font-size: 10.5px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}
.cr-tele-session-metrics > span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.cr-tele-session-metrics svg { color: var(--muted); }
.cr-tele-session-metrics .is-wpm { color: var(--accent); font-weight: 640; }
.cr-tele-session-metrics .is-wpm svg { color: var(--accent); }
.cr-tele-empty {
  margin-top: 20px;
  padding: clamp(28px, 5vw, 42px) 24px;
  text-align: center;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 18px;
}
.cr-tele-empty.is-compact { margin-top: 10px; border: 0; background: #fbf7ef; padding: 26px 20px; }
.cr-tele-empty-icon {
  display: inline-grid;
  place-items: center;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  margin-bottom: 5px;
}
.cr-tele-empty-icon.is-error { background: #fbebe7; color: var(--danger); }
.cr-tele-empty h2 {
  margin: 9px 0 0;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 22px;
  letter-spacing: -0.018em;
  font-weight: 600;
}
.cr-tele-empty p { margin: 8px auto 0; max-width: 46ch; font-size: 12.5px; line-height: 1.6; color: var(--ink-soft); }
.cr-tele-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 38px;
  margin-top: 15px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid var(--line-strong);
  background: #f9f4eb;
  color: var(--ink);
  font-size: 12px;
  font-weight: 630;
  cursor: pointer;
}
.cr-tele-secondary:hover { background: #f2eadd; border-color: #cdbda6; }
.cr-tele-skel-grid { margin-top: 24px; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.cr-tele-skel-card, .cr-tele-skel-panel {
  border-radius: 14px;
  border: 1px solid var(--line);
  background: linear-gradient(90deg, #f0e9dd 0%, #f7f2e9 45%, #f0e9dd 100%);
  background-size: 220% 100%;
  animation: cr-tele-shimmer 1.25s linear infinite;
}
.cr-tele-skel-card { height: 128px; }
.cr-tele-skel-panel { height: 240px; margin-top: 10px; border-radius: 16px; }
.cr-tele-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.cr-tele button:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(156, 74, 47, 0.24); }
@keyframes cr-tele-shimmer { to { background-position: -220% 0; } }
@media (max-width: 820px) {
  .cr-tele-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cr-tele-charts { grid-template-columns: minmax(0, 1fr); }
  .cr-tele-skel-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 520px) {
  .cr-tele-session { flex-direction: column; align-items: flex-start; gap: 6px; }
  .cr-tele-session-main { width: 100%; }
  .cr-tele-session-metrics { justify-content: flex-start; gap: 10px; }
  .cr-tele-kpis { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .cr-tele *, .cr-tele *::before, .cr-tele *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
`;
