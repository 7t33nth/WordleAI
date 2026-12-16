import { useCallback, useEffect, useState } from "react";

export type Route = "home" | "game" | "stats" | "lab" | "settings" | "demo" | "assistant";

const ROUTES: Route[] = ["home", "game", "stats", "lab", "settings", "demo", "assistant"];

function parseHash(): Route {
  const value = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  return (ROUTES as string[]).includes(value) ? (value as Route) : "home";
}

export function useHashRoute(): { route: Route; navigate: (route: Route) => void } {
  const [route, setRoute] = useState<Route>(parseHash);

  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const navigate = useCallback((next: Route) => {
    if (parseHash() === next) {
      setRoute(next);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.location.hash = `/${next}`;
  }, []);

  return { route, navigate };
}
