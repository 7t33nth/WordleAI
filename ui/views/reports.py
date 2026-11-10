"""Report browser and a config-driven Experiment Sandbox pointer."""

from __future__ import annotations

import json
from pathlib import Path

import streamlit as st


def _docs(root: Path) -> list[Path]:
    return sorted((root / "docs").glob("*.md"))


def _summaries(root: Path) -> list[Path]:
    return sorted((root / "results").rglob("summary.json"))


def _render_document_tab(root: Path) -> None:
    documents = _docs(root)
    if not documents:
        st.info("Документы пока не созданы.")
        return
    selected = st.selectbox(
        "Документ",
        documents,
        format_func=lambda path: path.relative_to(root).as_posix(),
    )
    text = selected.read_text(encoding="utf-8")
    st.download_button(
        "Скачать Markdown",
        data=text,
        file_name=selected.name,
        mime="text/markdown",
    )
    st.markdown(text)


def _render_artifacts_tab(root: Path) -> None:
    summaries = _summaries(root)
    if not summaries:
        st.info("Артефакты экспериментов пока не созданы.")
        return
    selected = st.selectbox(
        "Эксперимент",
        summaries,
        format_func=lambda path: path.relative_to(root).as_posix(),
    )
    payload = json.loads(selected.read_text(encoding="utf-8"))
    st.download_button(
        "Скачать JSON",
        data=json.dumps(payload, indent=2, ensure_ascii=False),
        file_name=selected.name,
        mime="application/json",
    )
    st.json(payload)

    markdown_path = selected.with_name("summary.md")
    if markdown_path.exists():
        st.subheader("Сводка")
        st.markdown(markdown_path.read_text(encoding="utf-8"))

    for image_path in sorted(selected.parent.glob("*.png")):
        st.image(str(image_path), caption=image_path.name)


def _render_sandbox_tab(root: Path) -> None:
    st.write(
        "Experiment Sandbox в этой версии остаётся config-driven: он запускает только "
        "подготовленные конфигурации и единый протокол оценки. Произвольные слова, "
        "языки и длины через UI не создаются."
    )
    experiments = sorted((root / "configs" / "experiments").glob("*.yaml"))
    selected = st.selectbox(
        "Эксперимент",
        experiments,
        format_func=lambda path: path.name,
    )
    st.code(selected.read_text(encoding="utf-8"), language="yaml")
    st.code(f"python main.py config-check --config {selected.relative_to(root).as_posix()}")
    st.caption(
        "Полные прогоны описаны в docs/ и scripts/; UI показывает их результаты "
        "во вкладке «Артефакты»."
    )


def render(root: Path) -> None:
    st.header("Отчёты и Experiment Sandbox")
    tabs = st.tabs(["Документы", "Артефакты экспериментов", "Experiment Sandbox"])
    with tabs[0]:
        _render_document_tab(root)
    with tabs[1]:
        _render_artifacts_tab(root)
    with tabs[2]:
        _render_sandbox_tab(root)
