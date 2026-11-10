# ppo_maskable: en_5_normal

Generated: 2026-11-10T14:27:54.623469+00:00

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
| ppo_maskable | 347 | 1.4% (0.6%-3.3%) | 3.400 | 6.948 | 7.0 | 6 | 1.48 | 2.80 |

## Notes

* Win rate counts only games solved within the attempt limit.
* Mean attempts on wins excludes losses; it is always reported with win rate.
* Failure penalty encodes a loss as `max_attempts + 1`.
* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.
* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.
* This report is generated from reproducible benchmark JSON, not typed manually.
