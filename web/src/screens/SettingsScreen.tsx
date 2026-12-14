import { useRef, useState } from "react";
import { useApp } from "../context/AppContext";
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
          <p className="eyebrow">WordleAI</p>
          <h1>{t("settings.title")}</h1>
          <p className="muted">{t("settings.dataBody")}</p>
        </div>
      </header>

      {gamesError ? (
        <ErrorBox message={gamesError} actionLabel={t("common.retry")} onAction={reloadGames} />
      ) : null}

      <div className="settings-grid">
        <section className="card settings-card settings-card-appearance">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="sliders" size={19} />
            </span>
            <div>
              <p className="eyebrow">{t("settings.theme")}</p>
              <h2>{t("settings.appearance")}</h2>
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

        <section className="card settings-card settings-card-install">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="install" size={19} />
            </span>
            <div>
              <p className="eyebrow">PWA</p>
              <h2>{t("settings.install")}</h2>
            </div>
          </div>
          {installed ? (
            <p className="badge badge-success">{t("settings.installed")}</p>
          ) : canInstall ? (
            <button type="button" className="button button-primary" onClick={() => void install()}>
              <Icon name="install" size={15} />
              {t("settings.install")}
            </button>
          ) : (
            <p className="muted">{t("settings.installUnavailable")}</p>
          )}
        </section>

        <section className="card settings-card settings-card-data">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="layers" size={19} />
            </span>
            <div>
              <p className="eyebrow">{t("settings.dataEyebrow")}</p>
              <h2>{t("settings.data")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.dataBody")}</p>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={exportData}>
              <Icon name="download" size={15} />
              {t("settings.exportData")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="upload" size={15} />
              {t("settings.importData")}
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
          <p className="muted small">{t("settings.importHelp")}</p>
          <p className="muted small">{t("settings.sessionNote")}</p>
        </section>

        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="info" size={19} />
            </span>
            <div>
              <p className="eyebrow">{t("common.offline")}</p>
              <h2>{t("settings.offlineTitle")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.offlineBody")}</p>
        </section>

        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="lock" size={19} />
            </span>
            <div>
              <p className="eyebrow">{t("settings.privacyEyebrow")}</p>
              <h2>{t("settings.privacy")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.privacyBody")}</p>
        </section>

        <section className="card settings-card">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="grid" size={19} />
            </span>
            <div>
              <p className="eyebrow">{t("settings.licensesEyebrow")}</p>
              <h2>{t("settings.licenses")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.licensesBody")}</p>
        </section>

        <section className="card settings-card about-card">
          <div className="settings-card-head">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="spark" size={19} />
            </span>
            <div>
              <p className="eyebrow">WordleAI</p>
              <h2>{t("settings.about")}</h2>
            </div>
          </div>
          <p className="muted">{t("settings.version", { version: "1.0.0" })}</p>
          <p className="muted small">{t("tagline")}</p>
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
        </Modal>
      ) : null}
    </div>
  );
}
