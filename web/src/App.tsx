import { useEffect } from "react";
import { useApp } from "./context/AppContext";
import { DemoScene } from "./screens/DemoScene";
import { GameScreen } from "./screens/GameScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { LabScreen } from "./screens/LabScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { StatsScreen } from "./screens/StatsScreen";
import { AssistantScreen } from "./screens/AssistantScreen";
import { Toast } from "./components/Toast";
import { SiteFooter } from "./components/SiteFooter";
import { Icon, type IconName } from "./components/Icon";
import { StreakChip } from "./components/StreakChip";
import { useDocumentMeta } from "./hooks/useDocumentMeta";
import { useScrollReveal } from "./hooks/useScrollReveal";
import type { Route } from "./hooks/useHashRoute";

const NAV: {
  route: Route;
  icon: IconName;
  labelKey: "nav.home" | "nav.stats" | "nav.lab" | "nav.assistant";
}[] = [
  { route: "home", icon: "home", labelKey: "nav.home" },
  { route: "assistant", icon: "spark", labelKey: "nav.assistant" },
  { route: "lab", icon: "lab", labelKey: "nav.lab" },
  { route: "stats", icon: "chart", labelKey: "nav.stats" },
];

export default function App() {
  const {
    t,
    locale,
    route,
    navigate,
    online,
    toastState,
    dismissToast,
    canInstall,
    install,
    updateReady,
    applyUpdate,
    active,
    activityReady,
  } = useApp();

  useScrollReveal(route);
  useDocumentMeta(locale);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [route]);

  const immersive = route === "demo";
  // Resume belongs to the play surface.  Keeping the floating button off the
  // other screens avoids covering their own bottom-aligned actions on phones.
  const showContinue = Boolean(active && !active.finished && route === "home");

  let screen;
  switch (route) {
    case "game":
      screen = <GameScreen />;
      break;
    case "stats":
      screen = <StatsScreen />;
      break;
    case "lab":
      screen = <LabScreen />;
      break;
    case "settings":
      screen = <SettingsScreen />;
      break;
    case "demo":
      screen = <DemoScene />;
      break;
    case "assistant":
      screen = <AssistantScreen />;
      break;
    default:
      screen = <HomeScreen />;
  }

  return (
    <div
      className={`app ${immersive ? "app-immersive" : ""} ${showContinue ? "has-continue" : ""}`.trim()}
    >
      {!immersive ? (
        <header className="topbar">
          <div className="topbar-inner">
            <button
              type="button"
              className="brand"
              onClick={() => navigate("home")}
            >
              <img
                className="brand-logo"
                src="/icons/logo.svg"
                alt=""
                width="32"
                height="32"
              />
              <span className="brand-name">
                Wordle<span>AI</span>
              </span>
            </button>

            <nav className="top-nav" aria-label="Main navigation">
              {NAV.map((item) => (
                <button
                  key={item.route}
                  type="button"
                  className={`top-nav-link ${route === item.route ? "active" : ""}`}
                  onClick={() => navigate(item.route)}
                  aria-current={route === item.route ? "page" : undefined}
                >
                  <Icon name={item.icon} size={17} />
                  <span>{t(item.labelKey)}</span>
                </button>
              ))}
            </nav>

            <div className="topbar-actions">
              {activityReady ? <StreakChip /> : null}
              <button
                type="button"
                className={`icon-button topbar-settings ${route === "settings" ? "active" : ""}`.trim()}
                onClick={() => navigate("settings")}
                aria-label={t("nav.settings")}
                title={t("nav.settings")}
                aria-current={route === "settings" ? "page" : undefined}
              >
                <Icon name="settings" size={19} />
              </button>
              {canInstall ? (
                <button
                  type="button"
                  className="button button-secondary button-small install-button"
                  aria-label={t("install.action")}
                  onClick={() => void install()}
                >
                  <Icon name="install" size={16} />
                  <span>{t("install.action")}</span>
                </button>
              ) : null}
            </div>
          </div>
        </header>
      ) : null}

      {!immersive && !online ? (
        <div className="offline-banner" role="status">
          <Icon name="info" size={16} />
          <strong>{t("pwa.offlineTitle")}</strong>
          <span>{t("pwa.offlineBody")}</span>
        </div>
      ) : null}

      {!immersive && updateReady ? (
        <div className="update-banner" role="status">
          <span>{t("pwa.updateBody")}</span>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={applyUpdate}
          >
            {t("pwa.updateAction")}
          </button>
        </div>
      ) : null}

      <main
        id="main"
        className={`app-main ${immersive ? "demo-main" : ""}`.trim()}
      >
        {screen}
      </main>

      {!immersive ? <SiteFooter /> : null}

      {!immersive ? (
        <nav className="bottom-nav" aria-label="Main navigation">
          {NAV.map((item) => (
            <button
              key={item.route}
              type="button"
              className={`bottom-nav-link ${route === item.route ? "active" : ""}`}
              onClick={() => navigate(item.route)}
              aria-current={route === item.route ? "page" : undefined}
            >
              <span className="bottom-nav-icon" aria-hidden="true">
                <Icon name={item.icon} size={21} />
              </span>
              <span>{t(item.labelKey)}</span>
            </button>
          ))}
        </nav>
      ) : null}

      {showContinue && active ? (
        <button
          type="button"
          className="floating-continue"
          onClick={() => navigate("game")}
        >
          <span className="floating-continue-icon" aria-hidden="true">
            <Icon name="play" size={14} />
          </span>
          <span>
            <strong>{t("home.continue")}</strong>
            <small>{active.config.replace(/_/g, " ")}</small>
          </span>
        </button>
      ) : null}

      {toastState ? <Toast toast={toastState} onClose={dismissToast} /> : null}
    </div>
  );
}
