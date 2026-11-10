# Stage 7: Hard Mode (hard_v1)

Generated: 2026-11-10T17:17:46.109068+00:00

## Configuration

* Game: `en_5_hard`
* Dataset version: `classic_2022_v1`
* Language: `en`
* Word length: 5
* Mode: `hard`
* Max attempts: 6
* Split: `test` (60 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b0_random_guess | 60 | 45.0% (33.1%-57.5%) | 4.778 | 6.000 | 7.0 | 6 | 0.01 | 0.02 |
| b1_random_candidate | 60 | 98.3% (91.1%-99.7%) | 4.085 | 4.133 | 4.0 | 6 | 0.10 | 1.48 |
| b2_frequency | 60 | 100.0% (94.0%-100.0%) | 3.767 | 3.767 | 4.0 | 6 | 0.58 | 22.10 |
| b3_greedy_entropy | 60 | 100.0% (94.0%-100.0%) | 3.733 | 3.733 | 4.0 | 6 | 3.44 | 391.41 |
| b4_entropy_candidate_tiebreak | 60 | 100.0% (94.0%-100.0%) | 3.567 | 3.567 | 4.0 | 6 | 3.80 | 392.66 |
| bc_candidate_scorer | 60 | 93.3% (84.1%-97.4%) | 3.554 | 3.783 | 4.0 | 6 | 3.93 | 32.64 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
