import { useEffect } from "react";

// Cards below the fold slide in over the page as they are scrolled to.
// The research screen and the demo are left alone on purpose: they need focus.
const TARGETS =
  ".app-main > .screen:not(.lab-screen) :is(.card, .stat-card, .history-item, .assistant-feedback li)";

export function useScrollReveal(routeKey: string): void {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const seen = new WeakSet<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("rv-in");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );

    const scan = () => {
      const nodes = document.querySelectorAll(TARGETS);
      let order = 0;
      nodes.forEach((node) => {
        if (seen.has(node) || node.closest(".modal-backdrop")) return;
        seen.add(node);
        if (node.getBoundingClientRect().top <= window.innerHeight) return;
        (node as HTMLElement).style.setProperty(
          "--rv-delay",
          `${Math.min(order, 3) * 70}ms`,
        );
        order += 1;
        node.classList.add("rv");
        observer.observe(node);
      });
    };

    scan();
    const main = document.getElementById("main");
    const mutations = main ? new MutationObserver(scan) : null;
    if (main && mutations)
      mutations.observe(main, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations?.disconnect();
    };
  }, [routeKey]);
}
