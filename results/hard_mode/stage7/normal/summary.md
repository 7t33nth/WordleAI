# Stage 7: Normal Mode

Generated: 2026-11-10T17:17:45.531869+00:00

## Configuration

* Game: `en_5_normal`
* Dataset version: `classic_2022_v1`
* Language: `en`
* Word length: 5
* Mode: `normal`
* Max attempts: 6
* Split: `test` (60 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b0_random_guess | 60 | 0.0% (0.0%-6.0%) | n/a | 7.000 | 7.0 | 6 | 0.00 | 0.00 |
| b1_random_candidate | 60 | 98.3% (91.1%-99.7%) | 4.085 | 4.133 | 4.0 | 6 | 0.97 | 1.32 |
| b2_frequency | 60 | 100.0% (94.0%-100.0%) | 3.767 | 3.767 | 4.0 | 6 | 18.92 | 22.31 |
| b3_greedy_entropy | 60 | 100.0% (94.0%-100.0%) | 3.667 | 3.667 | 4.0 | 5 | 121.85 | 392.80 |
| b4_entropy_candidate_tiebreak | 60 | 100.0% (94.0%-100.0%) | 3.400 | 3.400 | 3.0 | 5 | 122.00 | 393.25 |
| bc_candidate_scorer | 60 | 95.0% (86.3%-98.3%) | 3.579 | 3.750 | 3.0 | 6 | 26.90 | 28.88 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
