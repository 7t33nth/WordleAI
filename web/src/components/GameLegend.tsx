import { useApp } from "../context/AppContext";

const ITEMS = [
  { state: "green", label: "lab.meaningCorrect", code: "2" },
  { state: "yellow", label: "lab.meaningPresent", code: "1" },
  { state: "grey", label: "lab.meaningAbsent", code: "0" },
] as const;

export function GameLegend() {
  const { t } = useApp();

  return (
    <ul className="legend game-legend" aria-label={t("game.legendAria")}>
      {ITEMS.map((item) => (
        <li className="legend-item" key={item.state}>
          <span className={`legend-swatch tile-${item.state}`} aria-hidden="true" />
          <span>{t(item.label)}</span>
          <span className="legend-code" aria-hidden="true">
            {item.code}
          </span>
        </li>
      ))}
    </ul>
  );
}
