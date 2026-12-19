/* Apply the saved or system theme before first paint, so there is no flash. */
(function () {
  try {
    var saved = localStorage.getItem("wordleai.research.theme");
    var dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = saved || (dark ? "dark" : "light");
  } catch (e) {
    document.documentElement.dataset.theme = "light";
  }
})();
