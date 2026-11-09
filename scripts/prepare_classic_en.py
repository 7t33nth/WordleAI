"""Prepare the classic English five-letter dictionary version.

The script downloads the widely circulated 2,315-answer / 12,972-guess
transcription of the classic Wordle word lists, normalizes the words, validates
them, writes deterministic text files, and records provenance and SHA-256
hashes in ``manifest.yaml``.

Usage:
    python scripts/prepare_classic_en.py
    python scripts/prepare_classic_en.py --force

The mirror does not declare an explicit data license. See data/README.md for the
licensing caveat. Do not treat the project's MIT license as covering this data.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import unicodedata
import urllib.request
from datetime import date
from pathlib import Path

import yaml

ANSWERS_URL = (
    "https://gist.githubusercontent.com/cfreshman/"
    "a03ef2cba789d8cf00c08f767e0fad7b/raw/wordle-answers-alphabetical.txt"
)
ALLOWED_GUESSES_URL = (
    "https://gist.githubusercontent.com/cfreshman/"
    "cdcdf777450c5b5301e439061d29694c/raw/wordle-allowed-guesses.txt"
)
EXPECTED_ANSWERS = 2315
EXPECTED_GUESSES = 12972
WORD_RE = re.compile(r"^[a-z]{5}$")
USER_AGENT = "wordle-ai-research/0.1 (+dictionary preparation script)"


def download(url: str) -> list[str]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        text = response.read().decode("utf-8")
    return text.splitlines()


def normalize_words(lines: list[str]) -> list[str]:
    words: list[str] = []
    for line in lines:
        word = unicodedata.normalize("NFC", line.strip()).lower()
        if not word:
            continue
        if not WORD_RE.fullmatch(word):
            raise ValueError(f"Unexpected word in source data: {line!r}")
        words.append(word)
    return words


def sha256_of_words(words: list[str]) -> str:
    payload = "\n".join(words) + "\n"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def write_words(path: Path, words: list[str]) -> None:
    path.write_text("\n".join(words) + "\n", encoding="utf-8", newline="\n")


def build(output_dir: Path, force: bool, retrieved_at: str) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    answers_path = output_dir / "answers_5.txt"
    guesses_path = output_dir / "guesses_5.txt"
    manifest_path = output_dir / "manifest.yaml"

    existing = [p for p in (answers_path, guesses_path, manifest_path) if p.exists()]
    if existing and not force:
        names = ", ".join(p.name for p in existing)
        raise SystemExit(f"Output files already exist ({names}); pass --force to overwrite.")

    raw_answers = normalize_words(download(ANSWERS_URL))
    raw_allowed = normalize_words(download(ALLOWED_GUESSES_URL))

    answers = sorted(set(raw_answers))
    guesses = sorted(set(raw_answers) | set(raw_allowed))

    if len(answers) != EXPECTED_ANSWERS:
        raise SystemExit(f"Expected {EXPECTED_ANSWERS} answers, got {len(answers)}")
    if len(guesses) != EXPECTED_GUESSES:
        raise SystemExit(f"Expected {EXPECTED_GUESSES} guesses, got {len(guesses)}")
    if not set(answers) <= set(guesses):
        raise SystemExit("Answer dictionary is not a subset of the guess dictionary")

    answers_hash = sha256_of_words(answers)
    guesses_hash = sha256_of_words(guesses)

    write_words(answers_path, answers)
    write_words(guesses_path, guesses)

    manifest = {
        "dataset_id": "classic_en_5",
        "version": "classic_2022_v1",
        "language": "en",
        "retrieved_at": retrieved_at,
        "description": (
            "Classic English five-letter Wordle word lists: 2,315 answers and "
            "12,972 allowed guesses. This is the historical configuration used "
            "by many public analyses and is kept for comparability with "
            "published baselines."
        ),
        "sources": [
            {
                "role": "answers",
                "url": ANSWERS_URL,
                "mirror": "cfreshman gist: wordle-answers-alphabetical.txt",
            },
            {
                "role": "allowed_guesses_excluding_answers",
                "url": ALLOWED_GUESSES_URL,
                "mirror": "cfreshman gist: wordle-allowed-guesses.txt",
            },
        ],
        "license": {
            "status": "unclear_upstream",
            "note": (
                "The mirrors do not declare an explicit license. The lists are "
                "widely circulated transcriptions of the original game data and "
                "are included here for non-commercial research and education. "
                "Redistribution or commercial use must be reviewed before a "
                "public release. The project's MIT license does not cover this "
                "data."
            ),
        },
        "preparation": {
            "normalization": "Unicode NFC, strip, lowercase",
            "validation": "each word matches ^[a-z]{5}$; duplicates removed",
            "answer_order": "lexicographic",
            "guess_order": "lexicographic union of answers and allowed guesses",
        },
        "entries": {
            "5": {
                "answers_file": "answers_5.txt",
                "guesses_file": "guesses_5.txt",
                "answer_count": len(answers),
                "guess_count": len(guesses),
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    manifest_path.write_text(
        yaml.safe_dump(manifest, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
        newline="\n",
    )

    print(f"answers: {len(answers)}  sha256={answers_hash}")
    print(f"guesses: {len(guesses)}  sha256={guesses_hash}")
    print(f"written: {output_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "en" / "classic_2022_v1",
    )
    parser.add_argument("--force", action="store_true", help="overwrite existing files")
    parser.add_argument(
        "--retrieved-at",
        default=date.today().isoformat(),
        help="date recorded as the retrieval date (YYYY-MM-DD)",
    )
    args = parser.parse_args()
    build(args.output_dir, args.force, args.retrieved_at)


if __name__ == "__main__":
    main()
