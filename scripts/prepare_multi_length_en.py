"""Prepare the English multi-length dictionary version (4, 6 and 7 letters).

Answer candidates are the most frequent words of each length in the
FrequencyWords English 50k list.  The guess dictionary is the union of those
answers and every word of the same length from ``dwyl/english-words``.  Both
sources are real-word lists with explicit licenses (MIT and Unlicense).

Usage:
    python scripts/prepare_multi_length_en.py
    python scripts/prepare_multi_length_en.py --force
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
    "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt"
)
WORDS_URL = "https://raw.githubusercontent.com/dwyl/english-words/master/words_alpha.txt"
USER_AGENT = "wordle-ai-research/0.1 (+multi-length dictionary preparation)"
DEFAULT_ANSWER_COUNTS = {4: 500, 6: 700, 7: 700}
USER_AGENT_HEADERS = {"User-Agent": USER_AGENT}


def download(url: str) -> str:
    request = urllib.request.Request(url, headers=USER_AGENT_HEADERS)
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read().decode("utf-8")


def normalize(line: str) -> str:
    return unicodedata.normalize("NFC", line.strip()).lower()


def sha256_of_words(words: Iterable[str]) -> str:
    payload = "\n".join(words) + "\n"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def write_words(path: Path, words: list[str]) -> None:
    path.write_text("\n".join(words) + "\n", encoding="utf-8", newline="\n")


def parse_frequency_words(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) != 2:
            continue
        word = normalize(parts[0])
        if not word:
            continue
        try:
            counts[word] = int(parts[1])
        except ValueError:
            continue
    return counts


def parse_valid_words(text: str) -> set[str]:
    words = set()
    for line in text.splitlines():
        word = normalize(line)
        if word:
            words.add(word)
    return words


def build(
    output_dir: Path,
    *,
    force: bool,
    retrieved_at: str,
    answer_counts: dict[int, int],
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = output_dir / "manifest.yaml"
    if manifest_path.exists() and not force:
        raise SystemExit("Output files already exist; pass --force to overwrite.")

    frequency = parse_frequency_words(download(FREQUENCY_URL))
    valid_words = parse_valid_words(download(WORDS_URL))

    entries: dict[str, dict[str, object]] = {}
    for length, answer_limit in sorted(answer_counts.items()):
        pattern = re.compile(rf"^[a-z]{{{length}}}$")
        candidates = sorted(
            ((count, word) for word, count in frequency.items() if pattern.fullmatch(word)),
            key=lambda item: (-item[0], item[1]),
        )
        answers = sorted({word for _, word in candidates[:answer_limit]})
        if len(answers) < answer_limit:
            raise SystemExit(
                f"Only {len(answers)} valid {length}-letter answer candidates; need {answer_limit}"
            )
        source_guesses = {word for word in valid_words if pattern.fullmatch(word)}
        guesses = sorted(source_guesses | set(answers))
        if len(guesses) < len(answers):
            raise SystemExit("Answer dictionary is not a subset of the guess dictionary")

        answers_path = output_dir / f"answers_{length}.txt"
        guesses_path = output_dir / f"guesses_{length}.txt"
        write_words(answers_path, answers)
        write_words(guesses_path, guesses)
        entries[str(length)] = {
            "answers_file": answers_path.name,
            "guesses_file": guesses_path.name,
            "answer_count": len(answers),
            "guess_count": len(guesses),
            "answers_sha256": sha256_of_words(answers),
            "guesses_sha256": sha256_of_words(guesses),
        }
        print(
            f"length={length}: answers={len(answers)} guesses={len(guesses)} "
            f"answers_sha256={entries[str(length)]['answers_sha256']}"
        )

    manifest = {
        "dataset_id": "multi_length_en",
        "version": "multi_length_2026_v1",
        "language": "en",
        "retrieved_at": retrieved_at,
        "description": (
            "English multi-length research dictionaries. Answers are the most "
            "frequent words of each length in FrequencyWords en_50k; guesses are "
            "the union of those answers and all same-length words in "
            "dwyl/english-words. Length 7 is intended as a held-out transfer "
            "target for stage 6."
        ),
        "sources": [
            {
                "role": "answer_frequency",
                "url": FREQUENCY_URL,
                "author": "Hermit Dave / FrequencyWords contributors",
                "license": "MIT",
            },
            {
                "role": "guess_validity",
                "url": WORDS_URL,
                "author": "dwyl/english-words contributors",
                "license": "Unlicense",
            },
        ],
        "license": {
            "status": "permissive",
            "note": (
                "FrequencyWords is distributed under the MIT license; "
                "dwyl/english-words is released under the Unlicense. Attribution "
                "and the original license texts are retained in this manifest. "
                "The project's MIT license applies to source code, not to the "
                "word lists themselves."
            ),
        },
        "preparation": {
            "normalization": "Unicode NFC, strip, lowercase",
            "validation": "each word matches ^[a-z]{N}$; duplicates removed",
            "answer_selection": (
                "top N words by FrequencyWords count for each length; N is recorded in answer_limit"
            ),
            "answer_order": "lexicographic",
            "guess_order": "lexicographic union of answers and valid source words",
            "answer_limits": {
                str(length): limit for length, limit in sorted(answer_counts.items())
            },
        },
        "entries": entries,
    }
    manifest_path.write_text(
        yaml.safe_dump(manifest, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
        newline="\n",
    )
    print(f"written: {output_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "en" / "multi_length_v1",
    )
    parser.add_argument("--force", action="store_true", help="overwrite existing files")
    parser.add_argument(
        "--retrieved-at",
        default=date.today().isoformat(),
        help="date recorded as the retrieval date (YYYY-MM-DD)",
    )
    args = parser.parse_args()
    build(
        args.output_dir,
        force=args.force,
        retrieved_at=args.retrieved_at,
        answer_counts=DEFAULT_ANSWER_COUNTS,
    )


if __name__ == "__main__":
    main()
