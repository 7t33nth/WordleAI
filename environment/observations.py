"""Fixed-size observations and candidate/word feature tables.

The observation is deliberately configuration-driven rather than hard-coded
for five English letters.  It combines structured constraints (greens, yellow
position bans, letter-count bounds) with aggregate features of the current
candidate set and a short history of guesses/patterns.  The action mask is kept
separate so that it can be passed to ``MaskablePPO`` or to the
candidate-conditioned scorer without leaking illegal actions into the policy.

Observation layout (all values are float32):

===============  ====================================================
block            contents
===============  ====================================================
scalars          remaining attempts, attempts used, candidate count,
                 log candidate count, mode one-hot (3)
green            ``L * A`` one-hot green letters
yellow           ``L * A`` yellow position bans
min counts       ``A`` lower bounds, normalized by ``max_attempts``
max counts       ``A`` upper bounds or ``-1`` when unknown
letter freq      ``A`` candidate letter frequencies
position freq    ``L * A`` candidate positional frequencies
history          ``max_attempts * L * (A + 3)`` guess one-hot plus
                 pattern one-hot for each attempt slot
===============  ====================================================
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import NDArray

from wordle.errors import EmptyActionMaskError, WordleAIError
from wordle.patterns import decode_pattern

if TYPE_CHECKING:  # pragma: no cover - typing only
    from wordle.config import GameConfig
    from wordle.game import GameStateView

OBSERVATION_VERSION = "wordle-ai/observation-v1"
PADDED_OBSERVATION_VERSION = "wordle-ai/observation-v2"
MODE_ORDER = ("normal", "hard", "strict_candidate")
SCALAR_FEATURES = 2 + 2 + len(MODE_ORDER)
LENGTH_SCALAR_FEATURES = 2
RELATION_BASE_FEATURES = 9


@dataclass(frozen=True)
class ObservationSpec:
    """Metadata needed to reproduce and validate an observation vector.

    ``padded_word_length`` allows one model to consume configurations with
    different word lengths.  The original fixed-length layout is unchanged when
    padding is not requested (``padded_word_length`` equals ``word_length`` and
    ``length_features`` is zero).
    """

    word_length: int
    alphabet: tuple[str, ...]
    max_attempts: int
    mode: str
    padded_word_length: int | None = None
    length_features: int = 0

    def __post_init__(self) -> None:
        if self.padded_length < self.word_length:
            raise ValueError("padded_word_length must be at least word_length")
        if self.length_features not in (0, LENGTH_SCALAR_FEATURES):
            raise ValueError(f"length_features must be 0 or {LENGTH_SCALAR_FEATURES}")

    @property
    def alphabet_size(self) -> int:
        return len(self.alphabet)

    @property
    def padded_length(self) -> int:
        return self.padded_word_length or self.word_length

    @property
    def version(self) -> str:
        return PADDED_OBSERVATION_VERSION if self.length_features else OBSERVATION_VERSION

    @property
    def dimension(self) -> int:
        length = self.padded_length
        alphabet = self.alphabet_size
        scalars = SCALAR_FEATURES + self.length_features
        constraints = 2 * length * alphabet + 2 * alphabet
        candidate = alphabet + length * alphabet
        history = self.max_attempts * length * (alphabet + 3)
        return scalars + constraints + candidate + history

    @property
    def relation_dimension(self) -> int:
        """Dimension of the per-candidate relation features."""
        return RELATION_BASE_FEATURES + self.alphabet_size

    def to_dict(self) -> dict:
        return {
            "version": self.version,
            "word_length": self.word_length,
            "padded_word_length": self.padded_length,
            "length_features": self.length_features,
            "alphabet": list(self.alphabet),
            "max_attempts": self.max_attempts,
            "mode": self.mode,
            "dimension": self.dimension,
            "relation_dimension": self.relation_dimension,
        }


@dataclass(frozen=True)
class StateFeatureParts:
    """Observation blocks needed to recompute candidate relation features."""

    green: NDArray[np.bool_]
    yellow: NDArray[np.bool_]
    min_counts: NDArray[np.float32]
    max_counts: NDArray[np.float32]
    letter_frequency: NDArray[np.float32]
    position_frequency: NDArray[np.float32]


class FeatureTable:
    """Precomputed word features and encoders for one game configuration.

    Building this table is cheap compared with the pattern matrix, but it is
    intentionally kept separate so that an environment, a solver and a BC
    training loop can share exactly the same encoding.
    """

    def __init__(
        self,
        config: GameConfig,
        *,
        padded_length: int | None = None,
        length_features: int | None = None,
    ) -> None:
        self.config = config
        self.word_length = config.word_length
        self.padded_length = max(
            self.word_length,
            int(padded_length) if padded_length is not None else self.word_length,
        )
        if length_features is None:
            length_features = (
                0 if self.padded_length == self.word_length else LENGTH_SCALAR_FEATURES
            )
        self.length_features = int(length_features)
        self.alphabet = tuple(config.language.alphabet)
        self.alphabet_size = len(self.alphabet)
        self.alphabet_index = {unit: index for index, unit in enumerate(self.alphabet)}
        self.pad_index = self.alphabet_size
        self.vocabulary_size = self.alphabet_size + 1
        self.n_guesses = config.n_guesses
        self.n_answers = config.n_answers

        self.guess_token_ids = self._encode_words(config.guess_words, config.guess_units)
        self.answer_token_ids = self._encode_words(config.answer_words, config.answer_units)
        self.guess_presence, self.guess_counts, self.guess_repeats = self._word_statistics(
            self.guess_token_ids
        )
        self.answer_presence, self.answer_counts, self.answer_repeats = self._word_statistics(
            self.answer_token_ids
        )

        self.guess_to_answer = np.full(self.n_guesses, -1, dtype=np.int32)
        for answer_index, word in enumerate(config.answer_words):
            guess_index = config.guess_index.get(word)
            if guess_index is not None:
                self.guess_to_answer[guess_index] = answer_index

        self.spec = ObservationSpec(
            word_length=self.word_length,
            alphabet=self.alphabet,
            max_attempts=config.max_attempts,
            mode=config.mode,
            padded_word_length=self.padded_length,
            length_features=self.length_features,
        )
        self.observation_version = self.spec.version
        self.observation_dim = self.spec.dimension
        self.relation_dim = self.spec.relation_dimension
        self._layout = self._build_layout()

    # ------------------------------------------------------------------
    # Construction helpers
    # ------------------------------------------------------------------
    def _encode_words(
        self,
        words: tuple[str, ...],
        units: tuple[tuple[str, ...], ...],
    ) -> NDArray[np.int64]:
        token_ids = np.full((len(words), self.padded_length), self.pad_index, dtype=np.int64)
        for index, word_units in enumerate(units):
            if len(word_units) != self.word_length:
                raise WordleAIError(
                    f"Word {words[index]!r} has {len(word_units)} units; "
                    f"expected {self.word_length}"
                )
            for position, unit in enumerate(word_units):
                token_id = self.alphabet_index.get(unit)
                if token_id is None:
                    raise WordleAIError(
                        f"Word {words[index]!r} contains {unit!r} outside the configured alphabet"
                    )
                token_ids[index, position] = token_id
        return token_ids

    def _word_statistics(
        self, token_ids: NDArray[np.int64]
    ) -> tuple[NDArray[np.float32], NDArray[np.float32], NDArray[np.float32]]:
        n_words = token_ids.shape[0]
        presence = np.zeros((n_words, self.alphabet_size), dtype=np.float32)
        counts = np.zeros((n_words, self.alphabet_size), dtype=np.float32)
        repeats = np.zeros(n_words, dtype=np.float32)
        for index in range(n_words):
            row = token_ids[index]
            valid = row[row < self.alphabet_size]
            if valid.size == 0:
                continue
            unique, unique_counts = np.unique(valid, return_counts=True)
            presence[index, unique] = 1.0
            counts[index, unique] = unique_counts.astype(np.float32)
            repeats[index] = float(valid.size - unique.size)
        return presence, counts, repeats

    def _build_layout(self) -> dict[str, tuple[int, int]]:
        length = self.padded_length
        alphabet = self.alphabet_size
        cursor = 0
        layout: dict[str, tuple[int, int]] = {}

        def allocate(name: str, size: int) -> None:
            nonlocal cursor
            layout[name] = (cursor, cursor + size)
            cursor += size

        allocate("scalars", SCALAR_FEATURES + self.length_features)
        allocate("green", length * alphabet)
        allocate("yellow", length * alphabet)
        allocate("min_counts", alphabet)
        allocate("max_counts", alphabet)
        allocate("letter_frequency", alphabet)
        allocate("position_frequency", length * alphabet)
        allocate("history", self.config.max_attempts * length * (alphabet + 3))
        if cursor != self.observation_dim:
            raise AssertionError(
                f"Observation layout has size {cursor}, expected {self.observation_dim}"
            )
        return layout

    def slice(self, name: str) -> slice:
        start, stop = self._layout[name]
        return slice(start, stop)

    # ------------------------------------------------------------------
    # Candidate aggregate features
    # ------------------------------------------------------------------
    def candidate_frequency_features(
        self, candidate_indices: NDArray[np.integer]
    ) -> tuple[NDArray[np.float32], NDArray[np.float32]]:
        """Return candidate letter frequencies and positional frequencies."""
        n_candidates = len(candidate_indices)
        if n_candidates == 0:
            raise EmptyActionMaskError("Cannot encode an empty candidate set")

        presence = self.answer_presence[candidate_indices]
        letter_frequency = presence.mean(axis=0, dtype=np.float32)
        tokens = self.answer_token_ids[candidate_indices]
        position_frequency = np.zeros((self.padded_length, self.alphabet_size), dtype=np.float32)
        for position in range(self.word_length):
            np.add.at(position_frequency[position], tokens[:, position], 1.0)
        position_frequency /= float(n_candidates)
        return letter_frequency.astype(np.float32), position_frequency

    def candidate_mask(self, candidate_indices: NDArray[np.integer]) -> NDArray[np.bool_]:
        mask = np.zeros(self.n_answers, dtype=np.bool_)
        mask[candidate_indices] = True
        return mask

    def legal_action_mask(self, state: GameStateView) -> NDArray[np.bool_]:
        mask = np.zeros(self.n_guesses, dtype=np.bool_)
        mask[state.legal_guess_indices] = True
        return mask

    # ------------------------------------------------------------------
    # Observation encoding
    # ------------------------------------------------------------------
    def encode_observation(self, state: GameStateView) -> NDArray[np.float32]:
        config = self.config
        length = self.word_length
        padding = self.padded_length
        alphabet = self.alphabet_size
        observation = np.zeros(self.observation_dim, dtype=np.float32)

        cursor = 0
        observation[cursor] = state.remaining_attempts / config.max_attempts
        cursor += 1
        observation[cursor] = state.attempts_used / config.max_attempts
        cursor += 1
        observation[cursor] = state.n_candidates / config.n_answers
        cursor += 1
        observation[cursor] = np.log1p(state.n_candidates) / np.log1p(config.n_answers)
        cursor += 1
        mode_index = MODE_ORDER.index(config.mode)
        observation[cursor + mode_index] = 1.0
        cursor += len(MODE_ORDER)
        if self.length_features:
            observation[cursor] = length / padding
            observation[cursor + 1] = (padding - length) / padding
            cursor += self.length_features

        constraints = state.constraints
        green_start, _ = self._layout["green"]
        for position, letter in enumerate(constraints.green):
            if letter is None:
                continue
            observation[green_start + position * alphabet + self.alphabet_index[letter]] = 1.0

        yellow_start, _ = self._layout["yellow"]
        for position, banned in enumerate(constraints.yellow_banned):
            for letter in banned:
                observation[yellow_start + position * alphabet + self.alphabet_index[letter]] = 1.0

        min_start, _ = self._layout["min_counts"]
        max_start, _ = self._layout["max_counts"]
        for letter_index, letter in enumerate(self.alphabet):
            observation[min_start + letter_index] = (
                constraints.min_count(letter) / config.max_attempts
            )
            maximum = constraints.max_count(letter)
            observation[max_start + letter_index] = (
                -1.0 if maximum is None else maximum / config.max_attempts
            )

        letter_frequency, position_frequency = self.candidate_frequency_features(
            state.candidate_indices
        )
        letter_start, _ = self._layout["letter_frequency"]
        observation[letter_start : letter_start + alphabet] = letter_frequency
        position_start, _ = self._layout["position_frequency"]
        observation[position_start : position_start + padding * alphabet] = (
            position_frequency.reshape(-1)
        )

        history_start, _ = self._layout["history"]
        slot_size = padding * (alphabet + 3)
        legacy_history = self.observation_version == OBSERVATION_VERSION
        guess_stride = (alphabet + 3) if legacy_history else alphabet
        pattern_offset = (length if legacy_history else padding) * alphabet
        records = state.records[-config.max_attempts :]
        for slot, record in enumerate(records):
            base = history_start + slot * slot_size
            units = config.split_word(record.word)
            for position, unit in enumerate(units):
                observation[base + position * guess_stride + self.alphabet_index[unit]] = 1.0
            pattern_base = base + pattern_offset
            for position, signal in enumerate(decode_pattern(record.pattern, length)):
                observation[pattern_base + position * 3 + signal] = 1.0

        return observation

    def unpack_observation(
        self,
        observation: NDArray[np.float32],
        candidate_mask: NDArray[np.bool_],
    ) -> StateFeatureParts:
        """Recover the observation blocks used by relation features."""
        if observation.shape != (self.observation_dim,):
            raise ValueError(
                f"Observation has shape {observation.shape}; expected ({self.observation_dim},)"
            )
        length = self.padded_length
        alphabet = self.alphabet_size
        green = observation[self.slice("green")].reshape(length, alphabet) > 0.5
        yellow = observation[self.slice("yellow")].reshape(length, alphabet) > 0.5
        min_counts = observation[self.slice("min_counts")].copy() * self.config.max_attempts
        raw_max = observation[self.slice("max_counts")].copy()
        max_counts = np.where(raw_max < 0.0, -1.0, raw_max * self.config.max_attempts)
        letter_frequency = observation[self.slice("letter_frequency")].copy()
        position_frequency = observation[self.slice("position_frequency")].reshape(length, alphabet)
        # Candidate mask is accepted for API symmetry and future validation.
        if candidate_mask.shape != (self.n_answers,):
            raise ValueError(
                f"Candidate mask has shape {candidate_mask.shape}; expected ({self.n_answers},)"
            )
        return StateFeatureParts(
            green=green,
            yellow=yellow,
            min_counts=min_counts,
            max_counts=max_counts,
            letter_frequency=letter_frequency,
            position_frequency=position_frequency,
        )

    # ------------------------------------------------------------------
    # Candidate relation features
    # ------------------------------------------------------------------
    def candidate_relation_features(
        self,
        state: GameStateView,
        guess_indices: NDArray[np.integer] | None = None,
    ) -> NDArray[np.float32]:
        constraints = state.constraints
        length = self.word_length
        alphabet = self.alphabet_size

        green = np.zeros((length, alphabet), dtype=np.bool_)
        yellow = np.zeros((length, alphabet), dtype=np.bool_)
        for position, letter in enumerate(constraints.green):
            if letter is not None:
                green[position, self.alphabet_index[letter]] = True
        for position, banned in enumerate(constraints.yellow_banned):
            for letter in banned:
                yellow[position, self.alphabet_index[letter]] = True

        min_counts = np.array(
            [constraints.min_count(letter) for letter in self.alphabet], dtype=np.float32
        )
        max_counts = np.array(
            [
                -1.0 if constraints.max_count(letter) is None else constraints.max_count(letter)
                for letter in self.alphabet
            ],
            dtype=np.float32,
        )
        letter_frequency, position_frequency = self.candidate_frequency_features(
            state.candidate_indices
        )
        mask = self.candidate_mask(state.candidate_indices)
        return self._relation_features(
            green=green,
            yellow=yellow,
            min_counts=min_counts,
            max_counts=max_counts,
            letter_frequency=letter_frequency,
            position_frequency=position_frequency,
            candidate_mask=mask,
            guess_indices=guess_indices,
        )

    def relation_features_from_observation(
        self,
        observation: NDArray[np.float32],
        candidate_mask: NDArray[np.bool_],
        guess_indices: NDArray[np.integer] | None = None,
    ) -> NDArray[np.float32]:
        parts = self.unpack_observation(observation, candidate_mask)
        return self._relation_features(
            green=parts.green,
            yellow=parts.yellow,
            min_counts=parts.min_counts,
            max_counts=parts.max_counts,
            letter_frequency=parts.letter_frequency,
            position_frequency=parts.position_frequency,
            candidate_mask=candidate_mask,
            guess_indices=guess_indices,
        )

    def _relation_features(
        self,
        *,
        green: NDArray[np.bool_],
        yellow: NDArray[np.bool_],
        min_counts: NDArray[np.float32],
        max_counts: NDArray[np.float32],
        letter_frequency: NDArray[np.float32],
        position_frequency: NDArray[np.float32],
        candidate_mask: NDArray[np.bool_],
        guess_indices: NDArray[np.integer] | None,
    ) -> NDArray[np.float32]:
        if guess_indices is None:
            guess_indices = np.arange(self.n_guesses, dtype=np.int64)
        guess_indices = np.asarray(guess_indices, dtype=np.int64)
        n_guesses = guess_indices.size
        length = self.word_length

        green = green[:length]
        yellow = yellow[:length]
        position_frequency = position_frequency[:length]
        tokens = self.guess_token_ids[guess_indices][:, :length]
        presence = self.guess_presence[guess_indices]
        counts = self.guess_counts[guess_indices]
        positions = np.arange(length, dtype=np.int64)

        green_hits = green[positions[np.newaxis, :], tokens].sum(axis=1) / length
        yellow_hits = yellow[positions[np.newaxis, :], tokens].sum(axis=1) / length

        required = min_counts > 0.0
        if required.any():
            min_ok = (counts[:, required] >= min_counts[required][np.newaxis, :]).mean(axis=1)
        else:
            min_ok = np.ones(n_guesses, dtype=np.float32)

        bounded = max_counts >= 0.0
        if bounded.any():
            max_violations = (counts[:, bounded] > max_counts[bounded][np.newaxis, :]).mean(axis=1)
        else:
            max_violations = np.zeros(n_guesses, dtype=np.float32)

        answer_of_guess = self.guess_to_answer[guess_indices]
        is_candidate = np.zeros(n_guesses, dtype=np.bool_)
        valid = answer_of_guess >= 0
        is_candidate[valid] = candidate_mask[answer_of_guess[valid]]

        known_letters = green.any(axis=0) | (min_counts > 0.0) | yellow.any(axis=0)
        new_letters = ~known_letters
        if new_letters.any():
            new_letter_fraction = presence[:, new_letters].mean(axis=1)
        else:
            new_letter_fraction = np.zeros(n_guesses, dtype=np.float32)

        repeated_fraction = self.guess_repeats[guess_indices] / length
        letter_frequency_score = presence @ letter_frequency
        position_frequency_score = position_frequency[positions[np.newaxis, :], tokens].mean(axis=1)

        features = np.column_stack(
            [
                green_hits,
                yellow_hits,
                min_ok,
                max_violations,
                is_candidate.astype(np.float32),
                new_letter_fraction,
                repeated_fraction,
                letter_frequency_score,
                position_frequency_score,
                presence,
            ]
        )
        if features.shape != (n_guesses, self.relation_dim):
            raise AssertionError(
                f"Relation feature shape {features.shape} does not match "
                f"({n_guesses}, {self.relation_dim})"
            )
        return features.astype(np.float32, copy=False)
