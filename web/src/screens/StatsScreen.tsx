import { useMemo, useState } from "react";
import { useApp } from "../context/AppContext";
import {
  availableLanguages,
  availableLengths,
  availableModes,
  computeStats,
  EMPTY_FILTER,
  filterGames,
  formatDate,
  shareText,
  type StatsFilter,
} from "../lib/stats";
import { languageName, modeLabel } from "../lib/format";
import { addDays, localDateKey, parseDateKey } from "../lib/localDate";
import { formatDecimal, pluralKey } from "../lib/plural";
import { EmptyState, ErrorBox } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { copyText } from "../lib/clipboard";
import type { GameRecord } from "../types";

function recordLabel(
  record: GameRecord,
  locale: "en" | "ru",
  t: ReturnType<typeof useApp>["t"],
): string {
  return `${languageName(record.language, locale)} · ${t(
    pluralKey(locale, record.length, {
      one: "common.lettersOne",
      few: "common.lettersFew",
      many: "common.lettersMany",
    }),
    { n: record.length },
  )} · ${modeLabel(record.mode, t)}`;
}

const HISTORY_PREVIEW = 5;

export function StatsScreen() {
  const {
    t,
    locale,
    navigate,
    games,
    gamesError,
    reloadGames,
    activityDays,
    streak,
  } = useApp();
  const [filter, setFilter] = useState<StatsFilter>({
    ...EMPTY_FILTER,
    assistanceType: "all",
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const filtered = useMemo(() => filterGames(games, filter), [games, filter]);
  const stats = useMemo(() => computeStats(filtered), [filtered]);
  const languages = useMemo(() => availableLanguages(games), [games]);
  const lengths = useMemo(() => availableLengths(games), [games]);
  const modes = useMemo(() => availableModes(games), [games]);
  const maxDistribution = Math.max(1, ...stats.distribution);

  const todayKey = localDateKey();
  const activity = useMemo(() => new Set(activityDays), [activityDays]);
  const recentDays = useMemo(() => {
    const labels = new Intl.DateTimeFormat(locale === "ru" ? "ru" : "en", {
      weekday: "short",
      day: "numeric",
    });
    return Array.from({ length: 14 }, (_, index) => {
      const key = addDays(todayKey, index - 13);
      if (!key) return null;
      const parts = parseDateKey(key);
      const date = parts
        ? new Date(parts.year, parts.month - 1, parts.day)
        : new Date();
      return {
        key,
        label: labels.format(date),
        active: activity.has(key),
        today: key === todayKey,
      };
    }).filter((day): day is NonNullable<typeof day> => day !== null);
  }, [activity, locale, todayKey]);

  const copy = async (record: GameRecord) => {
    const ok = await copyText(shareText(record, locale));
    if (ok) {
      setCopiedId(record.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const renderRecord = (record: GameRecord) => (
    <li key={record.id} className="history-item">
      <details>
        <summary className="history-summary">
          <span className="history-date">
            {formatDate(record.finishedAt, locale)}
          </span>
          <span className="history-config">
            {recordLabel(record, locale, t)}
          </span>
          <span className="history-badges">
            <span
              className={`badge ${record.won ? "badge-success" : "badge-danger"}`}
            >
              {record.won
                ? t(
                    pluralKey(locale, record.attempts, {
                      one: "common.tryOne",
                      few: "common.tryFew",
                      many: "common.tryMany",
                    }),
                    { n: record.attempts },
                  )
                : t("common.lost")}
            </span>
            {record.assisted && !record.aiPlayed ? (
              <span className="badge badge-assisted">
                {t("common.assisted")}
              </span>
            ) : null}
            {record.aiPlayed ? (
              <span className="badge badge-ai">{t("stats.filterAI")}</span>
            ) : null}
            {!record.assisted && !record.aiPlayed ? (
              <span className="badge badge-self">{t("stats.filterSelf")}</span>
            ) : null}
          </span>
          <span className="history-chevron" aria-hidden="true">
            <Icon name="chevron-down" size={15} />
          </span>
        </summary>
        <div className="history-body">
          <pre className="emoji-result">{shareText(record, locale)}</pre>
          <p className="muted small">
            {t("common.answer")}: <strong>{record.answer}</strong>
          </p>
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void copy(record)}
          >
            {copiedId === record.id ? t("common.copied") : t("common.copy")}
          </button>
        </div>
      </details>
    </li>
  );

  return (
    <div className="screen stats-screen">
      <header className="page-header">
        <div>
          <h1>{t("stats.title")}</h1>
          <p className="muted">{t("stats.subtitle")}</p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => navigate("settings")}
          >
            <Icon name="sliders" size={15} />
            {t("stats.manageData")}
          </button>
        </div>
      </header>

      {gamesError ? (
        <ErrorBox
          message={gamesError}
          actionLabel={t("common.retry")}
          onAction={reloadGames}
        />
      ) : null}

      <div className="stats-overview">
        <section className="card streak-card">
          <div className="streak-panel-head">
            <span className="streak-flame" aria-hidden="true">
              <Icon name="flame" size={21} />
            </span>
            <div>
              <p className="eyebrow">{t("stats.gameStreak")}</p>
              <p className="muted small">{t("stats.gameStreakBody")}</p>
            </div>
          </div>
          <div className="streak-values">
            <div className="stat-card">
              <span className="stat-value">{streak.current}</span>
              <span className="stat-label">{t("stats.currentStreak")}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{streak.max}</span>
              <span className="stat-label">{t("stats.maxStreak")}</span>
            </div>
          </div>
          <div className="activity-card">
            <div className="activity-head">
              <span>{t("stats.recentActivity")}</span>
              <small>{t("stats.last14Days")}</small>
            </div>
            <div
              className="activity-grid"
              aria-label={t("stats.recentActivity")}
            >
              {recentDays.map((day) => (
                <span
                  key={day.key}
                  className={`activity-cell ${day.active ? "active" : ""} ${day.today ? "today" : ""}`}
                  title={day.label}
                />
              ))}
            </div>
            {activityDays.length === 0 ? (
              <p className="muted small">{t("stats.noActivity")}</p>
            ) : null}
          </div>
        </section>

        <div className="stat-grid stat-grid-main">
          <div className="stat-card stat-card-accent">
            <span className="stat-icon" aria-hidden="true">
              <Icon name="grid" size={18} />
            </span>
            <span className="stat-value">{stats.total}</span>
            <span className="stat-label">{t("stats.games")}</span>
          </div>
          <div className="stat-card">
            <span className="stat-icon" aria-hidden="true">
              <Icon name="trophy" size={18} />
            </span>
            <span className="stat-value">{stats.wins}</span>
            <span className="stat-label">{t("stats.wins")}</span>
          </div>
          <div className="stat-card">
            <span className="stat-icon" aria-hidden="true">
              <Icon name="target" size={18} />
            </span>
            <span className="stat-value">{Math.round(stats.winRate)}%</span>
            <span className="stat-label">{t("stats.winRate")}</span>
          </div>
          <div className="stat-card">
            <span className="stat-icon" aria-hidden="true">
              <Icon name="bolt" size={18} />
            </span>
            <span className="stat-value">
              {stats.avgAttempts === 0
                ? "—"
                : formatDecimal(stats.avgAttempts, locale)}
            </span>
            <span className="stat-label">{t("stats.avgAttempts")}</span>
          </div>
        </div>
      </div>

      <section className="filters-card card" aria-label={t("stats.filters")}>
        <div className="filters-head">
          <p className="eyebrow">{t("stats.filters")}</p>
          <span className="muted small">
            {t(
              pluralKey(locale, filtered.length, {
                one: "stats.showingOne",
                few: "stats.showingFew",
                many: "stats.showingMany",
              }),
              { n: filtered.length },
            )}
          </span>
        </div>
        <div className="field-row">
          <label className="field">
            <span>{t("stats.filterLanguage")}</span>
            <select
              value={filter.language}
              onChange={(event) =>
                setFilter((current) => ({
                  ...current,
                  language: event.target.value,
                }))
              }
            >
              <option value="all">{t("common.all")}</option>
              {languages.map((language) => (
                <option key={language} value={language}>
                  {languageName(language, locale)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("stats.filterLength")}</span>
            <select
              value={filter.length}
              onChange={(event) =>
                setFilter((current) => ({
                  ...current,
                  length: event.target.value,
                }))
              }
            >
              <option value="all">{t("common.all")}</option>
              {lengths.map((length) => (
                <option key={length} value={String(length)}>
                  {t(
                    pluralKey(locale, length, {
                      one: "common.lettersOne",
                      few: "common.lettersFew",
                      many: "common.lettersMany",
                    }),
                    { n: length },
                  )}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("stats.filterMode")}</span>
            <select
              value={filter.mode}
              onChange={(event) =>
                setFilter((current) => ({
                  ...current,
                  mode: event.target.value,
                }))
              }
            >
              <option value="all">{t("common.all")}</option>
              {modes.map((mode) => (
                <option key={mode} value={mode}>
                  {modeLabel(mode, t)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("stats.filterAssistance")}</span>
            <select
              value={filter.assistanceType}
              onChange={(event) =>
                setFilter((current) => ({
                  ...current,
                  assistanceType: event.target.value,
                }))
              }
            >
              <option value="all">{t("common.all")}</option>
              <option value="self">{t("stats.filterSelf")}</option>
              <option value="hint">{t("stats.filterHint")}</option>
              <option value="ai">{t("stats.filterAI")}</option>
              <option value="unknown">{t("stats.filterUnknown")}</option>
            </select>
          </label>
        </div>
      </section>

      {games.length === 0 ? (
        <EmptyState title={t("stats.noGames")} body={t("stats.noHistory")} />
      ) : (
        <div className="stats-detail-grid">
          <section className="card distribution-card">
            <div className="section-heading">
              <div>
                <h2>{t("stats.distribution")}</h2>
              </div>
              <span className="badge badge-primary">
                {t("stats.wins")}: {stats.wins}
              </span>
            </div>
            <div className="distribution">
              {stats.distribution.map((count, index) => (
                <div className="distribution-row" key={index}>
                  <span className="distribution-label">{index + 1}</span>
                  <div className="distribution-track">
                    <div
                      className="distribution-bar"
                      style={{
                        width: `${Math.max(4, (count / maxDistribution) * 100)}%`,
                      }}
                    />
                  </div>
                  <span className="distribution-count">{count}</span>
                </div>
              ))}
            </div>
            <p className="muted small distribution-note">
              {t("stats.averageWins")}{" "}
              {t("stats.assistedGames", { n: stats.assisted })}
            </p>
          </section>

          <section className="card history-card">
            <div className="section-heading">
              <div>
                <h2>{t("stats.history")}</h2>
              </div>
              <span className="muted small">
                {t(
                  pluralKey(locale, filtered.length, {
                    one: "stats.showingOne",
                    few: "stats.showingFew",
                    many: "stats.showingMany",
                  }),
                  { n: filtered.length },
                )}
              </span>
            </div>
            {filtered.length === 0 ? (
              <EmptyState title={t("stats.noHistory")} />
            ) : (
              <>
                <ul className="history-list">
                  {filtered.slice(0, HISTORY_PREVIEW).map(renderRecord)}
                </ul>
                {filtered.length > HISTORY_PREVIEW ? (
                  <button
                    type="button"
                    className="button button-secondary history-more"
                    onClick={() => setHistoryOpen(true)}
                  >
                    {t("stats.historyMore", {
                      n: filtered.length - HISTORY_PREVIEW,
                    })}
                    <Icon name="chevron-down" size={15} />
                  </button>
                ) : null}
              </>
            )}
          </section>
        </div>
      )}
      {historyOpen ? (
        <Modal
          title={t("stats.historyAllTitle")}
          closeLabel={t("common.close")}
          onClose={() => setHistoryOpen(false)}
        >
          <ul className="history-list history-list-modal">
            {filtered.slice(HISTORY_PREVIEW).map(renderRecord)}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}
