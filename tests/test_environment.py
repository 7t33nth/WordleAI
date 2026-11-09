"""Tests for observation encoding, action masks and the Gymnasium environment."""

from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("gymnasium")

from environment.gym_env import RewardConfig, WordleEnv, check_environment
from environment.observations import FeatureTable
from wordle.errors import IllegalGuessError


@pytest.fixture()
def env(small_config, small_matrix) -> WordleEnv:
    table = FeatureTable(small_config)
    return WordleEnv(
        small_config,
        small_matrix,
        answer_pool=small_config.answer_words,
        table=table,
    )


def test_environment_passes_gymnasium_checker(small_config, small_matrix):
    table = FeatureTable(small_config)
    env = WordleEnv(small_config, small_matrix, table=table)
    check_environment(env)
    env.close()


def test_reset_observation_shape_and_dtype(env):
    observation, info = env.reset(seed=7, options={"answer": "crane"})
    assert observation.shape == (env.table.observation_dim,)
    assert observation.dtype == np.float32
    assert env.observation_space.contains(observation)
    assert info["status"] == "in_progress"
    assert "answer" not in info


def test_action_mask_matches_visible_state(env):
    env.reset(seed=7, options={"answer": "crane"})
    mask = env.action_masks()
    assert mask.shape == (env.config.n_guesses,)
    assert mask.dtype == np.bool_
    legal = np.flatnonzero(mask)
    assert np.array_equal(legal, np.asarray(env._state.legal_guess_indices))


def test_winning_step_reward_and_termination(env):
    env.reset(options={"answer": "crane"})
    action = env.config.guess_index["crane"]
    _, reward, terminated, truncated, info = env.step(action)
    assert terminated
    assert not truncated
    assert info["solved"]
    assert info["answer"] == "crane"
    assert reward == pytest.approx(RewardConfig().win_reward + RewardConfig().step_penalty)


def test_losing_run_terminates_after_max_attempts(env):
    env.reset(options={"answer": "crane"})
    guesses = ["allee", "eagle", "label", "llama", "slate", "speed"]
    for guess in guesses:
        _, _, terminated, _, info = env.step(env.config.guess_index[guess])
        if terminated:
            break
    assert terminated
    assert info["status"] == "lost"
    assert info["answer"] == "crane"


def test_repeated_guess_is_rejected_in_strict_mode(env):
    env.reset(options={"answer": "crane"})
    action = env.config.guess_index["allee"]
    env.step(action)
    with pytest.raises(IllegalGuessError):
        env.step(action)


def test_checker_mode_tolerates_illegal_sampled_actions(env):
    env.reset(options={"answer": "crane"})
    action = env.config.guess_index["allee"]
    env.step(action)
    env.strict_actions = False
    observation, reward, terminated, truncated, info = env.step(action)
    assert observation.shape == (env.table.observation_dim,)
    assert info.get("illegal_action") is True
    assert not terminated and not truncated
    assert reward == pytest.approx(RewardConfig().step_penalty)


def test_observation_does_not_depend_on_hidden_answer(env):
    first, _ = env.reset(options={"answer": "crane"})
    second, _ = env.reset(options={"answer": "slate"})
    assert np.array_equal(first, second)


def test_seeded_reset_is_reproducible(small_config, small_matrix):
    table = FeatureTable(small_config)
    first = WordleEnv(small_config, small_matrix, table=table)
    second = WordleEnv(small_config, small_matrix, table=table)
    first.reset(seed=123)
    second.reset(seed=123)
    assert first._answer == second._answer
    assert np.array_equal(first.action_masks(), second.action_masks())


def test_candidate_relation_features(env):
    env.reset(options={"answer": "crane"})
    legal = np.asarray(env._state.legal_guess_indices, dtype=np.int64)
    features = env.table.candidate_relation_features(env._state, legal)
    assert features.shape == (legal.size, env.table.relation_dim)
    assert np.isfinite(features).all()
    assert (features >= 0.0).all()

    candidate_guess_indices = np.asarray(
        [
            env.config.guess_index[env.config.answer_words[int(index)]]
            for index in env._state.candidate_indices
        ],
        dtype=np.int64,
    )
    positions = np.searchsorted(legal, candidate_guess_indices)
    assert np.all(features[positions, 4] == 1.0)
