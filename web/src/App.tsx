import { useEffect } from "react";
import { useApp } from "./context/AppContext";
import { DemoScene } from "./screens/DemoScene";
import { GameScreen } from "./screens/GameScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { LabScreen } from "./screens/LabScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { StatsScreen } from "./screens/StatsScreen";
import { Toast } from "./components/Toast";
import type { Route } from "./hooks/useHashRoute";

const NAV: {
  route: Route;
  icon: string;
  labelKey: "nav.home" | "nav.stats" | "nav.lab" | "nav.settings";
}[] = [
  { route: "home", icon: "⌂", labelKey: "nav.home" },
  { route: "stats", icon: "▥", labelKey: "nav.stats" },
  { route: "lab", icon: "◈", labelKey: "nav.lab" },
  { route: "settings", icon: "⚙", labelKey: "nav.settings" },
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
  const showContinue = Boolean(active && !active.finished && route !== "game" && !immersive);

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
    default:
      screen = <HomeScreen />;
  }

  return (
    <div className={`app ${immersive ? "app-immersive" : ""}`.trim()}>
      {!immersive ? (
        <header className="topbar">
          <button type="button" className="brand" onClick={() => navigate("home")}>
            <span className="brand-mark" aria-hidden="true">
              W
            </span>
            <span className="brand-name">WordleAI</span>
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
                {t(item.labelKey)}
              </button>
            ))}
          </nav>
          <div className="topbar-actions">
            {activityReady ? (
              <button
                type="button"
                className="streak-chip"
                onClick={() => navigate("stats")}
                aria-label={t("home.streakChip", { n: streak.current })}
                title={t("home.streakChipTitle", { current: streak.current, max: streak.max })}
              >
                <span aria-hidden="true">🔥</span>
                <strong>{streak.current}</strong>
              </button>
            ) : null}
            {canInstall ? (
              <button
                type="button"
                className="button button-secondary button-small install-button"
                onClick={() => void install()}
              >
                {t("install.action")}
              </button>
            ) : null}
          </div>
        </header>
      ) : null}

      {!immersive && !online ? (
        <div className="offline-banner" role="status">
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

      <main className={`app-main ${immersive ? "demo-main" : ""}`.trim()}>{screen}</main>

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
                {item.icon}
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
            ▶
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
