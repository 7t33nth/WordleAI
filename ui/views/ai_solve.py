"""Mode 3: a solver plays a word chosen from the Answer dictionary."""

from __future__ import annotations

from types import SimpleNamespace

import pandas as pd
import streamlit as st

from ui.services import (
    ConfigCatalog,
    available_solvers,
    get_matrix,
    run_ai_game,
)
from ui.views.common import (
    board_html,
    render_pattern_legend,
    select_config,
)
from wordle.game import GameStatus


def render(catalog: ConfigCatalog) -> None:
    st.header("ИИ решает загаданное слово")
    st.write(
        "Выберите реальное слово из Answer dictionary. Решатель получит только "
        "состояние без скрытого ответа, а правила и паттерны будет применять ядро."
    )
    config = select_config(st, catalog, "ai")

    solver_options = dict(available_solvers(config))
    answer = st.selectbox(
        "Загаданное слово",
        config.answer_words,
        key=f"ai_answer_{config.name}",
    )
    solver_key = st.selectbox(
        "Алгоритм",
        tuple(solver_options),
        format_func=lambda key: solver_options[key],
        key=f"ai_solver_{config.name}",
    )

    signature = (config.name, answer, solver_key)
    if st.session_state.get("ai_signature") != signature:
        st.session_state.ai_result = None
        st.session_state.ai_signature = signature

    if st.button("Запустить решатель", type="primary"):
        with st.spinner("Решатель играет партию…"):
            try:
                st.session_state.ai_result = run_ai_game(
                    config,
                    get_matrix(config),
                    answer,
                    solver_key,
                )
            except Exception as exc:  # optional BC stack may be unavailable
                st.session_state.ai_result = None
                st.error(f"{type(exc).__name__}: {exc}")

    result = st.session_state.get("ai_result")
    if result is None:
        return

    left, middle, right, fourth = st.columns(4)
    left.metric("Результат", "Победа" if result.status is GameStatus.WON else "Поражение")
    middle.metric("Попыток", len(result.steps))
    right.metric("Кандидатов в начале", result.candidates_initial)
    fourth.metric("Время", f"{result.duration_s:.2f} с")

    pseudo_records = [
        SimpleNamespace(word=step.guess, pattern_str=step.pattern_str) for step in result.steps
    ]
    st.markdown(
        board_html(pseudo_records, config.word_length, config.max_attempts),
        unsafe_allow_html=True,
    )
    render_pattern_legend(st)

    if result.status is GameStatus.WON:
        st.success(f"Слово `{result.answer}` угадано.")
    else:
        st.error(f"Слово `{result.answer}` не угадано за {config.max_attempts} попыток.")

    st.subheader("Ходы решателя")
    rows = [
        {
            "Попытка": index,
            "Догадка": step.guess,
            "Паттерн": step.pattern_str,
            "Кандидатов до": step.candidates_before,
            "Кандидатов после": step.candidates_after,
            "Допустимых действий": step.legal_actions_before,
            "Энтропия, бит": None if step.entropy is None else round(step.entropy, 3),
        }
        for index, step in enumerate(result.steps, start=1)
    ]
    st.dataframe(rows, width="stretch", hide_index=True)

    chart_rows = [
        {
            "Попытка": index,
            "Кандидатов до хода": step.candidates_before,
            "Кандидатов после хода": step.candidates_after,
        }
        for index, step in enumerate(result.steps, start=1)
    ]
    st.subheader("Сужение множества кандидатов")
    st.line_chart(
        pd.DataFrame(chart_rows), x="Попытка", y=["Кандидатов до хода", "Кандидатов после хода"]
    )

    st.caption(
        "B4/B3 показывают ожидаемую информацию (энтропию) выбранного хода. "
        "Для B0/B1/B2 это значение не вычисляется; отсутствие энтропии не является ошибкой."
    )
