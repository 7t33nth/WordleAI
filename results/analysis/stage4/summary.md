# Stage 4 evidence bundle: first model analysis (en_5_normal)

Generated: 2026-11-10T15:21:12.103989+00:00

## Locked configuration

* Game: `en_5_normal` (`classic_2022_v1`)
* Language/length/mode: en / 5 / normal
* Answers/guesses: 2315 / 12972
* Test split: seed 42, 348 answers

## Metrics

| Solver | Split | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (penalty) | Median | Worst | Median ms | p95 ms |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| b4_test | test | 348 | 100.0% (98.9%-100.0%) | 3.491 | 3.491 | 3.0 | 5 | 125.45 | 426.61 |
| bc_test | test | 348 | 100.0% (98.9%-100.0%) | 3.497 | 3.497 | 3.0 | 5 | 28.66 | 37.53 |
| ppo_test | test | 348 | 0.3% (0.1%-1.6%) | 2.000 | 6.986 | 7.0 | 6 | 1.50 | 2.75 |
| b4_validation | validation | 347 | 100.0% (98.9%-100.0%) | 3.496 | 3.496 | 3.0 | 5 | 122.79 | 398.21 |
| bc_validation | validation | 347 | 100.0% (98.9%-100.0%) | 3.501 | 3.501 | 3.0 | 6 | 27.08 | 31.47 |
| ppo_validation | validation | 347 | 1.4% (0.6%-3.3%) | 3.400 | 6.948 | 7.0 | 6 | 0.88 | 1.86 |
| ppo_validation_archived | validation | 347 | 1.4% (0.6%-3.3%) | 3.400 | 6.948 | 7.0 | 6 | 1.48 | 2.80 |

## Paired comparisons

* BC vs B4 on test: mean attempt difference +0.0057 (95% CI -0.0144..+0.0259); BC better on 5, worse on 7.
* PPO vs BC on test: mean attempt difference +3.4885 (95% CI +3.4195..+3.5546).

## Failure modes

* PPO candidate-guess share: 0.000
* PPO mean chosen/max entropy ratio: 0.549
* PPO losses with one final candidate: 225 of 347
* PPO episodes with no candidate guess: 348 of 348
* PPO observed TensorBoard steps: 110592

## Cost

* Pattern matrix: 28.64 MiB (uint8)
* Matrix cold build: 2.86 s
* Matrix cache load: 2.584 s
* BC checkpoint load: 0.009 s
* PPO checkpoint load: 1.999 s

## Notes

* The test split was evaluated once with frozen models; no retuning followed.
* Only one BC training seed is available from stage 3. Additional seeds in this
  bundle are inference seeds and are reported separately from training variance.
* The archived PPO checkpoint is `best_model.zip`; it reproduces the recorded
  validation metrics, while the TensorBoard history ends before 200k steps.
