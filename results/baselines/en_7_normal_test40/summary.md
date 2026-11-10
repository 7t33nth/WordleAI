# Baseline report: en_7_normal

Generated: 2026-11-10T16:21:10.004276+00:00

## Configuration

* Game: `en_7_normal`
* Dataset version: `multi_length_2026_v1`
* Language: `en`
* Word length: 7
* Mode: `normal`
* Max attempts: 6
* Split: `test` (40 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b4_entropy_candidate_tiebreak | 40 | 100.0% (91.2%-100.0%) | 2.400 | 2.400 | 2.0 | 3 | 4374.93 | 4530.57 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
