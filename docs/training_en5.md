# Stage 3 training guide: BC and MaskablePPO (English 5, Normal Mode)

This guide is intentionally a local runbook, not the project README.  It
describes how to take the stage-3 code from a clean checkout to validated BC
and PPO agents on an RTX 3060 12 GB.  No test-split answer may be used for BC
generation or PPO updates.

## 1. Environment

The repository `.venv` uses Python 3.12.  Install the project and the optional
ML stack:

```powershell
uv pip install --python .venv\Scripts\python.exe -e ".[dev,ml]"
```

PyPI/CPU PyTorch is enough to run tests, but for the RTX 3060 install the CUDA
wheel explicitly (CUDA 12.4 is a good default for current drivers):

```powershell
uv pip install --python .venv\Scripts\python.exe `
  --index-url https://download.pytorch.org/whl/cu124 "torch>=2.3"
.\.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

The second command must print `True` and the GPU name.  If it prints `False`,
fix the CUDA/driver installation before training.

## 2. Sanity checks (no training)

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe main.py env-check --config configs/games/en_5_normal.yaml
```

`env-check` must report the Gymnasium checker passed, observation shape
`(1345,)`, action space `Discrete(12972)`, and one legal sample step.  The
testing suite also contains a smoke BC training test marked `ml`; it runs on a
tiny temporary configuration and does not touch the real split.

## 3. Generate expert trajectories

Only the train split is used for BC training.  Generate validation trajectories
separately for monitoring; never use the test split for model selection.

```powershell
.\.venv\Scripts\python.exe main.py bc-generate `
  --experiment configs/experiments/bc_en5.yaml --split train

.\.venv\Scripts\python.exe main.py bc-generate `
  --experiment configs/experiments/bc_en5.yaml --split validation
```

Expected outputs:

* `data/bc/en_5_normal/train.npz`
* `data/bc/en_5_normal/validation.npz`

The default expert is B4 (`b4_entropy_candidate_tiebreak`), the strongest
stage-2 baseline.  Generation is the slow part: B4 needs a full entropy pass
per decision, so expect roughly 15-25 minutes for the train split and a few
minutes for validation on a modern CPU.  The `.npz` files contain the visible
observation, expert action, legal-action mask and candidate mask for every
decision.

## 4. Train BC-only

```powershell
.\.venv\Scripts\python.exe main.py bc-train `
  --experiment configs/experiments/bc_en5.yaml `
  --dataset data/bc/en_5_normal/train.npz `
  --validation-dataset data/bc/en_5_normal/validation.npz
```

Outputs under `models/bc_en5/`:

* `bc_model.pt` - best validation checkpoint;
* `training_metrics.json` - history, architecture, dataset metadata, best epoch;
* `training_curves.png` - train/validation loss and top-1 accuracy.

The model is a candidate-conditioned scorer: it encodes the state once and
scores any set of legal words, so it does not have a fixed 12,972-way output
layer.  It uses the legal-action mask during both training and inference.

## 5. Evaluate BC-only without touching test

```powershell
.\.venv\Scripts\python.exe main.py evaluate `
  --kind bc --model models/bc_en5/bc_model.pt `
  --experiment configs/experiments/bc_en5.yaml `
  --split validation `
  --output results/agents/bc_en5_validation
```

For a fair reference, run the B4 baseline on the same validation split:

```powershell
.\.venv\Scripts\python.exe main.py benchmark `
  --experiment configs/experiments/baseline_en5.yaml `
  --split validation --solvers b4_entropy_candidate_tiebreak `
  --output results/baselines/en_5_normal_validation
```

## 6. Train BC-initialized MaskablePPO

The PPO run warm-starts the same fixed-output MLP policy with BC on the train
dataset, then fine-tunes it with masked PPO.  This is the `BC PPO` condition.

```powershell
.\.venv\Scripts\python.exe main.py ppo-train `
  --experiment configs/experiments/ppo_en5.yaml `
  --device cuda `
  --timesteps 200000
```

