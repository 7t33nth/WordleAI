# Stage 8: Russian ru_5_normal

* Dataset: `ru_5_2026_v1`, 500 answers / 25647 guesses.
* Spelling policy: variant B (`ё -> е`); alphabet excludes `ё`.
* Locked split: train=350, validation=75, test=75; all 75 test answers evaluated once.
* BC training: 350 episodes / 1048 decisions; best epoch 20.

| Solver | Win rate (95% Wilson) | Mean attempts (95% bootstrap) | Median | Worst | p95 latency, ms |
| :--- | :--- | :--- | ---: | ---: | ---: |
| b0_random_guess | 0.0% [0.0%, 4.9%] | 7.000 [7.000, 7.000] | 7 | 6 | 0.0 |
| b1_random_candidate | 100.0% [95.1%, 100.0%] | 3.800 [3.600, 3.987] | 4 | 6 | 2.6 |
| b2_frequency | 100.0% [95.1%, 100.0%] | 3.107 [2.973, 3.240] | 3 | 4 | 40.2 |
| b3_greedy_entropy | 100.0% [95.1%, 100.0%] | 3.120 [3.027, 3.213] | 3 | 4 | 272.6 |
| b4_entropy_candidate_tiebreak | 100.0% [95.1%, 100.0%] | 2.973 [2.867, 3.080] | 3 | 4 | 265.9 |
| bc_candidate_scorer | 96.0% [88.9%, 98.6%] | 3.293 [3.067, 3.547] | 3 | 6 | 69.1 |

## Transfer scope

Zero-shot and few-shot English -> Russian runs are **not reported**. The
stage-5 scorer uses a language-specific character vocabulary and observation
layout; loading its checkpoint on `ru_5` fails the compatibility checks.
Probe result: `incompatible` (ValueError: Scorer observation dimension does not match the feature table).
The Russian BC model above is trained from scratch on Russian trajectories and
is not evidence of cross-lingual transfer.

The comparison plot is `russian_comparison.png`; machine-readable results are
in `results.json` and `summary.json`.
