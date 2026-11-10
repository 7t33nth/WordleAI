"""Streamlit entry point for the WordleAI demo.

Run from the repository root:

    streamlit run ui/app.py

The app is a thin shell over ``ui.services`` and the shared core.  It never
implements Wordle rules, pattern logic or dictionary validation itself.
"""

from __future__ import annotations

import sys
import traceback
from pathlib import Path

import streamlit as st

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ui.services import load_catalog  # noqa: E402
from ui.views import ai_solve, assistant, play, reports  # noqa: E402
from ui.views.common import render_config_errors  # noqa: E402

PAGES = {
    "Играть": play.render,
    "Помощник для внешней игры": assistant.render,
    "ИИ решает загаданное слово": ai_solve.render,
    "Отчёты": reports.render,
}


def main() -> None:
    st.set_page_config(
        page_title="WordleAI",
        page_icon="🟩",
        layout="wide",
    )
    st.title("WordleAI — исследовательская платформа")
    st.caption(
        "Игровое ядро, baseline-решатели, BC/PPO-исследования, Hard Mode и русские "
        "словари. Интерфейс использует общий backend и не дублирует правила игры."
    )

    catalog = load_catalog(ROOT)
    with st.sidebar:
        st.header("Навигация")
        page_name = st.radio("Режим", tuple(PAGES))
        st.divider()
        st.metric("Доступных конфигураций", len(catalog.configs))
        st.caption(
            "Показаны только конфигурации, прошедшие проверки ядра: язык, длина, "
            "словарь, версия и режим."
        )
        render_config_errors(st, catalog)
        st.divider()
        st.caption(
            "Данные: английский classic_2022_v1 и русский ru_5_2026_v1. "
            "Происхождение, лицензии и ограничения описаны в data/README.md."
        )

    render = PAGES[page_name]
    try:
        if page_name == "Отчёты":
            render(ROOT)
        else:
            render(catalog)
    except Exception as exc:  # keep the demo usable and expose the real error
        st.error(f"{type(exc).__name__}: {exc}")
        with st.expander("Технические детали"):
            st.code(traceback.format_exc())


if __name__ == "__main__":
    main()
