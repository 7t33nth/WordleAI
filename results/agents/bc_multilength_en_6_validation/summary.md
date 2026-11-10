# bc_candidate_scorer: en_6_normal

Generated: 2026-11-10T16:11:50.218364+00:00

## Configuration

* Game: `en_6_normal`
* Dataset version: `multi_length_2026_v1`
* Language: `en`
* Word length: 6
* Mode: `normal`
* Max attempts: 6
* Split: `validation` (105 answers)
* Seeds: [42]

## Metrics

| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bc_candidate_scorer | 105 | 97.1% (91.9%-99.0%) | 2.941 | 3.057 | 3.0 | 6 | 93.21 | 109.56 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
