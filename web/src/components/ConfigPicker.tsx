import { findConfig } from "../lib/api";
import { configSummary, firstConfigName, languageName, modeLabel } from "../lib/format";
import { useApp } from "../context/AppContext";
import type { Catalog } from "../types";

function preferred(configs: { mode: string; name: string }[]): string {
  return (configs.find((config) => config.mode === "normal") ?? configs[0]).name;
}

export function ConfigPicker({
  catalog,
  value,
  onChange,
  idPrefix = "config",
}: {
  catalog: Catalog;
  value: string;
  onChange: (configName: string) => void;
  idPrefix?: string;
}) {
  const { t, locale } = useApp();
  const selected = findConfig(catalog, value) ?? findConfig(catalog, firstConfigName(catalog));
  if (!selected) return null;

  const language = catalog.languages.find((group) => group.id === selected.language);
  const lengths = language
    ? Object.keys(language.lengths)
        .map(Number)
        .sort((a, b) => a - b)
    : [];
  const configs = language?.lengths[String(selected.word_length)] ?? [];

  const chooseLanguage = (languageId: string) => {
    const group = catalog.languages.find((item) => item.id === languageId);
    if (!group) return;
    const firstLength = Object.keys(group.lengths)
      .map(Number)
      .sort((a, b) => a - b)[0];
    onChange(preferred(group.lengths[String(firstLength)] ?? []));
  };

  const chooseLength = (length: number) => {
    if (!language) return;
    const options = language.lengths[String(length)] ?? [];
    if (options.length > 0) onChange(preferred(options));
  };

  return (
    <div className="config-picker">
      <div className="field-row">
        <label className="field">
          <span>{t("home.languageLabel")}</span>
          <select
            id={`${idPrefix}-language`}
            value={selected.language}
            onChange={(event) => chooseLanguage(event.target.value)}
          >
            {catalog.languages.map((group) => (
              <option key={group.id} value={group.id}>
                {languageName(group.id, locale)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t("home.lengthLabel")}</span>
          <select
            id={`${idPrefix}-length`}
            value={selected.word_length}
            onChange={(event) => chooseLength(Number(event.target.value))}
          >
            {lengths.map((length) => (
              <option key={length} value={length}>
                {t("common.letters", { n: length })}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="mode-fieldset">
        <legend>{t("home.modeLabel")}</legend>
        <div className="mode-options">
          {configs.map((config) => (
            <button
              key={config.name}
              type="button"
              className={`mode-option ${config.name === selected.name ? "selected" : ""}`}
              onClick={() => onChange(config.name)}
              aria-pressed={config.name === selected.name}
            >
              <span>{modeLabel(config.mode, t)}</span>
              <small>{t("common.words", { n: config.n_answers })}</small>
            </button>
          ))}
        </div>
      </fieldset>

      <p className="config-summary">{configSummary(selected, locale, t)}</p>
    </div>
  );
}
