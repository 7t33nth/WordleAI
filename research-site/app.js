// Static-only enhancements: no analytics, no network requests, no backend.
// The page reads fully with JavaScript disabled.
(function () {
  "use strict";

  var root = document.documentElement;
  root.classList.add("js");

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Theme toggle (remembered on this origin only).
  var toggle = document.getElementById("theme-toggle");
  if (toggle) {
    toggle.addEventListener("click", function () {
      var next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try {
        localStorage.setItem("wordleai.research.theme", next);
      } catch (e) {
        /* storage may be blocked; the theme still changes for this visit */
      }
    });
  }

  // Hero tiles flip once the page has painted.
  window.requestAnimationFrame(function () {
    window.setTimeout(function () {
      root.classList.add("tiles-on");
    }, reduceMotion ? 0 : 150);
  });

  // Reveal on scroll.
  var revealItems = Array.prototype.slice.call(
    document.querySelectorAll(".reveal, .cells"),
  );

  function showAll() {
    revealItems.forEach(function (item) {
      item.classList.add("is-visible");
    });
  }

  if (reduceMotion || !("IntersectionObserver" in window)) {
    showAll();
  } else {
    var revealObserver = new IntersectionObserver(
      function (entries, observer) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    revealItems.forEach(function (item) {
      revealObserver.observe(item);
    });
  }

  // Reading progress and active section in the nav.
  var bar = document.querySelector(".progress i");
  var navLinks = Array.prototype.slice.call(document.querySelectorAll(".section-nav a"));
  var sections = navLinks
    .map(function (link) {
      var id = link.getAttribute("href");
      if (!id || id.charAt(0) !== "#") return null;
      var section = document.getElementById(id.slice(1));
      return section ? { link: link, section: section } : null;
    })
    .filter(Boolean);

  var ticking = false;

  function sync() {
    ticking = false;

    if (bar) {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      bar.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
    }

    if (!sections.length) return;
    var active = null;
    sections.forEach(function (item) {
      if (item.section.getBoundingClientRect().top <= 140) active = item;
    });
    var atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    if (atBottom) active = sections[sections.length - 1];

    sections.forEach(function (item) {
      var isActive = item === active;
      item.link.classList.toggle("active", isActive);
      if (isActive) item.link.setAttribute("aria-current", "true");
      else item.link.removeAttribute("aria-current");
    });
  }

  function request() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(sync);
  }

  window.addEventListener("scroll", request, { passive: true });
  window.addEventListener("resize", request);
  sync();
})();
