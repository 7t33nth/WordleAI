"""Tests for the neural solver and the MaskablePPO solver adapter."""

from __future__ import annotations

import numpy as np
import pytest

from environment.observations import FeatureTable
from solvers.ppo_training import MaskablePPOSolver, PPOConfig
from wordle.game import WordleGame


def _scorer(small_config, table):
    from environment.action_scoring import CandidateScorer, ScorerConfig

    scorer_config = ScorerConfig(
        observation_dim=table.observation_dim,
        relation_dim=table.relation_dim,
        vocabulary_size=table.vocabulary_size,
        word_length=table.word_length,
        hidden_size=16,
        embedding_size=8,
        conv_channels=8,
        relation_hidden_size=8,
        dropout=0.0,
    )
    return CandidateScorer(scorer_config), scorer_config


def test_candidate_scorer_checkpoint_roundtrip(small_config, tmp_path):
    pytest.importorskip("torch")
    from environment.action_scoring import load_scorer, save_scorer

    table = FeatureTable(small_config)
    model, scorer_config = _scorer(small_config, table)
    path = save_scorer(tmp_path / "scorer.pt", model, scorer_config, metadata={"test": True})
    loaded, loaded_config, metadata = load_scorer(path)
    assert loaded_config == scorer_config
    assert metadata["test"] is True
    assert loaded.parameter_count() == model.parameter_count()


def test_neural_solver_selects_a_legal_guess(small_config, small_matrix):
    pytest.importorskip("torch")
    from solvers.policy import CandidateScorerSolver

    table = FeatureTable(small_config)
    model, scorer_config = _scorer(small_config, table)
    solver = CandidateScorerSolver(
        small_config,
        model,
        scorer_config,
        table=table,
        device="cpu",
        deterministic=True,
        seed=5,
    )
    game = WordleGame(small_config, small_matrix)
    state = game.reset("crane")
    guess = solver.select_guess(state)
    assert guess in state.legal_guesses
    legal, logits = solver.score_legal_actions(state)
    assert legal.shape == logits.shape
    assert np.isfinite(logits).all()


class _FakePPOModel:
    def __init__(self) -> None:
        self.seen_mask = None

    def predict(self, observation, action_masks, deterministic):
        self.seen_mask = np.asarray(action_masks).copy()
        legal = np.flatnonzero(action_masks)
        return int(legal[-1]), None


def test_maskable_ppo_adapter_respects_action_mask(small_config, small_matrix):
    table = FeatureTable(small_config)
    model = _FakePPOModel()
    solver = MaskablePPOSolver(small_config, model, table=table, deterministic=True)
    game = WordleGame(small_config, small_matrix)
    state = game.reset("crane")
    guess = solver.select_guess(state)
    assert guess in state.legal_guesses
    assert np.array_equal(model.seen_mask, table.legal_action_mask(state))


def test_ppo_config_roundtrip_and_validation():
    config = PPOConfig(total_timesteps=1000, n_steps=128, batch_size=32)
    assert PPOConfig.from_dict(config.to_dict()) == config
    with pytest.raises(ValueError):
        PPOConfig(n_steps=32, batch_size=64)


@pytest.mark.ml
def test_legacy_fixed_length_checkpoint_is_reproducible(real_config):
    """Stage-5 padding must not change the legacy L=5 observation encoding."""
    from pathlib import Path

    from solvers.policy import CandidateScorerSolver
    from wordle.config import default_project_root
    from wordle.game import WordleGame
    from wordle.patterns import PatternMatrix

    checkpoint = Path(default_project_root()) / "models/bc_en5/bc_model.pt"
    if not checkpoint.exists():
        pytest.skip("legacy BC checkpoint is not available")
    matrix = PatternMatrix.from_config(real_config)
    solver = CandidateScorerSolver.from_checkpoint(
        real_config,
        checkpoint,
        device="cpu",
        deterministic=True,
        seed=1,
    )
    assert solver.scorer_config.max_word_length is None
    game = WordleGame(real_config, matrix)
    state = game.reset("abhor")
    assert solver.select_guess(state) == "soare"
    game.step("soare")
    assert solver.select_guess(game.state) == "maron"
