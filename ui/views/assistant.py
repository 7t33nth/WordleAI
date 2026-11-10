"""Mode 2: assistant for a Wordle played elsewhere."""

from __future__ import annotations

import streamlit as st

from ui.services import AssistantSession, ConfigCatalog, get_matrix
from ui.views.common import (
    SIGNAL_NAMES,
    board_html,
    render_candidates,
    render_history,
    render_pattern_legend,
    select_config,
)
from wordle.errors import WordleAIError


def render(catalog: ConfigCatalog) -> None:
    st.header("Помощник для внешней игры")
    st.warning(
        "Совет верен относительно словарей и правил этого проекта. Если внешняя игра "
        "использует другой Answer/Guess dictionary, список кандидатов может не совпасть."
    )
    config = select_config(st, catalog, "assistant")

    if st.session_state.get("assistant_config") != config.name:
        st.session_state.assistant_session = AssistantSession(config, get_matrix(config))
        st.session_state.assistant_config = config.name
        st.session_state.assistant_hint = None
    session: AssistantSession = st.session_state.assistant_session

    left, middle, right = st.columns(3)
    left.metric("Ходов введено", len(session.records))
    middle.metric("Кандидатов", len(session.candidate_words))
    right.metric("Допустимых догадок", int(session.state.legal_guess_indices.size))

    st.markdown(
        board_html(session.records, config.word_length, config.max_attempts), unsafe_allow_html=True
    )
    render_pattern_legend(st)

    with st.form("assistant_feedback_form", clear_on_submit=True):
        guess = st.text_input(
            "Сделанная догадка",
            max_chars=config.word_length * 3,
            placeholder="Слово из Guess dictionary",
        )
        st.caption("Укажите цветовой паттерн для каждой позиции.")
        columns = st.columns(config.word_length)
        signals: list[int] = []
        for position, column in enumerate(columns, start=1):
            signals.append(
                column.selectbox(
                    f"Позиция {position}",
                    options=(0, 1, 2),
                    format_func=lambda value: f"{value} — {SIGNAL_NAMES[value]}",
                    key=f"assistant_signal_{position}",
                )
            )
        submitted = st.form_submit_button("Добавить ход")

    if submitted:
        try:
            session.add_feedback(guess, signals)
            st.session_state.assistant_hint = None
            st.rerun()
        except WordleAIError as exc:
            st.error(str(exc))

    action_left, action_middle, action_right = st.columns(3)
    if action_left.button("Подсказать следующий ход", type="primary"):
        with st.spinner("Считаю энтропию…"):
            st.session_state.assistant_hint = session.hint()
    if action_middle.button("Отменить последний ход"):
        session.undo()
        st.session_state.assistant_hint = None
        st.rerun()
    if action_right.button("Начать заново"):
        session.reset()
        st.session_state.assistant_hint = None
        st.rerun()

    hint = st.session_state.get("assistant_hint")
    if hint is not None:
        st.info(hint.explanation)
        st.code(hint.word, language=None)

    st.subheader("История введённых ходов")
    render_history(st, session.records)
    render_candidates(st, session.candidate_words)
