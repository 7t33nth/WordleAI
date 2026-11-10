"""Prepare the versioned Russian five-letter dictionary (``ru_5_v1``).

Answers are the most frequent five-letter words in the FrequencyWords
``ru_50k`` list that are also present in the full Russian word list.  Guesses are
every five-letter word from ``danakt/russian-words``.  Both sources are real-word
lists distributed under the MIT license.

Spelling policy for this dataset version: Unicode NFC, lowercase, and **ё -> е**
(``variant_b`` in the project plan).  The game alphabet therefore excludes ``ё``;
the conversion is applied identically to both dictionaries, user input, the
pattern matrix and training data through ``configs/languages/ru.yaml``.

Usage:
    python scripts/prepare_russian.py
    python scripts/prepare_russian.py --force
"""

from __future__ import annotations

import argparse
import hashlib
import re
import unicodedata
import urllib.request
from collections.abc import Iterable
from datetime import date
from pathlib import Path

import yaml

FREQUENCY_URL = (
    "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/ru/ru_50k.txt"
)
WORDS_URL = "https://raw.githubusercontent.com/danakt/russian-words/master/russian.txt"
USER_AGENT = "wordle-ai-research/0.1 (+russian dictionary preparation)"
USER_AGENT_HEADERS = {"User-Agent": USER_AGENT}
DEFAULT_ANSWER_COUNT = 500
DEFAULT_WORD_LENGTH = 5
# After ё -> е normalization the alphabet has 32 letters.  ``ё`` is not a game
# unit in this dataset version, so it is deliberately absent here.
RUSSIAN_ALPHABET = "абвгдежзийклмнопрстуфхцчшщъыьэюя"


def download_bytes(url: str) -> bytes:
    request = urllib.request.Request(url, headers=USER_AGENT_HEADERS)
    with urllib.request.urlopen(request, timeout=180) as response:
        return response.read()


def normalize(line: str) -> str:
    """Apply the documented Russian spelling policy to one raw token."""
    normalized = unicodedata.normalize("NFC", line.strip()).lower()
    return unicodedata.normalize("NFC", normalized.replace("ё", "е"))


def sha256_of_words(words: Iterable[str]) -> str:
    payload = "\n".join(words) + "\n"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def sha256_of_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def write_words(path: Path, words: list[str]) -> None:
    path.write_text("\n".join(words) + "\n", encoding="utf-8", newline="\n")


