import { useEffect, type KeyboardEvent } from "react";
import { findConfig } from "../lib/api";
import { configSummary, firstConfigName, languageName, modeLabel } from "../lib/format";
import { metricInt } from "../lib/researchMetrics";
import { pluralKey } from "../lib/plural";
import { useApp } from "../context/AppContext";
import type { Catalog, Config } from "../types";
import { Icon } from "./Icon";

const MODE_ORDER = ["normal", "hard", "strict_candidate"] as const;

function preferred(configs: Config[]): Config | undefined {
  return configs.find((config) => config.mode === "normal") ?? configs[0];
}

function nearestLength(lengths: number[], target: number): number | undefined {
  return [...lengths].sort(
    (a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b,
  )[0];
}

function validConfigs(
  catalog: Catalog,
  bcOnly: boolean,
  available: Set<string> | null,
): Config[] {
  const result: Config[] = [];
  for (const language of catalog.languages) {
    for (const configs of Object.values(language.lengths)) {
      for (const config of configs) {
        if (!bcOnly || available === null || available.has(config.name)) result.push(config);
      }
    }
  }
  return result;
}

function fallbackConfig(
  catalog: Catalog,
  bcOnly: boolean,
  available: Set<string> | null,
  languageId?: string,
  length?: number,
): Config | null {
  const pool = validConfigs(catalog, bcOnly, available);
  if (pool.length === 0) return null;
  const sameLanguage = languageId ? pool.filter((config) => config.language === languageId) : [];
  const candidates = sameLanguage.length > 0 ? sameLanguage : pool;
  if (length !== undefined) {
    const sameLength = candidates.filter((config) => config.word_length === length);
    if (sameLength.length > 0) return preferred(sameLength) ?? null;
  }
  return preferred(candidates) ?? null;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const options = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not([disabled])'),
  ];
  if (options.length === 0) return;
  event.preventDefault();
  const active = document.activeElement as HTMLButtonElement | null;
  const current = active ? options.indexOf(active) : -1;
  let next = current;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = options.length - 1;
  else if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % options.length;
  else next = (current - 1 + options.length) % options.length;
  const target = options[Math.max(0, next)];
  target?.focus();
  // A listbox uses arrow keys for both focus and selection here, matching the
  // previous affordance while remaining keyboard-accessible.
  target?.click();
}

