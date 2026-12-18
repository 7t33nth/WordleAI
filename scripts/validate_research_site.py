#!/usr/bin/env python3
"""Validate the standalone research site before GitHub Pages deployment.

The site is intentionally plain HTML/CSS/JS, so this script checks the things
that a bundler would normally catch: required files, required sections, local
asset references, duplicate ids, placeholders, and safe external links.

It uses only the Python standard library and makes no network requests.
"""

from __future__ import annotations

import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "research-site"

REQUIRED_FILES = ("index.html", "styles.css", "app.js", "favicon.svg", ".nojekyll")
REQUIRED_SECTIONS = (
    "introduction",
    "problem",
    "methodology",
    "results",
    "generalization",
    "limitations",
    "reproducibility",
    "conclusion",
)
REQUIRED_TEXT = (
    "Behavioral cloning for Wordle",
    "From expert rollouts to a candidate scorer",
    "3.497",
    "3.491",
    "0.0057",
    "37.5",
    "96.3%",
    "233,443",
    "2.825",
    "93.3%",
    "96.0%",
)
PLACEHOLDERS = (
    "TODO",
    "FIXME",
    "REPLACE_ME",
    "example.com",
    "lorem ipsum",
    "your-org",
    "yourusername",
)


class SiteParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: set[str] = set()
        self.duplicate_ids: set[str] = set()
        self.references: list[tuple[str, str]] = []
        self.external_blank_links: list[dict[str, str]] = []
        self.anchor_targets: list[str] = []
        self.has_main = False
        self.has_title = False
        self.html_lang = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {key: value or "" for key, value in attrs}

        if tag == "html":
            self.html_lang = values.get("lang", "")
        elif tag == "main":
            self.has_main = True
        elif tag == "title":
            self.has_title = True

        element_id = values.get("id")
        if element_id:
            if element_id in self.ids:
                self.duplicate_ids.add(element_id)
            self.ids.add(element_id)

        if tag in {"a", "link", "script", "img", "source"}:
            reference = values.get("href") or values.get("src")
            if reference:
                self.references.append((tag, reference))
                if tag == "a" and reference.startswith("#"):
                    self.anchor_targets.append(reference[1:])
                if (
                    tag == "a"
                    and urlparse(reference).scheme in {"http", "https"}
                    and values.get("target") == "_blank"
                ):
                    self.external_blank_links.append(values)


def fail(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def check_required_files() -> None:
    for name in REQUIRED_FILES:
        path = SITE / name
        if not path.is_file():
            fail(f"missing required site file: research-site/{name}")
        # .nojekyll is intentionally empty: its presence is the signal.
        if name != ".nojekyll" and path.stat().st_size == 0:
            fail(f"empty required site file: research-site/{name}")


def check_local_reference(reference: str) -> None:
    if not reference or reference.startswith(("#", "mailto:", "tel:", "data:")):
        return

    parsed = urlparse(reference)
    if parsed.scheme in {"http", "https"}:
        return

    target = (SITE / parsed.path.lstrip("./")).resolve()
    try:
        target.relative_to(SITE.resolve())
    except ValueError:
        fail(f"local reference escapes research-site/: {reference}")

    if not target.exists():
        fail(f"broken local reference: {reference}")


def main() -> None:
    check_required_files()

    index = (SITE / "index.html").read_text(encoding="utf-8")
    parser = SiteParser()
    parser.feed(index)
    parser.close()

    if parser.html_lang != "en":
        fail('index.html must declare lang="en"')
    if not parser.has_title:
        fail("index.html is missing a <title>")
    if not parser.has_main:
        fail("index.html is missing a <main> landmark")

    for section in REQUIRED_SECTIONS:
        if section not in parser.ids:
            fail(f"missing required section id: #{section}")

    for anchor in parser.anchor_targets:
        if anchor and anchor not in parser.ids:
            fail(f"anchor points to a missing id: #{anchor}")

    for _tag, reference in parser.references:
        check_local_reference(reference)

    for link in parser.external_blank_links:
        rel = link.get("rel", "").lower().split()
        if "noopener" not in rel or "noreferrer" not in rel:
            fail(
                'external _blank link must use rel="noopener noreferrer": '
                f"{link.get('href', '<unknown>')}"
            )

    lowered = index.lower()
    for placeholder in PLACEHOLDERS:
        if placeholder.lower() in lowered:
            fail(f"placeholder text found: {placeholder}")

    for expected in REQUIRED_TEXT:
        if expected not in index:
            fail(f"verified content marker missing: {expected}")

    if parser.duplicate_ids:
        fail(f"duplicate ids: {', '.join(sorted(parser.duplicate_ids))}")

    print(
        "Research site validation passed: "
        f"{len(REQUIRED_FILES)} files, "
        f"{len(REQUIRED_SECTIONS)} sections, "
        f"{len(parser.references)} local/external references checked."
    )


if __name__ == "__main__":
    main()