def parse_frequency_words(text: str, pattern: re.Pattern[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) != 2:
            continue
        word = normalize(parts[0])
        if not pattern.fullmatch(word):
            continue
        try:
            counts[word] = int(parts[1])
        except ValueError:
            continue
    return counts


def parse_valid_words(text: str, pattern: re.Pattern[str]) -> set[str]:
    words = set()
    for line in text.splitlines():
        word = normalize(line)
        if pattern.fullmatch(word):
            words.add(word)
    return words


def build(
    output_dir: Path,
    *,
    force: bool,
    retrieved_at: str,
    answer_count: int,
    word_length: int,
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = output_dir / "manifest.yaml"
    if manifest_path.exists() and not force:
        raise SystemExit("Output files already exist; pass --force to overwrite.")

    pattern = re.compile(rf"^[а-я]{{{word_length}}}$")
    frequency_bytes = download_bytes(FREQUENCY_URL)
    words_bytes = download_bytes(WORDS_URL)
    frequency = parse_frequency_words(frequency_bytes.decode("utf-8"), pattern)
    valid_words = parse_valid_words(words_bytes.decode("cp1251"), pattern)

    # Only frequency words that also occur in the real-word list may be answers.
    # This keeps Answer dictionary a genuine subset of Guess dictionary instead
    # of silently accepting tokens that are not in the word source.
    candidates = sorted(
        ((count, word) for word, count in frequency.items() if word in valid_words),
        key=lambda item: (-item[0], item[1]),
    )
    if len(candidates) < answer_count:
        raise SystemExit(
            f"Only {len(candidates)} valid {word_length}-letter answer candidates; "
            f"need {answer_count}"
        )
    answers = sorted({word for _, word in candidates[:answer_count]})
    guesses = sorted(valid_words | set(answers))
    if not set(answers) <= set(guesses):
        raise SystemExit("Answer dictionary is not a subset of the guess dictionary")
    if any("ё" in word for word in answers + guesses):
        raise SystemExit("ё -> е normalization did not remove all ё characters")
    if any(len(word) != word_length for word in answers + guesses):
        raise SystemExit("Dictionary contains a word with the wrong number of units")

    answers_path = output_dir / f"answers_{word_length}.txt"
    guesses_path = output_dir / f"guesses_{word_length}.txt"
    write_words(answers_path, answers)
    write_words(guesses_path, guesses)

    entries = {
        str(word_length): {
            "answers_file": answers_path.name,
            "guesses_file": guesses_path.name,
            "answer_count": len(answers),
            "guess_count": len(guesses),
            "answers_sha256": sha256_of_words(answers),
            "guesses_sha256": sha256_of_words(guesses),
        }
    }
    manifest = {
        "dataset_id": "ru_5",
        "version": "ru_5_2026_v1",
        "language": "ru",
        "retrieved_at": retrieved_at,
        "description": (
            "Russian five-letter research dictionaries. Answers are the most "
            "frequent five-letter words in FrequencyWords ru_50k that also occur "
            "in danakt/russian-words; guesses are every five-letter word in "
            "danakt/russian-words. Dataset version ru_5_2026_v1 uses variant B "
            "(ё -> е)."
        ),
        "sources": [
            {
                "role": "answer_frequency",
                "url": FREQUENCY_URL,
                "author": "Hermit Dave / FrequencyWords contributors",
                "license": "MIT",
                "encoding": "UTF-8",
                "sha256": sha256_of_bytes(frequency_bytes),
            },
            {
                "role": "guess_validity",
                "url": WORDS_URL,
                "author": "Danakt Frost / russian-words contributors",
                "license": "MIT",
                "encoding": "windows-1251",
                "sha256": sha256_of_bytes(words_bytes),
            },
        ],
        "license": {
            "status": "permissive",
            "note": (
                "FrequencyWords and danakt/russian-words are distributed under "
                "the MIT license. Attribution and the original license terms are "
                "retained in this manifest. The project's MIT license applies to "
                "source code, not to the word lists themselves."
            ),
        },
        "spelling_policy": {
            "variant": "B",
            "description": "ё is normalized to е for this dataset version",
            "normalization_order": "Unicode NFC -> lowercase -> ё -> е -> Unicode NFC",
            "alphabet": RUSSIAN_ALPHABET,
            "alphabet_excludes": "ё",
            "applies_to": [
                "answer_dictionary",
                "guess_dictionary",
                "user_input",
                "pattern_matrix",
                "training_data",
            ],
        },
        "preparation": {
            "normalization": "Unicode NFC, strip, lowercase, ё -> е",
            "source_encoding": {
                "answer_frequency": "UTF-8",
                "guess_validity": "windows-1251",
            },
            "validation": f"each word matches ^[а-я]{{{word_length}}}$ after normalization; duplicates removed",
            "answer_selection": (
                "top N words by FrequencyWords count that are also present in "
                "danakt/russian-words; N is recorded in answer_limit"
            ),
            "answer_order": "lexicographic",
            "guess_order": "lexicographic union of answers and valid source words",
            "answer_limit": answer_count,
            "frequency_candidates_after_source_filter": len(candidates),
            "source_words_after_filter": len(valid_words),
        },
        "entries": entries,
    }
    manifest_path.write_text(
        yaml.safe_dump(manifest, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
        newline="\n",
    )
    print(
        f"length={word_length}: answers={len(answers)} guesses={len(guesses)} "
        f"answers_sha256={entries[str(word_length)]['answers_sha256']}"
    )
    print(f"written: {output_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "ru" / "ru_5_v1",
    )
    parser.add_argument("--force", action="store_true", help="overwrite existing files")
    parser.add_argument(
        "--retrieved-at",
        default=date.today().isoformat(),
        help="date recorded as the retrieval date (YYYY-MM-DD)",
    )
    parser.add_argument(
        "--answer-count",
        type=int,
        default=DEFAULT_ANSWER_COUNT,
        help="number of most frequent answer words to keep",
    )
    parser.add_argument(
        "--word-length",
        type=int,
        default=DEFAULT_WORD_LENGTH,
        help="word length for this dataset entry",
    )
    args = parser.parse_args()
    if args.answer_count < 1:
        raise SystemExit("--answer-count must be positive")
    if args.word_length < 1:
        raise SystemExit("--word-length must be positive")
    build(
        args.output_dir,
        force=args.force,
        retrieved_at=args.retrieved_at,
        answer_count=args.answer_count,
        word_length=args.word_length,
    )


if __name__ == "__main__":
    main()
