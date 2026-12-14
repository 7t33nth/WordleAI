import { useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { buildExport, parseExport } from "../lib/records";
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
import { Modal } from "../components/Modal";
import { EmptyState, ErrorBox } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { copyText } from "../lib/clipboard";
import type { GameRecord } from "../types";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function recordLabel(
  record: GameRecord,
  locale: "en" | "ru",
  t: ReturnType<typeof useApp>["t"],
): string {
  return `${languageName(record.language, locale)} · ${t("common.letters", {
    n: record.length,
  })} · ${modeLabel(record.mode, t)}`;
}

export function StatsScreen() {
  const {
    t,
    locale,
    games,
    gamesError,
    reloadGames,
    importRecords,
    clearAllGames,
    activityDays,
    streak,
    toast,
  } = useApp();
  const [filter, setFilter] = useState<StatsFilter>(EMPTY_FILTER);
  const [clearOpen, setClearOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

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
      const date = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
      return {
        key,
        label: labels.format(date),
        active: activity.has(key),
        today: key === todayKey,
      };
    }).filter((day): day is NonNullable<typeof day> => day !== null);
  }, [activity, locale, todayKey]);

  const exportData = () => {
    const date = new Date().toISOString().slice(0, 10);
    downloadJson(`wordleai-stats-${date}.json`, buildExport(games, activityDays));
  };

  const importData = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseExport(JSON.parse(text));
      const count = await importRecords(parsed.games, parsed.activityDays);
      toast(t("toast.imported", { n: count }));
    } catch {
      toast(t("stats.importError"), "error");
    }
  };

  const clear = async () => {
    try {
      await clearAllGames();
      setClearOpen(false);
      toast(t("stats.clearDone"));
    } catch {
      toast(t("error.generic"), "error");
    }
  };

  const copy = async (record: GameRecord) => {
    const ok = await copyText(shareText(record, locale));
    if (ok) {
      setCopiedId(record.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  };

  return (
    <div className="screen stats-screen">
      <header className="page-header">
        <div>
          <p className="eyebrow">WordleAI</p>
          <h1>{t("stats.title")}</h1>
          <p className="muted">{t("stats.subtitle")}</p>
        </div>
        <div className="header-actions">
          <button type="button" className="button button-secondary button-small" onClick={exportData}>
            <Icon name="download" size={15} />
            {t("stats.export")}
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="upload" size={15} />
            {t("stats.import")}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importData(file);
              event.target.value = "";
            }}
          />
        </div>
      </header>

      {gamesError ? (
        <ErrorBox message={gamesError} actionLabel={t("common.retry")} onAction={reloadGames} />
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
            <div className="activity-grid" aria-label={t("stats.recentActivity")}>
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
              {stats.avgAttempts === 0 ? "—" : stats.avgAttempts.toFixed(2)}
            </span>
            <span className="stat-label">{t("stats.avgAttempts")}</span>
          </div>
        </div>
      </div>

      <section className="filters-card card" aria-label={t("stats.filters")}>
        <div className="filters-head">
          <p className="eyebrow">{t("stats.filters")}</p>
          <span className="muted small">{t("stats.showing", { n: filtered.length })}</span>
        </div>
        <div className="field-row">
          <label className="field">
            <span>{t("stats.filterLanguage")}</span>
            <select
              value={filter.language}
              onChange={(event) =>
                setFilter((current) => ({ ...current, language: event.target.value }))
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
                setFilter((current) => ({ ...current, length: event.target.value }))
              }
            >
              <option value="all">{t("common.all")}</option>
              {lengths.map((length) => (
                <option key={length} value={String(length)}>
                  {t("common.letters", { n: length })}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("stats.filterMode")}</span>
            <select
              value={filter.mode}
              onChange={(event) =>
                setFilter((current) => ({ ...current, mode: event.target.value }))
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
        </div>
      </section>

      {games.length === 0 ? (
        <EmptyState title={t("stats.noGames")} body={t("stats.noHistory")} />
      ) : (
        <div className="stats-detail-grid">
          <section className="card distribution-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t("stats.history")}</p>
                <h2>{t("stats.distribution")}</h2>
              </div>
              <span className="badge badge-primary">{t("stats.wins")}: {stats.wins}</span>
            </div>
            <div className="distribution">
              {stats.distribution.map((count, index) => (
                <div className="distribution-row" key={index}>
                  <span className="distribution-label">{index + 1}</span>
                  <div className="distribution-track">
                    <div
                      className="distribution-bar"
                      style={{ width: `${Math.max(4, (count / maxDistribution) * 100)}%` }}
                    />
                  </div>
                  <span className="distribution-count">{count}</span>
                </div>
              ))}
            </div>
            <p className="muted small distribution-note">
              {t("stats.averageWins")} {t("stats.assistedGames", { n: stats.assisted })}
            </p>
          </section>

          <section className="card history-card">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t("stats.games")}</p>
                <h2>{t("stats.history")}</h2>
              </div>
              <span className="muted small">{t("stats.showing", { n: filtered.length })}</span>
            </div>
            {filtered.length === 0 ? (
              <EmptyState title={t("stats.noHistory")} />
            ) : (
              <ul className="history-list">
                {filtered.map((record) => (
                  <li key={record.id} className="history-item">
                    <details>
                      <summary className="history-summary">
                        <span className="history-date">{formatDate(record.finishedAt, locale)}</span>
                        <span className="history-config">{recordLabel(record, locale, t)}</span>
                        <span className="history-badges">
                          <span
                            className={`badge ${record.won ? "badge-success" : "badge-danger"}`}
                          >
                            {record.won
                              ? t("common.attemptsShort", { n: record.attempts })
                              : t("common.lost")}
                          </span>
                          {record.assisted ? (
                            <span className="badge badge-assisted">{t("common.assisted")}</span>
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
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <div className="danger-zone">
        <button
          type="button"
          className="button button-danger"
          onClick={() => setClearOpen(true)}
          disabled={games.length === 0 && activityDays.length === 0}
        >
          <Icon name="trash" size={15} />
          {t("stats.clear")}
        </button>
      </div>

      {clearOpen ? (
        <Modal
          title={t("stats.clear")}
          onClose={() => setClearOpen(false)}
          closeLabel={t("common.close")}
          footer={
            <>
              <button type="button" className="button button-ghost" onClick={() => setClearOpen(false)}>
                {t("common.cancel")}
              </button>
              <button type="button" className="button button-danger" onClick={() => void clear()}>
                {t("common.delete")}
              </button>
            </>
          }
        >
          <p>{t("stats.clearConfirm")}</p>
        </Modal>
      ) : null}
    </div>
  );
}
