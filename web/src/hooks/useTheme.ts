import { useEffect } from "react";
import type { ThemeMode } from "../types";

export function useTheme(theme: ThemeMode): void {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        const token = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
        meta.setAttribute("content", token || (resolved === "dark" ? "#14140f" : "#f6f2e9"));
      }
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
}
