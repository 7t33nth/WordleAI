"""Pattern encoding, computation and precomputed pattern matrices.

A pattern is a sequence of signals per position:

* ``0`` grey  - the letter is not present (or all its copies are already used);
* ``1`` yellow - the letter is present but at another position;
* ``2`` green  - the letter matches exactly.

Patterns are encoded as little-endian base-3 integers:
``code = sum(signal[i] * 3**i)``. Position 0 is the least significant digit,
while :func:`pattern_str` displays position 0 first.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

from .errors import ConfigError

GREY = 0
YELLOW = 1
GREEN = 2
SIGNAL_COUNT = 3
PATTERN_VERSION = "two-pass-v1"
MAX_SUPPORTED_LENGTH = 40


def pattern_dtype(word_length: int) -> np.dtype:
    """Smallest unsigned NumPy dtype that stores every ``3**L`` pattern."""
    if word_length < 1:
        raise ConfigError("word_length must be positive")
    if word_length > MAX_SUPPORTED_LENGTH:
        raise ConfigError(
            f"word_length={word_length} exceeds the maximum supported length "
            f"({MAX_SUPPORTED_LENGTH}) for integer pattern storage"
        )
    return np.dtype(np.min_scalar_type(SIGNAL_COUNT**word_length - 1))


def encode_signals(signals: Sequence[int]) -> int:
    """Encode per-position signals into a base-3 integer."""
    code = 0
    for position, signal in enumerate(signals):
        value = int(signal)
        if value not in (GREY, YELLOW, GREEN):
            raise ValueError(f"Invalid signal {signal!r} at position {position}")
        code += value * (SIGNAL_COUNT**position)
    return code


def decode_pattern(code: int, word_length: int) -> tuple[int, ...]:
    """Decode a base-3 pattern integer into position-ordered signals."""
    if code < 0:
        raise ValueError("Pattern code must be non-negative")
    if code >= SIGNAL_COUNT**word_length:
        raise ValueError(f"Pattern code {code} does not fit length {word_length}")
    signals: list[int] = []
    for _ in range(word_length):
        signals.append(code % SIGNAL_COUNT)
        code //= SIGNAL_COUNT
    return tuple(signals)


def pattern_str(code: int, word_length: int) -> str:
    """Return a human-readable pattern string, position 0 first."""
    return "".join(str(signal) for signal in decode_pattern(code, word_length))


def parse_pattern(text: str) -> int:
    """Parse a pattern string such as ``"01210"`` into a code."""
    if not text:
        raise ValueError("Pattern string must not be empty")
    try:
        signals = [int(char) for char in text]
    except ValueError as exc:
        raise ValueError(f"Pattern must contain digits 0, 1 and 2 only: {text!r}") from exc
    return encode_signals(signals)


def compute_pattern(guess: str, answer: str) -> int:
    """Reference two-pass Wordle pattern implementation for equal-length words."""
    if len(guess) != len(answer):
        raise ValueError("guess and answer must have equal length")

    remaining: dict[str, int] = {}
    for letter in answer:
        remaining[letter] = remaining.get(letter, 0) + 1

    signals = [GREY] * len(guess)
    for position, (guess_letter, answer_letter) in enumerate(zip(guess, answer, strict=True)):
        if guess_letter == answer_letter:
            signals[position] = GREEN
            remaining[guess_letter] -= 1

    for position, guess_letter in enumerate(guess):
        if signals[position] == GREY and remaining.get(guess_letter, 0) > 0:
            signals[position] = YELLOW
            remaining[guess_letter] -= 1

    return encode_signals(signals)


def _word_units(
    words: Sequence[str], split_word: Callable[[str], Sequence[str]]
) -> list[tuple[str, ...]]:
    return [tuple(split_word(word)) for word in words]


def build_pattern_matrix(
    guesses: Sequence[str],
    answers: Sequence[str],
    *,
    word_length: int | None = None,
    split_word: Callable[[str], Sequence[str]] = tuple,
    progress: Callable[[int, int], None] | None = None,
) -> NDArray[np.unsignedinteger]:
    """Build the ``P[guess, answer]`` pattern matrix.

    ``split_word`` converts a dictionary word into game units. The default
    splits by Unicode code point, which is correct for English and Russian. A
    language with multi-code-point game units must pass its tokenizer.
    """
    if not guesses or not answers:
        raise ValueError("Both dictionaries must be non-empty")
    guess_units = _word_units(guesses, split_word)
    answer_units = _word_units(answers, split_word)
    lengths = {len(units) for units in guess_units} | {len(units) for units in answer_units}
    if len(lengths) != 1:
        raise ValueError(f"All words must have the same tokenized length; got {sorted(lengths)}")
    length = lengths.pop()
    if word_length is not None and word_length != length:
        raise ValueError(f"word_length={word_length} does not match tokenized length {length}")

    alphabet = sorted(
        {unit for units in guess_units for unit in units}
        | {unit for units in answer_units for unit in units}
    )
    symbol_index = {symbol: index for index, symbol in enumerate(alphabet)}
    alphabet_size = len(alphabet)

    answer_codes = np.array(
        [[symbol_index[unit] for unit in units] for units in answer_units],
        dtype=np.int32,
    )
    n_answers = answer_codes.shape[0]

    base_counts = np.zeros((n_answers, alphabet_size), dtype=np.int16)
    for symbol_index_value in range(alphabet_size):
        base_counts[:, symbol_index_value] = (answer_codes == symbol_index_value).sum(axis=1)

    dtype = pattern_dtype(length)
    n_patterns = SIGNAL_COUNT**length
    matrix = np.zeros((len(guess_units), n_answers), dtype=dtype)

    for guess_index, units in enumerate(guess_units):
        guess_codes = np.array([symbol_index[unit] for unit in units], dtype=np.int32)
        green = answer_codes == guess_codes[np.newaxis, :]
        remaining = base_counts.copy()
        for position in range(length):
            remaining[:, guess_codes[position]] -= green[:, position].astype(np.int16)

        signals = np.zeros((n_answers, length), dtype=np.int8)
        signals[green] = GREEN

        for position in range(length):
            symbol = guess_codes[position]
            yellow = (~green[:, position]) & (remaining[:, symbol] > 0)
            signals[yellow, position] = YELLOW
            remaining[yellow, symbol] -= 1

        codes = np.zeros(n_answers, dtype=dtype)
        for position in range(length):
            codes += signals[:, position].astype(dtype) * (SIGNAL_COUNT**position)
        matrix[guess_index] = codes

        if progress is not None and (
            guess_index + 1 == len(guess_units) or (guess_index + 1) % 1000 == 0
        ):
            progress(guess_index + 1, len(guess_units))

    if matrix.size and int(matrix.max()) >= n_patterns:
        raise AssertionError("Pattern matrix contains an out-of-range code")
    return matrix


@dataclass
class PatternMatrix:
    """Precomputed pattern lookup table with word indexes."""

    array: NDArray[np.unsignedinteger]
    guess_words: tuple[str, ...]
    answer_words: tuple[str, ...]
    word_length: int
    dictionary_fingerprint: str = ""
    pattern_version: str = PATTERN_VERSION
    _guess_index: dict[str, int] = field(default_factory=dict, init=False, repr=False)
    _answer_index: dict[str, int] = field(default_factory=dict, init=False, repr=False)

    def __post_init__(self) -> None:
        expected_shape = (len(self.guess_words), len(self.answer_words))
        if self.array.shape != expected_shape:
            raise ConfigError(
                f"Pattern matrix shape {self.array.shape} does not match {expected_shape}"
            )
        if self.array.dtype != pattern_dtype(self.word_length):
            raise ConfigError(
                f"Pattern matrix dtype {self.array.dtype} does not match length {self.word_length}"
            )
        self._guess_index = {word: index for index, word in enumerate(self.guess_words)}
        self._answer_index = {word: index for index, word in enumerate(self.answer_words)}
        self.array.flags.writeable = False

    @classmethod
    def from_config(
        cls,
        config,
        *,
        progress: Callable[[int, int], None] | None = None,
    ) -> PatternMatrix:
        array = build_pattern_matrix(
            config.guess_words,
            config.answer_words,
            word_length=config.word_length,
            split_word=config.split_word,
            progress=progress,
        )
        return cls(
            array=array,
            guess_words=config.guess_words,
            answer_words=config.answer_words,
            word_length=config.word_length,
            dictionary_fingerprint=config.dictionary_fingerprint,
        )

    @property
    def n_patterns(self) -> int:
        return SIGNAL_COUNT**self.word_length

    @property
    def n_guesses(self) -> int:
        return len(self.guess_words)

    @property
    def n_answers(self) -> int:
        return len(self.answer_words)

    @property
    def memory_bytes(self) -> int:
        return int(self.array.nbytes)

    def guess_index(self, word: str) -> int:
        try:
            return self._guess_index[word]
        except KeyError as exc:
            raise ConfigError(f"Guess {word!r} is not in the matrix") from exc

    def answer_index(self, word: str) -> int:
        try:
            return self._answer_index[word]
        except KeyError as exc:
            raise ConfigError(f"Answer {word!r} is not in the matrix") from exc

    def row(self, guess: str) -> NDArray[np.unsignedinteger]:
        return self.array[self.guess_index(guess)]

    def pattern_between(self, guess: str, answer: str) -> int:
        return int(self.array[self.guess_index(guess), self.answer_index(answer)])

    def filter_candidates(
        self,
        guess: str,
        pattern: int,
        candidate_indices: NDArray[np.integer],
    ) -> NDArray[np.integer]:
        """Filter answer indices by the observed pattern for ``guess``."""
        row = self.row(guess)
        keep = row[candidate_indices] == pattern
        return candidate_indices[keep]

    def candidate_mask(
        self,
        guess: str,
        pattern: int,
        candidate_indices: NDArray[np.integer],
    ) -> NDArray[np.bool_]:
        row = self.row(guess)
        return row == pattern

    def content_fingerprint(self) -> str:
        """SHA-256 of the matrix payload (used by cache diagnostics)."""
        digest = hashlib.sha256()
        digest.update(self.array.tobytes(order="C"))
        digest.update(self.pattern_version.encode("ascii"))
        return digest.hexdigest()
