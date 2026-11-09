# Baseline report: en_5_normal

Generated: 2026-11-09T17:39:35.168688+00:00

## Configuration

* Game: `en_5_normal`
* Dataset version: `classic_2022_v1`
* Language: `en`
* Word length: 5
* Mode: `normal`
* Max attempts: 6
* Split: `validation` (347 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b4_entropy_candidate_tiebreak | 347 | 100.0% (98.9%-100.0%) | 3.496 | 3.496 | 3.0 | 5 | 122.79 | 398.21 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
