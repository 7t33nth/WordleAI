import { useApp } from "../context/AppContext";
import { pluralize } from "../lib/plural";
import { Icon } from "./Icon";

export function StreakChip() {
  const { t, locale, streak, navigate } = useApp();
  const label = pluralize(locale, streak.current, {
    one: t("common.dayStreakOne"),
    few: t("common.dayStreakFew"),
    many: t("common.dayStreakMany"),
  });

  return (
    <button
      type="button"
      className={`streak-chip ${streak.current > 0 ? "is-active" : ""}`}
      onClick={() => navigate("stats")}
      aria-label={t("home.streakChip", { n: streak.current })}
      title={t("home.streakChipTitle", { current: streak.current, max: streak.max })}
    >
      <span className="streak-chip-icon" aria-hidden="true">
        <Icon name="flame" size={17} />
      </span>
      <span className="streak-chip-value">{streak.current}</span>
      <span className="streak-chip-label">{label}</span>
    </button>
  );
}
