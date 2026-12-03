import { useEffect } from "react";
import { useApp } from "./context/AppContext";
import { DailyScreen } from "./screens/DailyScreen";
import { GameScreen } from "./screens/GameScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { LabScreen } from "./screens/LabScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { StatsScreen } from "./screens/StatsScreen";
import { Toast } from "./components/Toast";
import type { Route } from "./hooks/useHashRoute";

const NAV: { route: Route; icon: string; labelKey: "nav.home" | "nav.daily" | "nav.stats" | "nav.lab" | "nav.settings" }[] = [
  { route: "home", icon: "⌂", labelKey: "nav.home" },
  { route: "daily", icon: "◷", labelKey: "nav.daily" },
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
  } = useApp();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [route]);

  let screen;
  switch (route) {
    case "game":
      screen = <GameScreen />;
      break;
    case "daily":
      screen = <DailyScreen />;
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
    default:
      screen = <HomeScreen />;
  }

  return (
    <div className="app">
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
        {canInstall ? (
          <button
            type="button"
            className="button button-secondary button-small install-button"
            onClick={() => void install()}
          >
            {t("install.action")}
          </button>
        ) : null}
      </header>

      {!online ? (
        <div className="offline-banner" role="status">
          <strong>{t("pwa.offlineTitle")}</strong>
          <span>{t("pwa.offlineBody")}</span>
        </div>
      ) : null}

      {updateReady ? (
        <div className="update-banner" role="status">
          <span>{t("pwa.updateBody")}</span>
          <button type="button" className="button button-secondary button-small" onClick={applyUpdate}>
            {t("pwa.updateAction")}
          </button>
        </div>
      ) : null}

      <main className="app-main">{screen}</main>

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

      {toastState ? <Toast toast={toastState} onClose={dismissToast} /> : null}
    </div>
  );
}
