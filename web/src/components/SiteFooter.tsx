import { useApp } from "../context/AppContext";
import { APP_VERSION } from "../lib/appMeta";
import { LICENSE_URL, RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";
import { Icon } from "./Icon";

export function SiteFooter() {
  const { t } = useApp();
  const externalLabel = ` (${t("common.opensInNewTab")})`;

  return (
    <footer className="site-footer" aria-label={t("footer.label")}>
      <div className="site-footer-inner">
        <p className="site-footer-meta">
          <strong>WordleAI</strong>
          <span>{t("settings.version", { version: APP_VERSION })}</span>
          <span className="site-footer-note">{t("footer.licenseNote")}</span>
        </p>
        <nav className="site-footer-links" aria-label={t("footer.linksLabel")}>
          <a href={SOURCE_REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub
            <Icon name="arrow-up-right" size={12} />
            <span className="sr-only">{externalLabel}</span>
          </a>
          <a href={RESEARCH_SITE_URL} target="_blank" rel="noopener noreferrer">
            {t("footer.research")}
            <Icon name="arrow-up-right" size={12} />
            <span className="sr-only">{externalLabel}</span>
          </a>
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">
            {t("footer.licenses")}
            <Icon name="arrow-up-right" size={12} />
            <span className="sr-only">{externalLabel}</span>
          </a>
        </nav>
      </div>
    </footer>
  );
}
