"""Candidate-conditioned PyTorch scorer and masked action utilities.

The scorer is intentionally independent of a fixed number of words: it encodes
the game state once and scores an arbitrary set of candidate guesses by
combining a state embedding, a word embedding and explicit relation features
(green matches, yellow bans, candidate membership, letter coverage, ...).

For the first fixed English configuration this model is used for BC and for
BC-only evaluation.  ``MaskablePPO`` uses its own fixed-output MLP policy; the
two approaches are compared rather than conflated.
"""

from __future__ import annotations

from dataclasses import dataclass, fields
from pathlib import Path
from typing import Any

import numpy as np
from torch import nn

from wordle.errors import EmptyActionMaskError
from wordle.torch_runtime import import_torch

torch = import_torch()

MODEL_FORMAT = "wordle-ai/scorer-v1"


def resolve_device(value: str | torch.device | None = "auto") -> torch.device:
    """Resolve ``auto`` to CUDA when available, otherwise CPU."""
    if value is None or value == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    device = torch.device(value)
    if device.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA was requested but is not available")
    return device


@dataclass(frozen=True)
class ScorerConfig:
    """Architecture hyperparameters stored inside every checkpoint."""

    observation_dim: int
    relation_dim: int
    vocabulary_size: int
    word_length: int
    hidden_size: int = 128
    embedding_size: int = 32
    conv_channels: int = 64
    relation_hidden_size: int = 32
    dropout: float = 0.1
    max_word_length: int | None = None

    def __post_init__(self) -> None:
        for name in (
            "observation_dim",
            "relation_dim",
            "vocabulary_size",
            "word_length",
            "hidden_size",
            "embedding_size",
            "conv_channels",
            "relation_hidden_size",
        ):
            if int(getattr(self, name)) < 1:
                raise ValueError(f"{name} must be positive")
        if not 0.0 <= self.dropout < 1.0:
            raise ValueError("dropout must be in [0, 1)")
        if self.max_word_length is not None and int(self.max_word_length) < int(self.word_length):
            raise ValueError("max_word_length must be at least word_length")

    @property
    def sequence_length(self) -> int:
        """Padded sequence length consumed by the word encoder."""
        return int(self.max_word_length or self.word_length)

    def to_dict(self) -> dict[str, Any]:
        return {field.name: getattr(self, field.name) for field in fields(self)}

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ScorerConfig:
        allowed = {field.name for field in fields(cls)}
        unknown = set(data) - allowed
        if unknown:
            raise ValueError(f"Unknown scorer config keys: {sorted(unknown)}")
        return cls(**data)


class WordEncoder(nn.Module):
    """Character/unit embedding with positional information and a small CNN."""

    def __init__(self, config: ScorerConfig) -> None:
        super().__init__()
        self.config = config
        self.token_embedding = nn.Embedding(
            config.vocabulary_size,
            config.embedding_size,
            padding_idx=config.vocabulary_size - 1,
        )
        self.position_embedding = nn.Embedding(config.sequence_length, config.embedding_size)
        self.convolution = nn.Conv1d(
            config.embedding_size,
            config.conv_channels,
            kernel_size=3,
            padding=1,
        )
        self.activation = nn.SiLU()
        self.dropout = nn.Dropout(config.dropout)
        self.projection = nn.Linear(config.conv_channels * 2, config.hidden_size)
        self.normalization = nn.LayerNorm(config.hidden_size)

    def forward(self, token_ids: torch.Tensor) -> torch.Tensor:
        sequence_length = self.config.sequence_length
        if token_ids.shape[-1] != sequence_length:
            raise ValueError(
                f"Token ids have last dimension {token_ids.shape[-1]}; expected {sequence_length}"
            )
        positions = torch.arange(sequence_length, device=token_ids.device, dtype=torch.long)
        embedded = self.token_embedding(token_ids) + self.position_embedding(positions)
        leading_shape = embedded.shape[:-2]
        flat = embedded.reshape(-1, sequence_length, self.config.embedding_size)
        convolved = self.activation(self.convolution(flat.transpose(1, 2))).transpose(1, 2)
        valid = token_ids.reshape(-1, sequence_length) != self.config.vocabulary_size - 1
        if bool(valid.all()):
            pooled = torch.cat(
                [convolved.mean(dim=1), convolved.max(dim=1).values],
                dim=-1,
            )
        else:
            weights = valid.to(convolved.dtype).unsqueeze(-1)
            counts = weights.sum(dim=1).clamp(min=1.0)
            mean = (convolved * weights).sum(dim=1) / counts
            maximum = (
                convolved.masked_fill(~valid.unsqueeze(-1), torch.finfo(convolved.dtype).min)
                .max(dim=1)
                .values
            )
            pooled = torch.cat([mean, maximum], dim=-1)
        output = self.normalization(self.projection(self.dropout(pooled)))
        return output.reshape(*leading_shape, self.config.hidden_size)


