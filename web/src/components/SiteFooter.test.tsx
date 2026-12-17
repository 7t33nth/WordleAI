import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
import { translate } from "../i18n";
import type { Locale } from "../types";

const mockApp = vi.hoisted(() => ({
  locale: "en" as Locale,
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
}));

vi.mock("../context/AppContext", () => ({ useApp: () => mockApp }));

import { SiteFooter } from "./SiteFooter";
import { APP_VERSION } from "../lib/appMeta";
import { LICENSE_URL, RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";

beforeEach(() => {
  mockApp.locale = "en";
  mockApp.t = (key, params) => translate("en", key as never, params);
});

describe("SiteFooter", () => {
  it("exposes the version, license note, and safe canonical external links in English", () => {
    expect(APP_VERSION).toBe(pkg.version);

    render(<SiteFooter />);
    const footer = screen.getByRole("contentinfo", { name: "Site footer" });

    expect(within(footer).getByText("WordleAI")).toBeInTheDocument();
    expect(within(footer).getByText(`Version ${pkg.version}`)).toBeInTheDocument();
    expect(
      within(footer).getByText("Code under MIT; dictionaries are licensed separately."),
    ).toBeInTheDocument();

    const nav = within(footer).getByRole("navigation", { name: "Project links" });
    const links = within(nav).getAllByRole("link");
    expect(links).toHaveLength(3);

    const expected = [
      { href: SOURCE_REPO_URL, label: "GitHub" },
      { href: RESEARCH_SITE_URL, label: "Research site" },
      { href: LICENSE_URL, label: "Licenses" },
    ];
    expected.forEach(({ href, label }, index) => {
      const link = links[index];
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAccessibleName(`${label} (opens in a new tab)`);
    });

    expect(footer.textContent).not.toMatch(/TODO|TBD|placeholder/i);
  });

  it("localizes the footer in Russian", () => {
    mockApp.locale = "ru";
    mockApp.t = (key, params) => translate("ru", key as never, params);

    render(<SiteFooter />);
    const footer = screen.getByRole("contentinfo", { name: "Подвал сайта" });

    expect(within(footer).getByText(`Версия ${pkg.version}`)).toBeInTheDocument();
    expect(
      within(footer).getByText("Код распространяется по MIT; словари лицензируются отдельно."),
    ).toBeInTheDocument();

    const nav = within(footer).getByRole("navigation", { name: "Ссылки проекта" });
    expect(within(nav).getByRole("link", { name: "GitHub (открывается в новой вкладке)" })).toHaveAttribute(
      "href",
      SOURCE_REPO_URL,
    );
    expect(
      within(nav).getByRole("link", { name: "Сайт исследования (открывается в новой вкладке)" }),
    ).toHaveAttribute("href", RESEARCH_SITE_URL);
    expect(within(nav).getByRole("link", { name: "Лицензии (открывается в новой вкладке)" })).toHaveAttribute(
      "href",
      LICENSE_URL,
    );
  });
});