The config already points at `data/bc/en_5_normal/train.npz`.  For the
`PPO from scratch` ablation, add `--no-bc`.  For a shorter first run, use
`--timesteps 50000`; do not lower `n_steps` below the configured batch size.

Outputs under `models/ppo_en5/`:

* `ppo_model.zip` - final model;
* `best/best_model.zip` - best validation checkpoint from `MaskableEvalCallback`;
* `ppo_training.json` - PPO config, BC warm-start metrics, validation win rate;
* `validation/` - results, summary and plots on the validation split;
* `tensorboard/` - TensorBoard event files;
* `eval/evaluations.npz` - validation reward/length history.

Start TensorBoard in a second terminal:

```powershell
.\.venv\Scripts\tensorboard.exe --logdir models/ppo_en5/tensorboard
```

## 7. What success looks like

### Environment and data integrity

* `env-check` passes and no invalid action is ever executed.
* BC metadata says `split_name: train`; the `answers` list is the train split
  only.
* `invalid_action_rate` in `training_metrics.json` is exactly `0.0`.

### BC-only

Look at `training_metrics.json` and `training_curves.png`:

* Validation loss decreases and then plateaus; it should not rise while train
  loss keeps falling (that is overfitting).
* Validation top-1 accuracy should be high enough to imitate B4 on the states
  it visits.  Treat roughly `>= 0.80` as usable and `>= 0.90` as strong; the
  exact value depends on the expert and the state distribution.
* Top-5 accuracy should be close to `1.0`.
* BC-only validation win rate should be in the same range as B4 on validation.
  It does not have to beat B4; BC is bounded by its teacher.  A large gap means
  an architecture/training problem, not an RL problem.
* Decision latency should remain practical (the scorer evaluates only legal
  words at inference).

### BC PPO

In TensorBoard and `ppo_training.json`:

* `rollout/ep_rew_mean` increases over the first tens of thousands of steps and
  then stabilizes; a flat line from the start usually means the policy is not
  exploring or the reward is misconfigured.
* `train/approx_kl` stays small (typically below ~0.03); a large spike is a
  sign to reduce the learning rate.
* `train/clip_fraction` stays roughly in the `0.05-0.3` range; near `0` means
  updates are too conservative, near `1` means they are too aggressive.
* `train/entropy_loss` should not collapse to zero immediately; some entropy is
  needed to explore alternative guesses.
* `eval/mean_reward` and `eval/mean_ep_length` should improve together: higher
  reward with shorter episodes means the agent is solving games faster.
* Validation win rate should be at least as good as BC-only, or the difference
  should be small and explained.  A PPO run that loses to its BC initialization
  is a negative result to record, not a reason to tune on test.
* No NaNs/Infs in losses, and `invalid_action_rate` must remain zero.

### Readiness for stage 4

Stage 4 is the controlled comparison/ablation stage.  Move on only when:

1. BC-only and BC PPO both have reproducible validation results on the locked
   split, with seeds/configs saved;
2. BC PPO and BC-only are compared directly, and PPO-from-scratch is available
   as an ablation;
3. the test split has not been used for BC generation, early stopping, reward
   tuning or PPO updates;
4. the comparison includes win rate, attempt distribution, mean attempts with
   failure penalty, confidence intervals and decision latency;
5. negative or neutral PPO results are documented rather than hidden.

Only after these conditions are met should the frozen models be evaluated once
on the test split:

```powershell
.\.venv\Scripts\python.exe main.py evaluate `
  --kind bc --model models/bc_en5/bc_model.pt `
  --experiment configs/experiments/bc_en5.yaml --split test

.\.venv\Scripts\python.exe main.py evaluate `
  --kind ppo --model models/ppo_en5/ppo_model.zip `
  --experiment configs/experiments/ppo_en5.yaml --split test
```
