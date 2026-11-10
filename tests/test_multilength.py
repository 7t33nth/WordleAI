"""Tests for padded multi-length observations, scoring and BC training."""

from __future__ import annotations

import pytest

from environment.observations import (
    LENGTH_SCALAR_FEATURES,
    PADDED_OBSERVATION_VERSION,
    FeatureTable,
)
from solvers.entropy import CandidateTieBreakEntropySolver
from solvers.imitation import BCTrainingConfig, generate_bc_dataset, train_multilength_bc
from wordle.game import WordleGame


@pytest.fixture()
def padded_tables(small_config, small_config_4):
    length_5 = FeatureTable(
        small_config,
        padded_length=5,
        length_features=LENGTH_SCALAR_FEATURES,
    )
    length_4 = FeatureTable(
        small_config_4,
        padded_length=5,
        length_features=LENGTH_SCALAR_FEATURES,
    )
    return length_5, length_4


def test_padded_tables_share_dimensions(padded_tables):
    length_5, length_4 = padded_tables
    assert length_4.word_length == 4
    assert length_4.padded_length == 5
    assert length_5.padded_length == 5
    assert length_4.observation_dim == length_5.observation_dim
    assert length_4.relation_dim == length_5.relation_dim
    assert length_4.observation_version == PADDED_OBSERVATION_VERSION
    assert length_5.observation_version == PADDED_OBSERVATION_VERSION


def test_length_scalars_and_padding_are_encoded(padded_tables, small_config_4, small_matrix_4):
    _, length_4 = padded_tables
    game_4 = WordleGame(small_config_4, small_matrix_4)
    state_4 = game_4.reset("able")
    observation_4 = length_4.encode_observation(state_4)

    # Scalars are the first seven entries; the two length scalars follow them.
    assert observation_4[7] == pytest.approx(4 / 5)
    assert observation_4[8] == pytest.approx(1 / 5)
    assert length_4.observation_dim == length_4.spec.dimension

    # The padded tail of the position-frequency block must stay zero for L=4.
    position_frequency = observation_4[length_4.slice("position_frequency")]
    tail = position_frequency.reshape(5, length_4.alphabet_size)[4]
    assert not tail.any()


def test_padded_history_keeps_guess_and_pattern_blocks_separate(
    padded_tables, small_config_4, small_matrix_4
):
    _, length_4 = padded_tables
    game = WordleGame(small_config_4, small_matrix_4)
    game.reset("able")
    game.step("acid")
    state = game.state
    observation = length_4.encode_observation(state)

    history = observation[length_4.slice("history")]
    slot_size = length_4.padded_length * (length_4.alphabet_size + 3)
    pattern_width = length_4.padded_length * 3
    pattern_block = history[:slot_size][-pattern_width:]
    # One one-hot pattern symbol per position of the played word.
    assert pattern_block.sum() == pytest.approx(4.0)
    # Padded positions in the guess block are zero.
    guess_block = history[: slot_size - pattern_width]
    assert guess_block.sum() == pytest.approx(4.0)


def test_word_encoder_masks_padded_positions(small_config_4):
    pytest.importorskip("torch")
    import torch

    from environment.action_scoring import CandidateScorer, ScorerConfig

    table = FeatureTable(small_config_4, padded_length=5, length_features=LENGTH_SCALAR_FEATURES)
    config = ScorerConfig(
        observation_dim=table.observation_dim,
        relation_dim=table.relation_dim,
        vocabulary_size=table.vocabulary_size,
        word_length=4,
        max_word_length=5,
        hidden_size=16,
        embedding_size=8,
        conv_channels=8,
        relation_hidden_size=8,
        dropout=0.0,
    )
    model = CandidateScorer(config)
    token_ids = torch.as_tensor(table.guess_token_ids, dtype=torch.long)
    assert token_ids.shape[1] == 5
    assert int(token_ids[0, -1]) == table.pad_index

    encoded = model.word_encoder(token_ids)
    assert encoded.shape == (table.n_guesses, config.hidden_size)
    assert bool(torch.isfinite(encoded).all())

    # Encoding a single word must match its row in a batched call.
    single = model.word_encoder(token_ids[:1])
    assert torch.allclose(encoded[:1], single, atol=1e-6)


@pytest.mark.ml
def test_multilength_bc_training_and_dynamic_actions(
    small_config,
    small_config_4,
    small_matrix,
    small_matrix_4,
    tmp_path,
):
    pytest.importorskip("torch")
    from solvers.policy import CandidateScorerSolver

    padded_length = 5
    table_5 = FeatureTable(
        small_config,
        padded_length=padded_length,
        length_features=LENGTH_SCALAR_FEATURES,
    )
    table_4 = FeatureTable(
        small_config_4,
        padded_length=padded_length,
        length_features=LENGTH_SCALAR_FEATURES,
    )
    dataset_5 = generate_bc_dataset(
        small_config,
        small_matrix,
        ("crane", "slate"),
        expert_factory=lambda seed: CandidateTieBreakEntropySolver(small_matrix, seed=seed),
        table=table_5,
        split_name="train",
        seed=3,
    )
    dataset_4 = generate_bc_dataset(
        small_config_4,
        small_matrix_4,
        ("able", "acid"),
        expert_factory=lambda seed: CandidateTieBreakEntropySolver(small_matrix_4, seed=seed),
        table=table_4,
        split_name="train",
        seed=3,
    )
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
        seed=5,
    )
    metrics = train_multilength_bc(
        [(small_config, dataset_5), (small_config_4, dataset_4)],
        tmp_path / "bc_multilength",
        validation_datasets=[(small_config, dataset_5)],
        training=training,
        tables=[table_5, table_4, table_5],
    )
    assert metrics["padded_word_length"] == padded_length
    assert metrics["word_lengths"] == [5, 4]
    checkpoint = tmp_path / "bc_multilength" / "bc_model.pt"
    assert checkpoint.exists()

    for config, matrix, answer in (
        (small_config, small_matrix, "crane"),
        (small_config_4, small_matrix_4, "able"),
    ):
        solver = CandidateScorerSolver.from_checkpoint(
            config,
            checkpoint,
            device="cpu",
            deterministic=True,
            seed=1,
        )
        assert solver.table.padded_length == padded_length
        game = WordleGame(config, matrix)
        state = game.reset(answer)
        guess = solver.select_guess(state)
        assert guess in state.legal_guesses
        assert len(guess) == config.word_length
