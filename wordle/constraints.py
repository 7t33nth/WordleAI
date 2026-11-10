"""Letter and position constraints derived from observed patterns."""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from .errors import WordleAIError
from .patterns import GREEN, GREY, YELLOW, decode_pattern
from .tokenizer import split_units

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .config import LanguageConfig


@dataclass(frozen=True)
class LetterConstraints:
    """Constraints relevant to Hard Mode action masks and state features.

    ``min_counts`` and ``max_counts`` are inferred from the number of confirmed
    (green/yellow) copies of a letter in each guess. A grey copy of a letter that
    also has confirmed copies imposes an upper bound, but does not ban the letter.
    """

    word_length: int
    alphabet: tuple[str, ...]
    green: tuple[str | None, ...]
    yellow_banned: tuple[frozenset[str], ...]
    min_counts: dict[str, int]
    max_counts: dict[str, int]

    def min_count(self, letter: str) -> int:
        return self.min_counts.get(letter, 0)

    def max_count(self, letter: str) -> int | None:
        return self.max_counts.get(letter)

    def describe(self) -> str:
        greens = "".join(letter if letter is not None else "." for letter in self.green)
        return f"green={greens}, min_counts={self.min_counts}, max_counts={self.max_counts}"


def derive_constraints(
    guess_patterns: Iterable[tuple[str, int]],
    language: LanguageConfig,
    word_length: int,
) -> LetterConstraints:
    """Derive constraints from an ordered sequence of ``(guess, pattern)`` pairs."""
    green: list[str | None] = [None] * word_length
    yellow_banned: list[set[str]] = [set() for _ in range(word_length)]
    min_counts: dict[str, int] = {}
    max_counts: dict[str, int] = {}

    for guess, pattern in guess_patterns:
        units = split_units(guess, language.tokenizer)
        if len(units) != word_length:
            raise WordleAIError(f"Guess {guess!r} has length {len(units)}; expected {word_length}")
        signals = decode_pattern(pattern, word_length)

        guess_counts = Counter(units)
        confirmed: Counter[str] = Counter()
        for position, (letter, signal) in enumerate(zip(units, signals, strict=True)):
            if signal == GREEN:
                existing = green[position]
                if existing is not None and existing != letter:
                    raise WordleAIError(
                        f"Inconsistent green constraints at position {position}: "
                        f"{existing!r} vs {letter!r}"
                    )
                green[position] = letter
                confirmed[letter] += 1
            elif signal == YELLOW:
                yellow_banned[position].add(letter)
                confirmed[letter] += 1
            elif signal != GREY:
                raise WordleAIError(f"Unknown signal {signal!r}")

        for letter, total in guess_counts.items():
            min_counts[letter] = max(min_counts.get(letter, 0), confirmed[letter])
            if confirmed[letter] < total:
                previous = max_counts.get(letter)
                inferred = confirmed[letter]
                max_counts[letter] = inferred if previous is None else min(previous, inferred)

    for letter, maximum in max_counts.items():
        if min_counts.get(letter, 0) > maximum:
            raise WordleAIError(
                f"Inconsistent count constraints for {letter!r}: "
                f"min={min_counts[letter]} > max={maximum}"
            )

    return LetterConstraints(
        word_length=word_length,
        alphabet=language.alphabet,
        green=tuple(green),
        yellow_banned=tuple(frozenset(letters) for letters in yellow_banned),
        min_counts=dict(min_counts),
        max_counts=dict(max_counts),
    )


def matches_hard_constraints_units(
    units: tuple[str, ...],
    constraints: LetterConstraints,
) -> bool:
    """Check ``hard_v1`` obligations for already-tokenized units.

    Only the obligations from section 11.1 of the project plan are applied:
    greens stay fixed, a yellow letter is present but banned from its previous
    position, and every letter appears at least as often as its confirmed
    green/yellow copies.  Grey-only upper bounds deliberately do not affect the
    Hard Mode action mask.
    """
    if len(units) != constraints.word_length:
        return False

    for position, required in enumerate(constraints.green):
        if required is not None and units[position] != required:
            return False
    for position, banned in enumerate(constraints.yellow_banned):
        if units[position] in banned:
            return False

    counts = Counter(units)
    for letter, minimum in constraints.min_counts.items():
        if counts.get(letter, 0) < minimum:
            return False
    return True


def matches_hard_constraints(
    word: str,
    constraints: LetterConstraints,
    language: LanguageConfig,
) -> bool:
    """Check the project's ``hard_v1`` obligations (not grey-position bans)."""
    units = split_units(word, language.tokenizer)
    return matches_hard_constraints_units(units, constraints)
