"""Tests for expert-dataset generation, persistence and BC training."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from environment.observations import FeatureTable
from solvers.entropy import CandidateTieBreakEntropySolver
from solvers.imitation import (
    BCTrainingConfig,
    ExpertDataset,
    generate_bc_dataset,
    train_bc,
)


@pytest.fixture()
def bc_dataset(small_config, small_matrix) -> ExpertDataset:
    return generate_bc_dataset(
        small_config,
        small_matrix,
        ("crane", "slate"),
        expert_factory=lambda seed: CandidateTieBreakEntropySolver(small_matrix, seed=seed),
        split_name="train",
        seed=7,
    )


def test_dataset_contains_only_legal_expert_actions(bc_dataset, small_config):
    assert bc_dataset.n_episodes == 2
    assert bc_dataset.n_samples >= 2
    assert bc_dataset.observations.shape[1] == FeatureTable(small_config).observation_dim
    legal_masks = bc_dataset.legal_masks
    candidate_masks = bc_dataset.candidate_masks
    assert legal_masks.shape == (bc_dataset.n_samples, small_config.n_guesses)
    assert candidate_masks.shape == (bc_dataset.n_samples, small_config.n_answers)
    for sample, action in enumerate(bc_dataset.action_indices):
        assert legal_masks[sample, int(action)]
        assert candidate_masks[sample].any()
    assert bc_dataset.metadata["config_fingerprint"] == small_config.dictionary_fingerprint
    assert bc_dataset.metadata["split_name"] == "train"
    assert bc_dataset.metadata["expert_name"] == "b4_entropy_candidate_tiebreak"


def test_dataset_save_and_load_roundtrip(bc_dataset, small_config, tmp_path):
    path = bc_dataset.save(tmp_path / "train.npz")
    loaded = ExpertDataset.load(path, small_config)
    assert loaded.n_samples == bc_dataset.n_samples
    assert np.array_equal(loaded.action_indices, bc_dataset.action_indices)
    assert np.array_equal(loaded.observations, bc_dataset.observations)
    assert np.array_equal(loaded.legal_masks, bc_dataset.legal_masks)
    loaded.validate_against(FeatureTable(small_config))


def test_dataset_rejects_a_different_configuration(bc_dataset, real_config, tmp_path):
    path = bc_dataset.save(tmp_path / "train.npz")
    with pytest.raises(ValueError):
        ExpertDataset.load(path, real_config)


def test_dataset_subset_episodes_keeps_nested_prefix(bc_dataset):
    subset = bc_dataset.subset_episodes(1)
    stop = int(bc_dataset.episode_offsets[1])
    assert subset.n_episodes == 1
    assert subset.n_samples == stop
    assert np.array_equal(subset.observations, bc_dataset.observations[:stop])
    assert np.array_equal(subset.action_indices, bc_dataset.action_indices[:stop])
    assert subset.metadata["subset_episodes"] == 1
    with pytest.raises(ValueError):
        bc_dataset.subset_episodes(bc_dataset.n_episodes + 1)


@pytest.mark.ml
def test_bc_training_smoke(bc_dataset, small_config, small_matrix, tmp_path):
    pytest.importorskip("torch")
    table = FeatureTable(small_config)
    training = BCTrainingConfig(
        epochs=1,
        batch_size=2,
        learning_rate=0.01,
        hidden_size=16,
        embedding_size=8,
        conv_channels=8,
        relation_hidden_size=8,
        dropout=0.0,
        device="cpu",
        amp=False,
        early_stopping_patience=1,
        max_batches_per_epoch=1,
        seed=3,
    )
    metrics = train_bc(
        small_config,
        bc_dataset,
        tmp_path / "bc",
        validation_dataset=bc_dataset,
        training=training,
        table=table,
    )
    checkpoint = tmp_path / "bc" / "bc_model.pt"
    assert checkpoint.exists()
    assert metrics["best_epoch"] >= 1

    from solvers.policy import CandidateScorerSolver
    from wordle.game import WordleGame

    solver = CandidateScorerSolver.from_checkpoint(
        small_config,
        checkpoint,
        device="cpu",
        deterministic=True,
        seed=1,
    )
    game = WordleGame(small_config, small_matrix)
    state = game.reset("crane")
    guess = solver.select_guess(state)
    assert guess in state.legal_guesses
    assert solver.model.parameter_count() > 0

    # Few-shot adaptation initializes from the existing scorer instead of
    # starting from random weights.
    adapted = train_bc(
        small_config,
        bc_dataset,
        tmp_path / "bc_fewshot",
        training=training,
        table=table,
        init_checkpoint=checkpoint,
    )
    adapted_checkpoint = tmp_path / "bc_fewshot" / "bc_model.pt"
    assert Path(adapted["checkpoint"]) == adapted_checkpoint
    assert adapted_checkpoint.exists()
