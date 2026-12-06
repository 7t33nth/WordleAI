/* global window, document, localStorage */
/* Apply the stored theme before first paint. Kept as an external file so the
 * production Content-Security-Policy can stay at script-src 'self'. */
(function () {
  try {
    var raw = localStorage.getItem("wordleai.settings.v1");
    var parsed = raw ? JSON.parse(raw) : {};
    var theme = parsed.theme || "system";
    var dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme =
      theme === "system" ? (dark ? "dark" : "light") : theme;
  } catch {
    document.documentElement.dataset.theme = "light";
  }
})();
