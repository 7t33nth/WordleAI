"""Gymnasium environment for a fixed Wordle-like configuration."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, ClassVar

import gymnasium as gym
import numpy as np
from gymnasium import spaces
from numpy.typing import NDArray

from wordle.config import GameConfig
from wordle.errors import IllegalGuessError, WordleAIError
from wordle.game import GameStateView, GameStatus, StepResult, WordleGame
from wordle.normalize import normalize_word
from wordle.patterns import PatternMatrix, decode_pattern

from .masks import require_legal_action
from .observations import FeatureTable


@dataclass(frozen=True)
class RewardConfig:
    """Terminal and per-step rewards for the fixed-config environment."""

    win_reward: float = 1.0
    loss_reward: float = -1.0
    step_penalty: float = -0.05
    shaping_coefficient: float = 0.0
    gamma: float = 0.99

    def __post_init__(self) -> None:
        if not math.isfinite(self.win_reward):
            raise ValueError("win_reward must be finite")
        if not math.isfinite(self.loss_reward):
            raise ValueError("loss_reward must be finite")
        if not math.isfinite(self.step_penalty):
            raise ValueError("step_penalty must be finite")
        if not math.isfinite(self.shaping_coefficient) or self.shaping_coefficient < 0.0:
            raise ValueError("shaping_coefficient must be finite and non-negative")
        if not 0.0 < self.gamma <= 1.0:
            raise ValueError("gamma must be in (0, 1]")


class WordleEnv(gym.Env):
    """A masked discrete-action environment over the guess dictionary.

    Parameters
    ----------
    config:
        Validated game configuration.
    matrix:
        Shared pattern matrix.  Built from ``config`` when omitted.
    answer_pool:
        Answers sampled by :meth:`reset` when no explicit answer is supplied.
        Training should pass the train split; evaluation should pass the test
        split explicitly.
    reward:
        Reward coefficients.  Potential-based shaping uses
        ``Phi(s) = -log2(|C(s)|)`` and is disabled by default.
    table:
        Optional shared :class:`FeatureTable`.  Sharing it avoids rebuilding
        word features in every vectorised environment.
    """

    metadata: ClassVar[dict[str, Any]] = {"render_modes": ["ansi", "human"], "render_fps": 4}

    def __init__(
        self,
        config: GameConfig,
        matrix: PatternMatrix | None = None,
        *,
        answer_pool: tuple[str, ...] | None = None,
        reward: RewardConfig | None = None,
        table: FeatureTable | None = None,
        render_mode: str | None = None,
        strict_actions: bool = True,
    ) -> None:
        super().__init__()
        if render_mode is not None and render_mode not in self.metadata["render_modes"]:
            raise ValueError(f"Unsupported render_mode: {render_mode!r}")

        self.config = config
        self.strict_actions = strict_actions
        self.matrix = matrix if matrix is not None else PatternMatrix.from_config(config)
        self.table = table if table is not None else FeatureTable(config)
        if self.table.observation_dim != self.table.spec.dimension:
            raise WordleAIError("Feature table observation dimension is inconsistent")

        pool = tuple(answer_pool) if answer_pool is not None else config.answer_words
        if not pool:
            raise ValueError("answer_pool must not be empty")
        unknown = set(pool) - set(config.answer_words)
        if unknown:
            raise ValueError(f"answer_pool contains unknown answers: {sorted(unknown)[:5]}")
        self.answer_pool = pool

        self.reward_config = reward if reward is not None else RewardConfig()
        self.render_mode = render_mode
        self.action_space = spaces.Discrete(config.n_guesses)
        self.observation_space = spaces.Box(
            low=-1.0,
            high=1.0,
            shape=(self.table.observation_dim,),
            dtype=np.float32,
        )

        self._game = WordleGame(config, self.matrix)
        self._state: GameStateView | None = None
        self._answer: str | None = None
        self._episode_steps = 0

    # ------------------------------------------------------------------
    # Gymnasium API
    # ------------------------------------------------------------------
    def reset(
        self,
        *,
        seed: int | None = None,
        options: dict[str, Any] | None = None,
    ) -> tuple[NDArray[np.float32], dict[str, Any]]:
        super().reset(seed=seed)
        options = options or {}
        requested = options.get("answer")
        if requested is None:
            index = int(self.np_random.integers(len(self.answer_pool)))
            answer = self.answer_pool[index]
        else:
            answer = normalize_word(
                str(requested),
                self.config.language,
                expected_length=self.config.word_length,
                context="environment answer",
            )
            if answer not in self.config.answers:
                raise WordleAIError(
                    f"Answer {answer!r} is not in the {self.config.dataset_version!r} "
                    "answer dictionary"
                )

        self._state = self._game.reset(answer)
        self._answer = self._game.answer
        self._episode_steps = 0
        return self._observation(), self._info()

    def step(self, action: int) -> tuple[NDArray[np.float32], float, bool, bool, dict[str, Any]]:
        if self._state is None:
            raise WordleAIError("reset() must be called before step()")
        action = int(action)
        if not self.action_space.contains(action):
            raise ValueError(f"Action {action!r} is outside {self.action_space}")

        mask = self.action_masks()
        try:
            require_legal_action(mask, action)
        except IllegalGuessError:
            word = self.config.guess_words[action]
            if self.strict_actions:
                raise IllegalGuessError(
                    f"Guess {word!r} is masked out in {self.config.mode!r} mode"
                ) from None
            info = self._info()
            info["illegal_action"] = True
            return self._observation(), float(self.reward_config.step_penalty), False, False, info

        candidates_before = self._state.n_candidates
        result = self._game.step(self.config.guess_words[action])
        self._state = self._game.state
        self._episode_steps += 1
        terminated = result.status is not GameStatus.IN_PROGRESS
        reward = self._compute_reward(result, candidates_before, terminated)
        return self._observation(), reward, terminated, False, self._info(result)

    def render(self) -> str | None:
        text = self._render_text()
        if self.render_mode == "human":
            print(text, flush=True)
            return None
        return text

    def close(self) -> None:
        return None

    # ------------------------------------------------------------------
    # MaskablePPO integration
    # ------------------------------------------------------------------
    def action_masks(self) -> NDArray[np.bool_]:
        """Boolean mask over the full guess dictionary for the current state."""
        if self._state is None:
            return np.zeros(self.config.n_guesses, dtype=np.bool_)
        return self.table.legal_action_mask(self._state)

    # ------------------------------------------------------------------
    # Internals
    # ------------------------------------------------------------------
    def _observation(self) -> NDArray[np.float32]:
        if self._state is None:
            raise WordleAIError("Environment has no active state")
        return self.table.encode_observation(self._state)

    def _compute_reward(
        self,
        result: StepResult,
        candidates_before: int,
        terminated: bool,
    ) -> float:
        reward = self.reward_config.step_penalty
        if result.status is GameStatus.WON:
            reward += self.reward_config.win_reward
        elif result.status is GameStatus.LOST:
            reward += self.reward_config.loss_reward

        coefficient = self.reward_config.shaping_coefficient
        if coefficient:
            phi_before = -math.log2(max(candidates_before, 1))
            phi_after = 0.0 if terminated else -math.log2(max(result.record.candidates_after, 1))
            reward += coefficient * (self.reward_config.gamma * phi_after - phi_before)
        return float(reward)

    def _info(self, result: StepResult | None = None) -> dict[str, Any]:
        if self._state is None:
            return {}
        status = self._state.status
        info: dict[str, Any] = {
            "attempts": self._state.attempts_used,
            "candidates_remaining": self._state.n_candidates,
            "status": status.value,
            "solved": status is GameStatus.WON,
            "remaining_attempts": self._state.remaining_attempts,
            "action_mask": self.action_masks(),
        }
        if result is not None:
            info["guess"] = result.record.word
            info["pattern"] = result.record.pattern_str
        if status is not GameStatus.IN_PROGRESS:
            info["answer"] = self._answer
        return info

    def _render_text(self) -> str:
        if self._state is None:
            return "WordleEnv (not started)"
        lines = [
            f"{self.config.name} | attempts={self._state.attempts_used}/"
            f"{self.config.max_attempts} | candidates={self._state.n_candidates}"
        ]
        symbols = {0: ".", 1: "Y", 2: "G"}
        for record in self._state.records:
            pattern = "".join(
                symbols[signal]
                for signal in decode_pattern(record.pattern, self.config.word_length)
            )
            lines.append(f"{record.word.upper()}  {pattern}")
        if self._state.status is GameStatus.WON:
            lines.append(f"Solved in {self._state.attempts_used} attempts")
        elif self._state.status is GameStatus.LOST:
            lines.append(f"Lost; answer was {self._answer!r}")
        return "\n".join(lines)


def make_env(
    config: GameConfig,
    matrix: PatternMatrix | None = None,
    *,
    answer_pool: tuple[str, ...] | None = None,
    reward: RewardConfig | None = None,
    table: FeatureTable | None = None,
    render_mode: str | None = None,
) -> WordleEnv:
    """Convenience factory used by scripts and tests."""
    return WordleEnv(
        config,
        matrix,
        answer_pool=answer_pool,
        reward=reward,
        table=table,
        render_mode=render_mode,
    )


def check_environment(env: WordleEnv) -> None:
    """Run Gymnasium's environment checker without rendering.

    The checker samples uniformly from ``action_space`` and does not know about
    action masks.  Illegal sampled actions are therefore tolerated during the
    checker run only; normal training and evaluation keep ``strict_actions`` on.
    """
    from gymnasium.utils.env_checker import check_env

    previous = env.strict_actions
    env.strict_actions = False
    try:
        check_env(env, skip_render_check=True)
    finally:
        env.strict_actions = previous
