# Stage 7: Normal Mode vs Hard Mode (hard_v1)

* Shared test answers: 60 (Normal Mode test split, seed 42).
* Matched BC training: 400 Normal episodes / 400 Hard episodes.
* Hard training decisions: 1336; Normal training decisions: 1329.

| Mode | Solver | Win rate | Mean attempts | Median | Worst | p95 latency, ms |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| normal | b0_random_guess | 0.0% | 7.000 | 7 | 6 | 0.0 |
| normal | b1_random_candidate | 98.3% | 4.133 | 4 | 6 | 1.3 |
| normal | b2_frequency | 100.0% | 3.767 | 4 | 6 | 22.3 |
| normal | b3_greedy_entropy | 100.0% | 3.667 | 4 | 5 | 392.8 |
| normal | b4_entropy_candidate_tiebreak | 100.0% | 3.400 | 3 | 5 | 393.2 |
| normal | bc_candidate_scorer | 95.0% | 3.750 | 3 | 6 | 28.9 |
| hard | b0_random_guess | 45.0% | 6.000 | 7 | 6 | 0.0 |
| hard | b1_random_candidate | 98.3% | 4.133 | 4 | 6 | 1.5 |
| hard | b2_frequency | 100.0% | 3.767 | 4 | 6 | 22.1 |
| hard | b3_greedy_entropy | 100.0% | 3.733 | 4 | 6 | 391.4 |
| hard | b4_entropy_candidate_tiebreak | 100.0% | 3.567 | 4 | 6 | 392.7 |
| hard | bc_candidate_scorer | 93.3% | 3.783 | 4 | 6 | 32.6 |

Hard Mode uses the same answer set as Normal Mode and applies only the
`hard_v1` obligations. Grey upper bounds are used for candidate filtering
but are deliberately not added to the action mask. Strict candidate mode
remains a separate experimental rule set.

The comparison plot is `normal_vs_hard.png`; machine-readable results are
in `results.json` and `summary.json`.
