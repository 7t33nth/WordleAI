import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, ApiError } from "../lib/api";
import {
  activitySeedDays,
  addActivityDay,
  computeGameStreak,
  deriveActivityDaysFromGames,
  mergeActivityDays,
  type GameStreak,
} from "../lib/activity";
import {
  clearAllLocalData,
  getAllActivityDays,
  getAllGames,
  putActivityDay,
  putActivityDays,
  putGame,
  putGamesWithActivityDays,
} from "../lib/db";
import { errorMessage } from "../lib/errors";
import {
  localDateKey,
  millisecondsUntilNextLocalMidnight,
} from "../lib/localDate";
import { isCompletedActiveGame } from "../lib/records";
import { translate, type TranslationKey } from "../i18n";
import {
  clearActive,
  loadActive,
  loadSettings,
  saveActive,
  saveSettings,
  type LocalSettings,
} from "../lib/storage";
import type {
  ActiveGame,
  BCStatus,
  Catalog,
  GameRecord,
  Locale,
  ThemeMode,
} from "../types";
import { useHashRoute, type Route } from "../hooks/useHashRoute";
import { useInstallPrompt } from "../hooks/useInstallPrompt";
import { useOnline } from "../hooks/useOnline";
import { useTheme } from "../hooks/useTheme";

interface Toast {
  message: string;
  kind: "info" | "error";
}