class StateEncoder(nn.Module):
    """MLP over the fixed observation vector."""

    def __init__(self, config: ScorerConfig) -> None:
        super().__init__()
        self.network = nn.Sequential(
            nn.LayerNorm(config.observation_dim),
            nn.Linear(config.observation_dim, config.hidden_size),
            nn.SiLU(),
            nn.Dropout(config.dropout),
            nn.Linear(config.hidden_size, config.hidden_size),
            nn.SiLU(),
            nn.LayerNorm(config.hidden_size),
        )

    def forward(self, observation: torch.Tensor) -> torch.Tensor:
        return self.network(observation)


class CandidateScorer(nn.Module):
    """Score ``(state, guess)`` pairs with a bilinear term and relation bias."""

    def __init__(self, config: ScorerConfig) -> None:
        super().__init__()
        self.config = config
        self.state_encoder = StateEncoder(config)
        self.word_encoder = WordEncoder(config)
        projection_size = max(config.hidden_size // 2, 8)
        self.state_projection = nn.Linear(config.hidden_size, projection_size)
        self.word_projection = nn.Linear(config.hidden_size, projection_size)
        self.relation_encoder = nn.Sequential(
            nn.Linear(config.relation_dim, config.relation_hidden_size),
            nn.SiLU(),
            nn.Dropout(config.dropout),
            nn.Linear(config.relation_hidden_size, 1),
        )

    def forward(
        self,
        state_features: torch.Tensor,
        word_ids: torch.Tensor,
        relation_features: torch.Tensor,
        action_mask: torch.Tensor | None = None,
    ) -> torch.Tensor:
        """Score every word in ``word_ids`` for every state in the batch.

        Shapes: ``state_features`` is ``(B, D)``, ``word_ids`` is ``(N, L)``,
        ``relation_features`` is ``(B, N, R)`` and the returned logits are
        ``(B, N)``.
        """
        if state_features.ndim != 2:
            raise ValueError("state_features must have shape (batch, observation_dim)")
        if relation_features.ndim != 3:
            raise ValueError("relation_features must have shape (batch, n_words, relation_dim)")
        if relation_features.shape[0] != state_features.shape[0]:
            raise ValueError("relation_features batch size does not match state_features")
        if relation_features.shape[1] != word_ids.shape[0]:
            raise ValueError("relation_features word count does not match word_ids")

        state = self.state_encoder(state_features)
        words = self.word_encoder(word_ids)
        logits = self.state_projection(state) @ self.word_projection(words).transpose(0, 1)
        logits = logits + self.relation_encoder(relation_features).squeeze(-1)
        return apply_action_mask(logits, action_mask)

    def forward_candidates(
        self,
        state_features: torch.Tensor,
        candidate_word_ids: torch.Tensor,
        candidate_relation_features: torch.Tensor,
        action_mask: torch.Tensor | None = None,
    ) -> torch.Tensor:
        """Score a variable-size candidate set ``(B, K)`` for each state."""
        if candidate_word_ids.ndim != 3:
            raise ValueError("candidate_word_ids must have shape (batch, candidates, length)")
        if candidate_relation_features.ndim != 3:
            raise ValueError(
                "candidate_relation_features must have shape (batch, candidates, relation_dim)"
            )
        if candidate_word_ids.shape[:2] != candidate_relation_features.shape[:2]:
            raise ValueError("Candidate word ids and relation features disagree on (batch, K)")

        state = self.state_encoder(state_features)
        words = self.word_encoder(candidate_word_ids)
        logits = (self.state_projection(state)[:, None, :] * self.word_projection(words)).sum(
            dim=-1
        )
        logits = logits + self.relation_encoder(candidate_relation_features).squeeze(-1)
        return apply_action_mask(logits, action_mask)

    def parameter_count(self) -> int:
        return sum(parameter.numel() for parameter in self.parameters())


def apply_action_mask(
    logits: torch.Tensor,
    action_mask: torch.Tensor | None,
) -> torch.Tensor:
    """Set illegal logits to ``-inf`` and reject rows with no legal action."""
    if action_mask is None:
        return logits
    if action_mask.shape != logits.shape:
        raise ValueError(
            f"Action mask shape {tuple(action_mask.shape)} does not match "
            f"logits shape {tuple(logits.shape)}"
        )
    if not bool(action_mask.any(dim=-1).all()):
        raise EmptyActionMaskError("At least one batch row has no legal actions")
    return logits.masked_fill(~action_mask, float("-inf"))


def masked_log_softmax(
    logits: torch.Tensor,
    action_mask: torch.Tensor | None = None,
) -> torch.Tensor:
    return torch.log_softmax(apply_action_mask(logits, action_mask), dim=-1)


def select_actions(
    logits: torch.Tensor,
    action_mask: torch.Tensor | None = None,
    *,
    deterministic: bool = True,
    generator: torch.Generator | None = None,
) -> torch.Tensor:
    """Select one action per batch row, respecting the mask."""
    masked = apply_action_mask(logits, action_mask)
    if deterministic:
        return torch.argmax(masked, dim=-1)
    probabilities = torch.softmax(masked, dim=-1)
    if not bool(torch.isfinite(probabilities).all()):
        raise EmptyActionMaskError("Masked action distribution contains non-finite values")
    return torch.multinomial(probabilities, num_samples=1, generator=generator).squeeze(-1)


def save_scorer(
    path: str | Path,
    model: CandidateScorer,
    config: ScorerConfig,
    metadata: dict[str, Any] | None = None,
) -> Path:
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "format": MODEL_FORMAT,
        "scorer_config": config.to_dict(),
        "metadata": metadata or {},
        "state_dict": {key: value.detach().cpu() for key, value in model.state_dict().items()},
    }
    torch.save(payload, destination)
    return destination