export function ConfigPicker({
  catalog,
  value,
  onChange,
  idPrefix = "config",
  bcOnly = false,
}: {
  catalog: Catalog;
  value: string;
  onChange: (configName: string) => void;
  idPrefix?: string;
  /** Restrict choices to configurations with a verified trained BC agent. */
  bcOnly?: boolean;
}) {
  const { t, locale, bcStatus } = useApp();
  const selected = findConfig(catalog, value) ?? findConfig(catalog, firstConfigName(catalog));

  const available =
    bcOnly && bcStatus
      ? new Set(bcStatus.models.filter((model) => model.available).map((model) => model.config))
      : null;
  const isAvailable = (config: Config | undefined | null): boolean =>
    Boolean(config) && (!bcOnly || available === null || available.has(config!.name));

  const languageGroups = catalog.languages.filter(
    (group) => validConfigs({ ...catalog, languages: [group] }, bcOnly, available).length > 0,
  );
  const selectedLanguage =
    catalog.languages.find((group) => group.id === selected?.language) ?? languageGroups[0];

  const lengthSet = new Set<number>();
  for (const group of catalog.languages) {
    for (const raw of Object.keys(group.lengths)) lengthSet.add(Number(raw));
  }
  const lengths = [...lengthSet].sort((a, b) => a - b);
  const currentLength = selected?.word_length ?? lengths[0] ?? 5;

  const configsFor = (languageId: string | undefined, length: number): Config[] => {
    if (!languageId) return [];
    return (catalog.languages.find((group) => group.id === languageId)?.lengths[String(length)] ?? [])
      .filter((config) => isAvailable(config));
  };

  const catalogConfigsFor = (languageId: string | undefined, length: number): Config[] => {
    if (!languageId) return [];
    return catalog.languages.find((group) => group.id === languageId)?.lengths[String(length)] ?? [];
  };

  const chooseLanguage = (languageId: string) => {
    const group = catalog.languages.find((item) => item.id === languageId);
    if (!group) return;
    const availableLengths = Object.keys(group.lengths)
      .map(Number)
      .filter((length) =>
        group.lengths[String(length)].some((config) => isAvailable(config)),
      );
    const length = nearestLength(availableLengths, currentLength);
    const config = length === undefined ? undefined : preferred(configsFor(languageId, length));
    if (config) onChange(config.name);
  };

  const chooseLength = (length: number) => {
    const config = preferred(configsFor(selectedLanguage?.id, length));
    if (config) onChange(config.name);
  };

  const chooseMode = (mode: string) => {
    const config = configsFor(selectedLanguage?.id, currentLength).find(
      (item) => item.mode === mode,
    );
    if (config) onChange(config.name);
  };

  // Automatic nearest-valid fallback when a configuration disappears (for
  // example a language/length change, or a BC-only demo after status loads).
  useEffect(() => {
    const current = findConfig(catalog, value);
    if (isAvailable(current)) return;
    const fallback = fallbackConfig(
      catalog,
      bcOnly,
      available,
      selected?.language,
      selected?.word_length,
    );
    if (fallback && fallback.name !== value) onChange(fallback.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, value, bcOnly, bcStatus]);

  if (!selected) return null;

  const unavailableCatalog = t("home.configUnavailable");
  const unavailableBc = t("home.configUnavailableBc");

  const languageOptions = catalog.languages.map((group) => {
    const allForLang = validConfigs({ ...catalog, languages: [group] }, false, null);
    const configs = validConfigs({ ...catalog, languages: [group] }, bcOnly, available);
    const reason =
      configs.length === 0
        ? bcOnly && allForLang.length > 0
          ? unavailableBc
          : unavailableCatalog
        : undefined;
    return {
      value: group.id,
      code: group.id.slice(0, 2).toUpperCase(),
      label: languageName(group.id, locale),
      detail: undefined,
      disabled: configs.length === 0,
      reason,
    };
  });

  const catalogLengthsForSelected = selectedLanguage
    ? Object.keys(selectedLanguage.lengths)
        .map(Number)
        .filter((len) => (selectedLanguage.lengths[String(len)]?.length ?? 0) > 0)
        .sort((a, b) => a - b)
    : [];
  const russianOnlyFive =
    selectedLanguage?.id === "ru" &&
    catalogLengthsForSelected.length === 1 &&
    catalogLengthsForSelected[0] === 5;
  const visibleLengths = russianOnlyFive ? [5] : lengths;

  const lengthOptions = visibleLengths.map((length) => {
    const allConfigs = catalogConfigsFor(selectedLanguage?.id, length);
    const configs = configsFor(selectedLanguage?.id, length);
    const reason =
      configs.length === 0
        ? bcOnly && allConfigs.length > 0
          ? unavailableBc
          : unavailableCatalog
        : undefined;
    return {
      value: length,
      label: t(
        pluralKey(locale, length, {
          one: "common.lettersOne",
          few: "common.lettersFew",
          many: "common.lettersMany",
        }),
        { n: length },
      ),
      disabled: configs.length === 0,
      reason,
    };
  });

  const modeOptions = MODE_ORDER.map((mode) => {
    const allConfig = catalogConfigsFor(selectedLanguage?.id, currentLength).find(
      (item) => item.mode === mode,
    );
    const config = configsFor(selectedLanguage?.id, currentLength).find(
      (item) => item.mode === mode,
    );
    const reason = !config
      ? bcOnly && allConfig
        ? unavailableBc
        : unavailableCatalog
      : undefined;
    return {
      value: mode,
      label: modeLabel(mode, t),
      disabled: !config,
      reason,
    };
  });

  const modeDescKey =
    selected.mode === "hard"
      ? "mode.hardDesc"
      : selected.mode === "strict_candidate"
        ? "mode.strict_candidateDesc"
        : "mode.normalDesc";

  return (
    <div className={`config-picker ${bcOnly ? "bc-only" : ""}`.trim()}>
      <div
        className="config-group"
        role="listbox"
        aria-label={t("home.languageLabel")}
        onKeyDown={moveFocus}
      >
        <p className="config-group-label">
          <Icon name="globe" size={15} />
          {t("home.languageLabel")}
        </p>
        <div className="config-options config-options-language">
          {languageOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              id={`${idPrefix}-language-${option.value}`}
              aria-selected={selected.language === option.value}
              aria-disabled={option.disabled ? "true" : undefined}
              aria-label={option.label}
              className={`config-option config-language ${
                selected.language === option.value ? "selected" : ""
              } ${option.disabled ? "disabled" : ""}`.trim()}
              disabled={option.disabled}
              onClick={() => chooseLanguage(option.value)}
              title={option.disabled ? option.reason : option.label}
            >
              <span className="config-language-code" aria-hidden="true">
                {option.code}
              </span>
              <span className="config-option-copy">
                <strong>{option.label}</strong>
                {option.disabled || option.detail ? (
                  <small>
                    {option.disabled ? (
                      <span className="config-option-locked">
                        <Icon name="lock" size={12} /> {option.reason}
                      </span>
                    ) : (
                      option.detail
                    )}
                  </small>
                ) : null}
              </span>
              <span className="config-option-mark" aria-hidden="true">
                {selected.language === option.value ? <Icon name="check" size={15} /> : null}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div
        className="config-group"
        role="listbox"
        aria-label={t("home.lengthLabel")}
        onKeyDown={moveFocus}
      >
        <p className="config-group-label">
          <Icon name="grid" size={15} />
          {t("home.lengthLabel")}
        </p>
        <div className="config-options config-options-length">
          {lengthOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              id={`${idPrefix}-length-${option.value}`}
              aria-selected={currentLength === option.value}
              aria-disabled={option.disabled ? "true" : undefined}
              aria-label={option.label}
              className={`config-option config-length ${
                currentLength === option.value ? "selected" : ""
              } ${option.disabled ? "disabled" : ""}`.trim()}
              disabled={option.disabled}
              onClick={() => chooseLength(option.value)}
              title={option.disabled ? option.reason : option.label}
            >
              <span className="config-length-value" aria-hidden="true">
                {option.value}
              </span>
              <span className="config-length-label" aria-hidden="true">
                {t("common.length").toLocaleLowerCase(locale)}
              </span>
              {option.disabled ? (
                <small className="config-option-locked">
                  <Icon name="lock" size={12} /> {option.reason}
                </small>
              ) : null}
            </button>
          ))}
        </div>
        {russianOnlyFive ? (
          <p className="config-group-note">{t("home.russianOnlyFive")}</p>
        ) : null}
      </div>

      <div
        className="config-group"
        role="listbox"
        aria-label={t("home.modeLabel")}
        onKeyDown={moveFocus}
      >
        <p className="config-group-label">
          <Icon name="sliders" size={15} />
          {t("home.modeLabel")}
        </p>
        <div className="config-options config-options-mode">
          {modeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              id={`${idPrefix}-mode-${option.value}`}
              aria-selected={selected.mode === option.value}
              aria-disabled={option.disabled ? "true" : undefined}
              aria-label={option.label}
              className={`config-option config-mode ${
                selected.mode === option.value ? "selected" : ""
              } ${option.disabled ? "disabled" : ""}`.trim()}
              disabled={option.disabled}
              onClick={() => chooseMode(option.value)}
              title={option.disabled ? option.reason : option.label}
            >
              <span className="config-mode-dot" aria-hidden="true" />
              <span className="config-option-copy">
                <strong>{option.label}</strong>
                {option.disabled ? (
                  <small>
                    <span className="config-option-locked">
                      <Icon name="lock" size={12} /> {option.reason}
                    </span>
                  </small>
                ) : null}
              </span>
            </button>
          ))}
        </div>
        <p className="config-mode-desc">{t(modeDescKey)}</p>
      </div>

      <p className="config-summary">
        <Icon name="check" size={15} />
        <span>
          {configSummary(selected, locale, t)} ·{" "}
          {t("common.words", { n: metricInt(selected.n_answers, locale) })}
        </span>
      </p>
    </div>
  );
}
