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
import { Icon, type IconName } from "./components/Icon";
import type { Route } from "./hooks/useHashRoute";

const NAV: {
  route: Route;
  icon: IconName;
  labelKey: "nav.home" | "nav.stats" | "nav.lab" | "nav.settings" | "nav.assistant";
}[] = [
  { route: "home", icon: "home", labelKey: "nav.home" },
  { route: "assistant", icon: "spark", labelKey: "nav.assistant" },
  { route: "stats", icon: "chart", labelKey: "nav.stats" },
  { route: "lab", icon: "lab", labelKey: "nav.lab" },
  { route: "settings", icon: "settings", labelKey: "nav.settings" },
];

export default function App() {
  const {
    t,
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
    streak,
    activityReady,
  } = useApp();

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
    <div className={`app ${immersive ? "app-immersive" : ""}`.trim()}>
      {!immersive ? (
        <header className="topbar">
          <div className="topbar-inner">
            <button type="button" className="brand" onClick={() => navigate("home")}>
              <span className="brand-mark" aria-hidden="true">
                <span className="brand-tile brand-tile-green">W</span>
                <span className="brand-tile brand-tile-yellow">A</span>
              </span>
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
              {activityReady ? (
                <button
                  type="button"
                  className={`streak-chip ${streak.current > 0 ? "is-active" : ""}`}
                  onClick={() => navigate("stats")}
                  aria-label={t("home.streakChip", { n: streak.current })}
                  title={t("home.streakChipTitle", { current: streak.current, max: streak.max })}
                >
                  <span className="streak-chip-icon" aria-hidden="true">
                    <Icon name="flame" size={17} />
                  </span>
                  <span className="streak-chip-value">{streak.current}</span>
                  <span className="streak-chip-label">{t("home.streakShort")}</span>
                </button>
              ) : null}
              {canInstall ? (
                <button
                  type="button"
                  className="button button-secondary button-small install-button"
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
          <button type="button" className="button button-secondary button-small" onClick={applyUpdate}>
            {t("pwa.updateAction")}
          </button>
        </div>
      ) : null}

      <main id="main" className={`app-main ${immersive ? "demo-main" : ""}`.trim()}>
        {screen}
      </main>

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