interface AppContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  route: Route;
  navigate: (route: Route) => void;
  active: ActiveGame | null;
  setActiveGame: (active: ActiveGame | null) => void;
  online: boolean;
  catalog: Catalog | null;
  catalogError: string | null;
  reloadCatalog: () => void;
  bcStatus: BCStatus | null;
  bcError: string | null;
  reloadBC: () => void;
  games: GameRecord[];
  gamesReady: boolean;
  gamesError: string | null;
  reloadGames: () => void;
  addGame: (record: GameRecord) => Promise<void>;
  importRecords: (
    records: GameRecord[],
    activityDays?: readonly string[],
  ) => Promise<number>;
  clearAllGames: () => Promise<void>;
  activityDays: string[];
  activityReady: boolean;
  streak: GameStreak;
  recordActivity: (date?: Date) => Promise<boolean>;
  toast: (message: string, kind?: "info" | "error") => void;
  toastState: Toast | null;
  dismissToast: () => void;
  canInstall: boolean;
  installed: boolean;
  install: () => Promise<boolean>;
  updateReady: boolean;
  applyUpdate: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<LocalSettings>(loadSettings);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogNonce, setCatalogNonce] = useState(0);
  const [bcStatus, setBcStatus] = useState<BCStatus | null>(null);
  const [bcError, setBcError] = useState<string | null>(null);
  const [bcNonce, setBcNonce] = useState(0);
  const localeRef = useRef<Locale>("en");
  // Bumped by "clear all data": a load that started earlier must not bring the
  // cleared games and days back into the session.
  const dataEpoch = useRef(0);
  const [games, setGames] = useState<GameRecord[]>([]);
  const [gamesReady, setGamesReady] = useState(false);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [gamesNonce, setGamesNonce] = useState(0);
  const [activityDays, setActivityDays] = useState<string[]>([]);
  const [activityReady, setActivityReady] = useState(false);
  const [todayKey, setTodayKey] = useState(localDateKey);
  const [toastState, setToastState] = useState<Toast | null>(null);
  const [active, setActiveState] = useState<ActiveGame | null>(loadActive);
  const [updateReady, setUpdateReady] = useState(false);
  const reloadAfterUpdate = useRef(false);
  const online = useOnline();
  const { route, navigate } = useHashRoute();
  const { canInstall, installed, install } = useInstallPrompt();
  useTheme(settings.theme);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Load completed games and activity days together.  Databases created by
  // older releases only have the games store; the streak is seeded from the
  // local date of each completed game exactly once, while an existing
  // activity history is never re-derived (time zones can change the date).
  useEffect(() => {
    let cancelled = false;
    const epoch = dataEpoch.current;
    setGamesReady(false);
    setActivityReady(false);
    setGamesError(null);
    getAllGames()
      .then(async (loaded) => {
        let days: string[] = [];
        try {
          days = await getAllActivityDays();
        } catch {
          days = [];
        }
        const seed = activitySeedDays(days, loaded);
        if (seed) {
          try {
            await putActivityDays(seed);
          } catch {
            /* Keep the derived streak available for this session. */
          }
          days = seed;
        }
        if (!cancelled && epoch === dataEpoch.current) {
          // A game or activity day recorded while this first load was still
          // running must survive: merge instead of overwriting.
          setGames((current) => {
            const byId = new Map(loaded.map((game) => [game.id, game]));
            for (const game of current) byId.set(game.id, game);
            return [...byId.values()].sort((a, b) =>
              b.finishedAt.localeCompare(a.finishedAt),
            );
          });
          setActivityDays((current) => mergeActivityDays(current, days));
        }
      })
      .catch(() => {
        if (!cancelled)
          setGamesError(translate(localeRef.current, "error.storage"));
      })
      .finally(() => {
        if (!cancelled) {
          setGamesReady(true);
          setActivityReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [gamesNonce]);

  // Keep the local day (and therefore the current streak) correct across
  // midnight, tab focus and a time-zone change while the app stays open.
  useEffect(() => {
    let timer = 0;
    const refresh = () => setTodayKey(localDateKey());
    const schedule = () => {
      refresh();
      timer = window.setTimeout(schedule, millisecondsUntilNextLocalMidnight());
    };
    schedule();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
      return;
    if (!import.meta.env.PROD) return;

    let cancelled = false;
    const onControllerChange = () => {
      if (reloadAfterUpdate.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange,
    );

    const watch = (registration: ServiceWorkerRegistration) => {
      if (registration.waiting && navigator.serviceWorker.controller)
        setUpdateReady(true);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (
            installing.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            setUpdateReady(true);
          }
        });
      });
    };

    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        if (cancelled) return;
        watch(registration);
        void registration.update().catch(() => {
          /* Updates are best-effort; the cached shell still works. */
        });
      })
      .catch(() => {
        /* The app still works online if service worker registration is blocked. */
      });

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange,
      );
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setCatalogError(null);
    api
      .catalog()
      .then((value) => {
        if (!cancelled) setCatalog(value);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCatalogError(
            error instanceof Error
              ? error.message
              : "Could not load the catalog.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [catalogNonce]);

  // BC status is fetched independently so a slow first model verification never
  // blocks the catalog or the playable UI.
  useEffect(() => {
    let cancelled = false;
    setBcError(null);
    api
      .bcStatus()
      .then((value) => {
        if (!cancelled) setBcStatus(value);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setBcError(
            errorMessage(error, (key, params) =>
              translate(localeRef.current, key, params),
            ),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [bcNonce]);

  // Keep the persisted active session honest: a game finished in another tab (or
  // before a reload) must not leave a stale "Continue" button on the home screen.
  useEffect(() => {
    if (!active || active.finished) return;
    let cancelled = false;
    api
      .getSession(active.sessionId, active.sessionToken)
      .then((state) => {
        if (cancelled || state.status === "in_progress") return;
        setActiveState((current) => {
          if (!current || current.sessionId !== active.sessionId)
            return current;
          const next = { ...current, finished: true };
          saveActive(next);
          return next;
        });
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.code === "unknown_session") {
          // This effect re-runs whenever ``active`` changes, so ``active`` is
          // still the stored session here; side effects stay out of the updater.
          clearActive();
          setActiveState(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  useEffect(() => {
    if (!toastState) return;
    const timer = window.setTimeout(() => setToastState(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toastState]);

  localeRef.current = settings.locale;

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(settings.locale, key, params),
    [settings.locale],
  );

  const setLocale = useCallback((locale: Locale) => {
    setSettings((current) => ({ ...current, locale }));
  }, []);

  const setTheme = useCallback((theme: ThemeMode) => {
    setSettings((current) => ({ ...current, theme }));
  }, []);

  const setActiveGame = useCallback((next: ActiveGame | null) => {
    setActiveState(next);
    if (next) saveActive(next);
    else clearActive();
  }, []);

  const toast = useCallback(
    (message: string, kind: "info" | "error" = "info") => {
      setToastState({ message, kind });
    },
    [],
  );

  const streak = useMemo(
    () => computeGameStreak(activityDays, todayKey),
    [activityDays, todayKey],
  );

  const recordActivity = useCallback(
    async (date: Date = new Date()): Promise<boolean> => {
      const day = localDateKey(date);
      try {
        await putActivityDay(day);
      } catch {
        // The streak only counts days that really reached storage.
        toast(t("toast.activityNotSaved"));
        return false;
      }
      setActivityDays((current) => addActivityDay(current, day));
      setTodayKey(localDateKey());
      return true;
    },
    [t, toast],
  );

  const addGame = useCallback(
    async (record: GameRecord) => {
      try {
        await putGame(record);
        setGames((current) => {
          const next = current.filter((game) => game.id !== record.id);
          next.push(record);
          return next.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
        });
        setGamesError(null);
      } catch {
        const message = t("error.storage");
        setGamesError(message);
        toast(message, "error");
      }
    },
    [t, toast],
  );

  const importRecords = useCallback(
    async (records: GameRecord[], days: readonly string[] = []) => {
      const derived = mergeActivityDays(
        days,
        deriveActivityDaysFromGames(records),
      );
      try {
        // One transaction: the games and their activity days both land or
        // neither does, so a failed import cannot leave days in the streak.
        await putGamesWithActivityDays(records, derived);
      } catch (caught) {
        setGamesError(translate(localeRef.current, "error.storage"));
        throw caught;
      }
      try {
        const [loaded, loadedDays] = await Promise.all([
          getAllGames(),
          getAllActivityDays(),
        ]);
        // Merge, never replace: a game or day recorded while the import was
        // reading must not disappear from this session.
        setGames((current) => {
          const byId = new Map(loaded.map((game) => [game.id, game]));
          for (const game of current) byId.set(game.id, game);
          return [...byId.values()].sort((a, b) =>
            b.finishedAt.localeCompare(a.finishedAt),
          );
        });
        setActivityDays((current) =>
          mergeActivityDays(
            current,
            loadedDays.length > 0 ? loadedDays : derived,
          ),
        );
      } catch {
        setActivityDays((current) => mergeActivityDays(current, derived));
        setGames((current) => {
          const byId = new Map(current.map((game) => [game.id, game]));
          for (const record of records) byId.set(record.id, record);
          return [...byId.values()].sort((a, b) =>
            b.finishedAt.localeCompare(a.finishedAt),
          );
        });
      }
      return records.length;
    },
    [],
  );

  const clearAllGames = useCallback(async () => {
    // A finished session still stored as "active" would be written back to
    // IndexedDB the next time GameScreen restores it.  Detect that case from
    // the completed records (or, if state has not caught up, the store) and
    // drop the active session after clearing.  An unfinished game has no
    // completed record, so it stays resumable.
    let activeIsFinished = isCompletedActiveGame(active, games);
    if (active && !activeIsFinished) {
      try {
        activeIsFinished = isCompletedActiveGame(active, await getAllGames());
      } catch {
        /* If completion cannot be proven, keep the unfinished active game. */
      }
    }
    dataEpoch.current += 1;
    await clearAllLocalData();
    setGames([]);
    setActivityDays([]);
    if (activeIsFinished) setActiveGame(null);
  }, [active, games, setActiveGame]);

  const reloadCatalog = useCallback(
    () => setCatalogNonce((value) => value + 1),
    [],
  );
  const reloadBC = useCallback(() => setBcNonce((value) => value + 1), []);
  const reloadGames = useCallback(
    () => setGamesNonce((value) => value + 1),
    [],
  );
  const applyUpdate = useCallback(() => {
    reloadAfterUpdate.current = true;
    void navigator.serviceWorker
      .getRegistration()
      .then((registration) => {
        if (!registration?.waiting) {
          // The new worker already took over (or was discarded): nothing is
          // waiting any more, so drop the stale prompt.
          reloadAfterUpdate.current = false;
          setUpdateReady(false);
          return;
        }
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      })
      .catch(() => {
        reloadAfterUpdate.current = false;
      });
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      locale: settings.locale,
      setLocale,
      theme: settings.theme,
      setTheme,
      t,
      route,
      navigate,
      active,
      setActiveGame,
      online,
      catalog,
      catalogError,
      reloadCatalog,
      bcStatus,
      bcError,
      reloadBC,
      games,
      gamesReady,
      gamesError,
      reloadGames,
      addGame,
      importRecords,
      clearAllGames,
      activityDays,
      activityReady,
      streak,
      recordActivity,
      toast,
      toastState,
      dismissToast: () => setToastState(null),
      canInstall,
      installed,
      install,
      updateReady,
      applyUpdate,
    }),
    [
      settings.locale,
      settings.theme,
      setLocale,
      setTheme,
      t,
      route,
      navigate,
      active,
      setActiveGame,
      online,
      catalog,
      catalogError,
      reloadCatalog,
      bcStatus,
      bcError,
      reloadBC,
      games,
      gamesReady,
      gamesError,
      reloadGames,
      addGame,
      importRecords,
      clearAllGames,
      activityDays,
      activityReady,
      streak,
      recordActivity,
      toast,
      toastState,
      canInstall,
      installed,
      install,
      updateReady,
      applyUpdate,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProvider");
  return context;
}
