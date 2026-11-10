"""Shared Streamlit helpers. Rules are never implemented in this module."""

from __future__ import annotations

import html

from ui.services import MODE_LABELS, ConfigCatalog
from wordle.config import GameConfig

LANGUAGE_LABELS = {
    "en": "Английский",
    "ru": "Русский",
}

SIGNAL_COLORS = {
    0: "#3a3a3c",
    1: "#b59f3b",
    2: "#538d4e",
}

SIGNAL_NAMES = {
    0: "серый",
    1: "жёлтый",
    2: "зелёный",
}


def select_config(st_module, catalog: ConfigCatalog, prefix: str) -> GameConfig:
    """Render language/length/mode selectors limited to validated configs."""
    languages = catalog.languages()
    language = st_module.selectbox(
        "Язык",
        languages,
        format_func=lambda value: LANGUAGE_LABELS.get(value, value),
        key=f"{prefix}_language",
    )
    lengths = catalog.lengths(language)
    word_length = st_module.selectbox(
        "Длина слова",
        lengths,
        key=f"{prefix}_length",
    )
    options = catalog.options(language, word_length)
    modes = [config.mode for config in options]
    mode = st_module.selectbox(
        "Режим",
        modes,
        format_func=lambda value: MODE_LABELS.get(value, value),
        key=f"{prefix}_mode",
    )
    config = next(config for config in options if config.mode == mode)
    st_module.caption(
        f"`{config.name}` · словарь `{config.dataset_version}` · "
        f"{config.n_answers} ответов / {config.n_guesses} догадок · "
        f"алфавит {len(config.language.alphabet)} символов"
    )
    return config


def board_html(records, word_length: int, max_attempts: int) -> str:
    """Render the board from core-provided guess records."""
    rows: list[str] = []
    for row_index in range(max_attempts):
        tiles: list[str] = []
        if row_index < len(records):
            record = records[row_index]
            signals = [int(char) for char in record.pattern_str]
            for letter, signal in zip(record.word, signals, strict=True):
                color = SIGNAL_COLORS[signal]
                tiles.append(
                    '<div style="width:52px;height:52px;display:flex;align-items:center;'
                    "justify-content:center;border-radius:6px;font-size:26px;"
                    "font-weight:700;color:#fff;"
                    f'background:{color};">{html.escape(letter)}</div>'
                )
        else:
            for _ in range(word_length):
                tiles.append(
                    '<div style="width:52px;height:52px;border-radius:6px;'
                    'border:2px solid #565758;background:transparent;"></div>'
                )
        rows.append(
            '<div style="display:flex;gap:6px;margin-bottom:6px;">' + "".join(tiles) + "</div>"
        )
    return '<div style="display:inline-block;">' + "".join(rows) + "</div>"


def history_rows(records) -> list[dict[str, object]]:
    return [
        {
            "Попытка": index,
            "Догадка": record.word,
            "Паттерн": record.pattern_str,
            "Кандидатов до": record.candidates_before,
            "Кандидатов после": record.candidates_after,
        }
        for index, record in enumerate(records, start=1)
    ]


def render_history(st_module, records) -> None:
    if not records:
        st_module.info("Ходов пока нет.")
        return
    st_module.dataframe(history_rows(records), width="stretch", hide_index=True)


def render_candidates(st_module, words: tuple[str, ...], *, limit: int = 30) -> None:
    if not words:
        st_module.caption("Кандидатов не осталось.")
        return
    shown = words[:limit]
    suffix = "" if len(words) <= limit else f" … ещё {len(words) - limit}"
    st_module.caption("Возможные ответы: " + ", ".join(f"`{word}`" for word in shown) + suffix)


def render_pattern_legend(st_module) -> None:
    st_module.caption(
        "Цвета: 0 — серый (буквы нет или все копии уже использованы), "
        "1 — жёлтый (буква есть, но в другой позиции), 2 — зелёный (буква на месте)."
    )


def render_config_errors(st_module, catalog: ConfigCatalog) -> None:
    if not catalog.errors:
        return
    with st_module.expander(f"Пропущенные конфигурации: {len(catalog.errors)}"):
        for error in catalog.errors:
            st_module.code(error)
