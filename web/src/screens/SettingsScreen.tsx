import { useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { APP_VERSION } from "../lib/appMeta";
import { RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";
import { buildExport, parseExport } from "../lib/records";
import { Modal } from "../components/Modal";
import { ErrorBox } from "../components/Feedback";
import { Icon } from "../components/Icon";
import type { Locale, ThemeMode } from "../types";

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

export function SettingsScreen() {
  const {
    t,
    theme,
    setTheme,
    locale,
    setLocale,
    games,
    gamesError,
    reloadGames,
    importRecords,
    clearAllGames,
    activityDays,
    toast,
    canInstall,
    installed,
    install,
  } = useApp();
  const [clearOpen, setClearOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const exportData = () => {
    const date = new Date().toISOString().slice(0, 10);
    downloadJson(`wordleai-stats-${date}.json`, buildExport(games, activityDays));
  };

  const importData = async (file: File) => {
    try {
      const parsed = parseExport(JSON.parse(await file.text()));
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
      toast(t("error.storage"), "error");
    }
  };

  return (
    <div className="screen settings-screen">
      <header className="page-header">
        <div>
          <h1>{t("settings.title")}</h1>
        </div>
      </header>

      {gamesError ? (
        <ErrorBox message={gamesError} actionLabel={t("common.retry")} onAction={reloadGames} />
      ) : null}

      <div className="settings-stack">
        <section className="card settings-card settings-card-appearance" aria-labelledby="settings-appearance-title">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="sliders" size={19} />
            </span>
            <div>
              <h2 id="settings-appearance-title">{t("settings.appearance")}</h2>
            </div>
          </div>
          <div className="settings-row">
            <span>{t("settings.theme")}</span>
            <div className="pill-row">
              {(["system", "light", "dark"] as ThemeMode[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`pill ${theme === value ? "selected" : ""}`}
                  onClick={() => setTheme(value)}
                  aria-pressed={theme === value}
                >
                  {value === "system"
                    ? t("settings.system")
                    : value === "light"
                      ? t("settings.light")
                      : t("settings.dark")}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>{t("settings.language")}</span>
            <div className="pill-row">
              {(["ru", "en"] as Locale[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`pill ${locale === value ? "selected" : ""}`}
                  onClick={() => setLocale(value)}
                  aria-pressed={locale === value}
                >
                  {value === "ru" ? "Русский" : "English"}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="card settings-card settings-card-data" aria-labelledby="settings-data-title">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="layers" size={19} />
            </span>
            <div>
              <h2 id="settings-data-title">{t("settings.data")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.dataBody")}</p>

          <div className="settings-data-actions">
            <button type="button" className="button button-secondary" onClick={exportData}>
              <Icon name="download" size={15} />
              {t("settings.exportData")}
            </button>

            <div className="settings-import-group">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="upload" size={15} />
                {t("settings.importData")}
              </button>
              <p className="muted small">{t("settings.importHelp")}</p>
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
          </div>

          <div className="settings-danger-zone">
            <p className="eyebrow">{t("settings.dangerTitle")}</p>
            <button
              type="button"
              className="button button-danger"
              onClick={() => setClearOpen(true)}
              disabled={games.length === 0 && activityDays.length === 0}
            >
              <Icon name="trash" size={15} />
              {t("settings.clearData")}
            </button>
          </div>
        </section>

        <section className="card settings-card settings-card-app" aria-labelledby="settings-app-title">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="install" size={19} />
            </span>
            <div>
              <h2 id="settings-app-title">{t("settings.appTitle")}</h2>
            </div>
          </div>

          <div className="settings-app-meta">
            <span className="muted">{t("settings.version", { version: APP_VERSION })}</span>
            <div className="settings-links">
              <a
                href={SOURCE_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="settings-link"
              >
                {t("settings.githubLink")}
                <Icon name="arrow-up-right" size={14} />
              </a>
              <a
                href={RESEARCH_SITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="settings-link"
              >
                {t("settings.researchLink")}
                <Icon name="arrow-up-right" size={14} />
              </a>
            </div>
          </div>

          <div className="settings-pwa-block">
            {installed ? (
              <p className="badge badge-success">{t("settings.installed")}</p>
            ) : canInstall ? (
              <button type="button" className="button button-primary" onClick={() => void install()}>
                <Icon name="install" size={15} />
                {t("settings.install")}
              </button>
            ) : (
              <p className="muted small">{t("settings.installUnavailable")}</p>
            )}
            <p className="muted small">{t("settings.offlineStatus")}</p>
          </div>
        </section>

        <section className="settings-help" aria-labelledby="settings-help-title">
          <h2 className="settings-help-heading" id="settings-help-title">
            {t("settings.helpTitle")}
          </h2>
          <details className="settings-privacy">
            <summary>
              <strong>{t("settings.privacy")}:</strong> {t("settings.privacySummary")}
            </summary>
            <p className="muted small">{t("settings.privacyBody")}</p>
          </details>
        </section>
      </div>

      {clearOpen ? (
        <Modal
          title={t("settings.clearData")}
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
          <p className="muted small">{t("settings.clearConfirm")}</p>
        </Modal>
      ) : null}
    </div>
  );
}
