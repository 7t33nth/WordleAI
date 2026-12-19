"""Neural solver backed by the candidate-conditioned PyTorch scorer."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

from environment.action_scoring import (
    CandidateScorer,
    ScorerConfig,
    load_scorer,
    resolve_device,
    select_actions,
)
from environment.observations import LENGTH_SCALAR_FEATURES, FeatureTable
from wordle.errors import EmptyActionMaskError
from wordle.game import GameStateView
from wordle.torch_runtime import import_torch

from .base import Solver

torch = import_torch()

# Guesses scored per forward pass; bounds the transient memory of one move.
_SCORE_CHUNK = 4096


class CandidateScorerSolver(Solver):
    """Select legal guesses by scoring state/candidate pairs.

    The model receives only the solver-visible state.  Legal actions come from
    the shared :class:`~environment.observations.FeatureTable`, so Normal Mode,
    strict-candidate mode and (later) Hard Mode use the same inference path.
    """

    name = "ml_candidate_scorer"

    def __init__(
        self,
        config,
        model: CandidateScorer,
        scorer_config: ScorerConfig,
        *,
        table: FeatureTable | None = None,
        device: str | torch.device | None = "auto",
        deterministic: bool = True,
        temperature: float = 1.0,
        seed: int | None = None,
    ) -> None:
        super().__init__(seed=seed)
        if temperature <= 0.0:
            raise ValueError("temperature must be positive")
        self.config = config
        self.device = resolve_device(device)
        self.model = model.to(self.device)
        self.model.eval()
        self.scorer_config = scorer_config
        self.table = (
            table
            if table is not None
            else FeatureTable(
                config,
                padded_length=scorer_config.sequence_length,
                length_features=(
                    None if scorer_config.max_word_length is None else LENGTH_SCALAR_FEATURES
                ),
            )
        )
        self.deterministic = deterministic
        self.temperature = float(temperature)
        self.metadata: dict[str, Any] = {}

        if scorer_config.observation_dim != self.table.observation_dim:
            raise ValueError("Scorer observation dimension does not match the feature table")
        if scorer_config.relation_dim != self.table.relation_dim:
            raise ValueError("Scorer relation dimension does not match the feature table")
        if scorer_config.sequence_length != self.table.padded_length:
            raise ValueError("Scorer sequence length does not match the feature table padding")
        if scorer_config.max_word_length is None:
            if scorer_config.word_length != self.table.word_length:
                raise ValueError("Scorer word length does not match the feature table")
        elif self.table.word_length > scorer_config.sequence_length:
            raise ValueError("Target word length exceeds the model's padded sequence length")
        if scorer_config.vocabulary_size != self.table.vocabulary_size:
            raise ValueError("Scorer vocabulary does not match the feature table")
        self._generator = self._make_generator(seed)

    @classmethod
    def from_checkpoint(
        cls,
        config,
        checkpoint: str | Path,
        *,
        table: FeatureTable | None = None,
        device: str | torch.device | None = "auto",
        deterministic: bool = True,
        temperature: float = 1.0,
        seed: int | None = None,
    ) -> CandidateScorerSolver:
        resolved = resolve_device(device)
        model, scorer_config, metadata = load_scorer(checkpoint, map_location=resolved)
        solver = cls(
            config,
            model,
            scorer_config,
            table=table,
            device=resolved,
            deterministic=deterministic,
            temperature=temperature,
            seed=seed,
        )
        solver.metadata = metadata
        return solver

    def _make_generator(self, seed: int | None) -> torch.Generator:
        generator = torch.Generator(device=self.device.type)
        if seed is not None:
            generator.manual_seed(int(seed))
        return generator

    def reset(self, seed: int | None = None) -> None:
        super().reset(seed)
        self._generator = self._make_generator(seed if seed is not None else self.seed)

    def _score_chunked(self, state: GameStateView, legal: np.ndarray) -> torch.Tensor:
        """Score ``legal`` guesses in blocks of ``_SCORE_CHUNK``, returning ``(1, K)`` logits.

        Every guess is scored independently of the others, so blocks give the same
        logits as one call while keeping the temporary tensors (token ids and relation
        features for tens of thousands of guesses) small.
        """
        observation = self.table.encode_observation(state)[np.newaxis, :]
        observation_tensor = torch.as_tensor(observation, device=self.device)
        parts: list[torch.Tensor] = []
        with torch.inference_mode():
            for start in range(0, legal.size, _SCORE_CHUNK):
                block = legal[start : start + _SCORE_CHUNK]
                token_ids = self.table.guess_token_ids[block][np.newaxis, :, :]
                relations = self.table.candidate_relation_features(state, block)[np.newaxis, :, :]
                parts.append(
                    self.model.forward_candidates(
                        observation_tensor,
                        torch.as_tensor(token_ids, device=self.device),
                        torch.as_tensor(relations, device=self.device),
                    )
                )
        return parts[0] if len(parts) == 1 else torch.cat(parts, dim=1)

    def score_legal_actions(self, state: GameStateView) -> tuple[np.ndarray, np.ndarray]:
        """Return ``(legal_guess_indices, logits)`` for diagnostics."""
        legal = np.asarray(state.legal_guess_indices, dtype=np.int64)
        if legal.size == 0:
            raise EmptyActionMaskError("No legal guesses are available")
        logits = self._score_chunked(state, legal)
        return legal, logits[0].detach().cpu().numpy()

    def select_guess(self, state: GameStateView) -> str:
        legal = np.asarray(state.legal_guess_indices, dtype=np.int64)
        if legal.size == 0:
            raise EmptyActionMaskError("No legal guesses are available")

        logits = self._score_chunked(state, legal)
        with torch.inference_mode():
            if self.temperature != 1.0:
                logits = logits / self.temperature
            action = select_actions(
                logits,
                deterministic=self.deterministic,
                generator=self._generator,
            )
        position = int(action.item())
        return state.config.guess_words[int(legal[position])]

    def describe(self) -> dict[str, Any]:
        return {
            "solver": self.name,
            "device": str(self.device),
            "deterministic": self.deterministic,
            "temperature": self.temperature,
            "parameters": self.model.parameter_count(),
        }
