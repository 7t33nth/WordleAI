#!/usr/bin/env python3
"""Build the two language versions of the research site from one template.

The template (scripts/research_site/template.html) holds both languages side by
side as [[English text||Russian text]], so numbers and structure live in one
place. Output:

    research-site/index.html      English
    research-site/ru/index.html   Russian

Run it after editing the template, then commit the generated pages:

    python scripts/build_research_site.py
"""

from __future__ import annotations

import random
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "scripts" / "research_site" / "template.html"
SITE = ROOT / "research-site"

PAIR = re.compile(r"\[\[(.*?)\|\|(.*?)\]\]", re.DOTALL)
TOTAL_GAMES = 348
DIVERGENT_GAMES = 13


def cells() -> str:
    """One square per test game: 335 identical trajectories, 13 divergent."""
    rng = random.Random(42)
    divergent = set(rng.sample(range(TOTAL_GAMES), DIVERGENT_GAMES))
    items = []
    for index in range(TOTAL_GAMES):
        css = ' class="diff"' if index in divergent else ""
        delay = min(index * 3, 900)
        items.append(f'<li{css} style="--d: {delay}ms"></li>')
    return "\n                ".join(items)


def render(lang: str) -> str:
    html = TEMPLATE.read_text(encoding="utf-8")
    pick = 1 if lang == "en" else 2
    html = PAIR.sub(lambda match: match.group(pick), html)
    if lang == "ru":
        # Keep Russian thousands groups (233 443) together on one line.
        html = re.sub(r"(?<=\d) (?=\d{3}(?!\d))", "&nbsp;", html)

    if lang == "en":
        values = {
            "LANG": "en",
            "ROOT": "",
            "SWITCH_HREF": "ru/",
            "SWITCH_LANG": "ru",
            "SWITCH_LABEL": "RU",
            "SWITCH_NAME": "Русский",
            "SWITCH_TITLE": "Читать по-русски",
        }
    else:
        values = {
            "LANG": "ru",
            "ROOT": "../",
            "SWITCH_HREF": "../",
            "SWITCH_LANG": "en",
            "SWITCH_LABEL": "EN",
            "SWITCH_NAME": "English",
            "SWITCH_TITLE": "Read in English",
        }
    values["ROOT_EN"] = "https://7t33nth.github.io/WordleAI/"
    values["ROOT_RU"] = "https://7t33nth.github.io/WordleAI/ru/"
    values["CELLS"] = cells()

    for key, value in values.items():
        html = html.replace("{{" + key + "}}", value)

    leftovers = re.findall(r"\{\{[A-Z_]+\}\}|\[\[|\]\]", html)
    if leftovers:
        raise SystemExit(f"unresolved template markers in {lang}: {set(leftovers)}")
    return html


def main() -> None:
    (SITE / "index.html").write_text(render("en"), encoding="utf-8", newline="\n")
    (SITE / "ru").mkdir(exist_ok=True)
    (SITE / "ru" / "index.html").write_text(render("ru"), encoding="utf-8", newline="\n")
    print("Built research-site/index.html and research-site/ru/index.html")


if __name__ == "__main__":
    main()
