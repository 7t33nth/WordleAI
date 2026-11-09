# Baseline report: en_5_normal

Generated: 2026-11-09T14:58:48.172185+00:00

## Configuration

* Game: `en_5_normal`
* Dataset version: `classic_2022_v1`
* Language: `en`
* Word length: 5
* Mode: `normal`
* Max attempts: 6
* Split: `test` (348 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b0_random_guess | 348 | 0.0% (0.0%-1.1%) | n/a | 7.000 | 7.0 | 6 | 0.00 | 0.00 |
| b1_random_candidate | 348 | 97.1% (94.8%-98.4%) | 4.083 | 4.167 | 4.0 | 6 | 0.99 | 1.39 |
| b2_frequency | 348 | 98.9% (97.1%-99.6%) | 3.715 | 3.753 | 4.0 | 6 | 19.15 | 22.81 |
| b3_greedy_entropy | 348 | 100.0% (98.9%-100.0%) | 3.693 | 3.693 | 4.0 | 6 | 124.16 | 423.28 |
| b4_entropy_candidate_tiebreak | 348 | 100.0% (98.9%-100.0%) | 3.491 | 3.491 | 3.0 | 5 | 125.45 | 426.61 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
