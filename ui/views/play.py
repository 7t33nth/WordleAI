"""Mode 1: the user plays against a hidden answer."""

from __future__ import annotations

import streamlit as st

from ui.services import ConfigCatalog, PlaySession, get_matrix
from ui.views.common import (
    board_html,
    render_candidates,
    render_history,
    render_pattern_legend,
    select_config,
)
from wordle.errors import WordleAIError
from wordle.game import GameStatus


def render(catalog: ConfigCatalog) -> None:
    st.header("Играть")
    st.write(
        "Загаданное слово выбирается из Answer dictionary. Догадки проверяются "
        "игровым ядром; неизвестное слово или нарушение Hard Mode отклоняются."
    )
    config = select_config(st, catalog, "play")

    if st.session_state.get("play_config") != config.name:
        st.session_state.play_session = PlaySession(config, get_matrix(config))
        st.session_state.play_config = config.name
        st.session_state.play_hint = None
    session: PlaySession = st.session_state.play_session

    attempts = len(session.records)
    left, middle, right = st.columns(3)
    left.metric("Попыток сделано", f"{attempts} / {config.max_attempts}")
    middle.metric("Кандидатов", session.state.n_candidates)
    right.metric("Допустимых догадок", int(session.state.legal_guess_indices.size))

    st.markdown(
        board_html(session.records, config.word_length, config.max_attempts), unsafe_allow_html=True
    )
    render_pattern_legend(st)

    if session.status is GameStatus.IN_PROGRESS:
        with st.form("play_guess_form", clear_on_submit=True):
            guess = st.text_input(
                "Ваша догадка",
                max_chars=config.word_length * 3,
                placeholder="Введите слово из Guess dictionary",
            )
            submitted = st.form_submit_button("Проверить")
        if submitted:
            try:
                session.submit(guess)
                st.session_state.play_hint = None
                st.rerun()
            except WordleAIError as exc:
                st.error(str(exc))

        if st.button("Подсказка ИИ (B4 entropy)"):
            with st.spinner("Считаю энтропию…"):
                st.session_state.play_hint = session.hint()
        hint = st.session_state.get("play_hint")
        if hint is not None:
            st.info(hint.explanation)
            st.code(hint.word, language=None)
    else:
        if session.status is GameStatus.WON:
            st.success(f"Победа за {attempts} попыток. Ответ: `{session.answer}`.")
        else:
            st.error(f"Попытки закончились. Ответ: `{session.answer}`.")
        if st.button("Новая игра", type="primary"):
            session.new_game()
            st.session_state.play_hint = None
            st.rerun()

    st.subheader("История партии")
    render_history(st, session.records)
    render_candidates(st, session.state.candidate_words)
