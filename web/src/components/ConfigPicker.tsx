import { useEffect } from "react";
import { findConfig } from "../lib/api";
import { configSummary, firstConfigName, languageName, modeLabel } from "../lib/format";
import { useApp } from "../context/AppContext";
import type { Catalog, Config } from "../types";
import { WheelPicker, type WheelOption } from "./WheelPicker";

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

  const languageOptions: WheelOption[] = catalog.languages.map((group) => {
    const configs = validConfigs({ ...catalog, languages: [group] }, bcOnly, available);
    return {
      value: group.id,
      label: languageName(group.id, locale),
      detail: `${configs.length} ${t("common.config").toLocaleLowerCase()}`,
      disabled: configs.length === 0,
      disabledReason: t("home.wheelUnavailable"),
    };
  });

  const lengthOptions: WheelOption[] = lengths.map((length) => {
    const configs = configsFor(selectedLanguage?.id, length);
    return {
      value: String(length),
      label: t("common.letters", { n: length }),
      detail: configs.length > 0 ? t("common.words", { n: configs[0].n_answers }) : undefined,
      disabled: configs.length === 0,
      disabledReason: t("home.wheelUnavailable"),
    };
  });

  const modeOptions: WheelOption[] = MODE_ORDER.map((mode) => {
    const config = configsFor(selectedLanguage?.id, currentLength).find(
      (item) => item.mode === mode,
    );
    return {
      value: mode,
      label: modeLabel(mode, t),
      detail: config ? t("common.words", { n: config.n_answers }) : undefined,
      disabled: !config,
      disabledReason: t("home.wheelUnavailable"),
    };
  });

  return (
    <div className={`config-picker wheel-config-picker ${bcOnly ? "bc-only" : ""}`.trim()}>
      <WheelPicker
        id={`${idPrefix}-language`}
        label={t("home.languageLabel")}
        options={languageOptions}
        value={selected.language}
        onChange={chooseLanguage}
      />
      <WheelPicker
        id={`${idPrefix}-length`}
        label={t("home.lengthLabel")}
        options={lengthOptions}
        value={String(currentLength)}
        onChange={(next) => chooseLength(Number(next))}
      />
      <WheelPicker
        id={`${idPrefix}-mode`}
        label={t("home.modeLabel")}
        options={modeOptions}
        value={selected.mode}
        onChange={chooseMode}
      />
      <p className="config-summary">{configSummary(selected, locale, t)}</p>
    </div>
  );
}
