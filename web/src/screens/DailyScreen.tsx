import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { languageName } from "../lib/format";
import { formatDailyDate } from "../lib/stats";
import type { DailyHistoryEntry } from "../types";
import { EmptyState, ErrorBox, Loading } from "../components/Feedback";

export function DailyScreen() {
  const {
    t,
    locale,
    catalog,
    dailyLanguage,
    setDailyLanguage,
    setActiveGame,
    navigate,
  } = useApp();
  const [entries, setEntries] = useState<DailyHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .dailyHistory(dailyLanguage, 30)
      .then((history) => {
        if (!cancelled) {
          setEntries(history.entries);
          setError(null);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorMessage(caught, t));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dailyLanguage, t]);

  const today = new Date().toISOString().slice(0, 10);
  const todayEntry = entries.find((entry) => entry.daily_date === today) ?? null;

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const state = await api.startDaily(dailyLanguage);
      setActiveGame({
        sessionId: state.session_id,
        sessionToken: state.session_token ?? "",
        kind: "daily",
        config: state.config.name,
        language: state.config.language,
        dailyDate: state.daily_date,
      });
      navigate("game");
    } catch (caught) {
      setError(errorMessage(caught, t));
    } finally {
      setStarting(false);
    }
  };

  const openEntry = (entry: DailyHistoryEntry) => {
    setActiveGame({
      sessionId: entry.session_id,
      sessionToken: entry.session_token,
      kind: "daily",
      config: entry.config.name,
      language: entry.config.language,
      dailyDate: entry.daily_date,
    });
    navigate("game");
  };

  return (
    <div className="screen daily-screen">
      <header className="page-header">
        <div>
          <p className="eyebrow">Daily</p>
          <h1>{t("daily.title")}</h1>
          <p className="muted">{t("daily.subtitle")}</p>
        </div>
      </header>

      {catalog ? (
        <div className="daily-language-row">
          {catalog.daily_languages.map((language) => (
            <button
              key={language}
              type="button"
              className={`pill ${dailyLanguage === language ? "selected" : ""}`}
              onClick={() => setDailyLanguage(language)}
              aria-pressed={dailyLanguage === language}
            >
              {languageName(language, locale)}
            </button>
          ))}
        </div>
      ) : null}

      <section className="card daily-today-card">
        <div>
          <p className="eyebrow">{t("daily.today")}</p>
          <h2>{formatDailyDate(today, locale)}</h2>
          {todayEntry ? (
            <div className="daily-status">
              <span
                className={`badge ${
                  todayEntry.status === "won"
                    ? "badge-success"
                    : todayEntry.status === "lost"
                      ? "badge-danger"
                      : "badge-neutral"
                }`}
              >
                {todayEntry.status === "won"
                  ? t("common.won")
                  : todayEntry.status === "lost"
                    ? t("common.lost")
                    : t("common.inProgress")}
              </span>
              {todayEntry.assisted ? (
                <span className="badge badge-assisted">{t("common.assisted")}</span>
              ) : null}
              <span className="muted small">
                {t("common.attemptsShort", { n: todayEntry.attempts_used })}
              </span>
            </div>
          ) : (
            <p className="muted">{t("daily.statsNote")}</p>
          )}
        </div>
        <button
          type="button"
          className="button button-primary"
          onClick={() => void start()}
          disabled={starting}
        >
          {starting
            ? t("common.loading")
            : todayEntry
              ? t("daily.resume")
              : t("daily.start")}
        </button>
      </section>

      {error ? <ErrorBox message={error} /> : null}
      {loading ? <Loading label={t("common.loading")} /> : null}

      <section className="card">
        <h2>{t("daily.history")}</h2>
        {entries.length === 0 && !loading ? (
          <EmptyState title={t("daily.noHistory")} />
        ) : (
          <ul className="daily-history">
            {entries.map((entry) => (
              <li key={entry.session_id}>
                <button type="button" className="daily-history-row" onClick={() => openEntry(entry)}>
                  <span className="daily-history-date">
                    {formatDailyDate(entry.daily_date, locale)}
                  </span>
                  <span
                    className={`badge ${
                      entry.status === "won"
                        ? "badge-success"
                        : entry.status === "lost"
                          ? "badge-danger"
                          : "badge-neutral"
                    }`}
                  >
                    {entry.status === "won"
                      ? t("common.won")
                      : entry.status === "lost"
                        ? t("common.lost")
                        : t("common.inProgress")}
                  </span>
                  <span className="muted small">
                    {t("common.attemptsShort", { n: entry.attempts_used })}
                  </span>
                  {entry.assisted ? (
                    <span className="badge badge-assisted">{t("common.assisted")}</span>
                  ) : null}
                  {entry.answer ? <span className="daily-history-answer">{entry.answer}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">{t("daily.statsNote")}</p>
      </section>
    </div>
  );
}