def load_scorer(
    path: str | Path,
    *,
    map_location: str | torch.device = "cpu",
) -> tuple[CandidateScorer, ScorerConfig, dict[str, Any]]:
    payload = torch.load(Path(path), map_location=map_location, weights_only=False)
    if payload.get("format") != MODEL_FORMAT:
        raise ValueError(f"Unsupported scorer checkpoint format: {payload.get('format')!r}")
    config = ScorerConfig.from_dict(payload["scorer_config"])
    model = CandidateScorer(config)
    model.load_state_dict(payload["state_dict"])
    model.eval()
    return model, config, dict(payload.get("metadata", {}))


def words_to_token_ids(
    words: tuple[str, ...] | list[str],
    *,
    word_length: int,
    alphabet_index: dict[str, int],
    pad_index: int,
) -> np.ndarray:
    """Encode already-tokenized words into a padded integer array."""
    token_ids = np.full((len(words), word_length), pad_index, dtype=np.int64)
    for row, word in enumerate(words):
        if len(word) != word_length:
            raise ValueError(f"Word {word!r} has length {len(word)}; expected {word_length}")
        for column, unit in enumerate(word):
            index = alphabet_index.get(unit)
            if index is None:
                raise ValueError(f"Word {word!r} contains unknown unit {unit!r}")
            token_ids[row, column] = index
    return token_ids
