# Stage 5: поддержка слов разной длины и динамический выбор действий

Документ фиксирует этап 5: переход от жёстко зашитой длины 5 к единому
наблюдению и scorer'у, которые обслуживают конфигурации с разной длиной слова,
не меняя поведение уже обученных пятибуквенных моделей. Все результаты ниже
получены на замороженных split'ах seed 42; тестовая выборка не использовалась
для генерации BC-данных, обучения или выбора checkpoint.

## 1. Что изменено

* `FeatureTable` и `ObservationSpec` получили `padded_length` и
  `length_features`. Наблюдение версии `wordle-ai/observation-v2` дополнено
  двумя скалярами длины: `L / L_max` и `(L_max - L) / L_max`.
* Слова кодируются в общий padded-словарь: позиции за пределами реальной длины
  заполняются pad-токеном. `WordEncoder` маскирует pad-позиции при
  mean/max-пулинге, поэтому одна модель принимает слова разной длины.
* `CandidateScorer` по-прежнему оценивает произвольный набор легальных
  действий. Каждая конфигурация передаёт собственные `guess_words`,
  `guess_token_ids` и `legal_action_mask`, поэтому число и состав действий
  определяется игрой, а не фиксированным выходом сети.
* `main.py` получил команды `bc-generate --padded-length`,
  `bc-train --padded-length` и `bc-train-multi`, принимающую повторяемые пары
  `GAME_CONFIG=DATASET`.
* `CandidateScorerSolver` строит padded-таблицу из checkpoint и проверяет, что
  длина целевой конфигурации не превышает `sequence_length` модели.

Старый формат `wordle-ai/observation-v1` сохранён без изменений: при
`padded_length == word_length` и `length_features == 0` кодирование бит-в-бит
совпадает с этапами 1–4. Это проверено воспроизведением первых ходов
checkpoint `models/bc_en5/bc_model.pt` на ответе `abhor`: `soare`, затем
`maron`, как в `results/analysis/stage4/bc_test/results.json`.

## 2. Словари

Новый версионированный датасет `data/en/multi_length_v1`,
`multi_length_2026_v1`:

| Длина | Ответы | Допустимые догадки | Источник ответов | Источник догадок |
| ---: | ---: | ---: | :--- | :--- |
| 4 | 500 | 7 190 | FrequencyWords `en_50k` (MIT) | `dwyl/english-words` (Unlicense) |
| 6 | 700 | 29 884 | FrequencyWords `en_50k` (MIT) | `dwyl/english-words` (Unlicense) |
| 7 | 700 | 41 999 | FrequencyWords `en_50k` (MIT) | `dwyl/english-words` (Unlicense) |

Ответы — самые частотные слова соответствующей длины; догадки — объединение
ответов и всех слов той же длины из `dwyl/english-words`. Нормализация: NFC,
strip, lowercase; проверка `^[a-z]{N}$`; дубликаты удалены. SHA-256 и полные
условия лицензий записаны в `data/en/multi_length_v1/manifest.yaml`.
Скрипт воспроизведения: `scripts/prepare_multi_length_en.py`.

Длина 7 **не участвует** в обучении multi-length BC на этапе 5. Она остаётся
held-out целью для zero-shot/few-shot протокола этапа 6.

## 3. Протокол обучения

Общая padded-длина `L_max = 7`, `length_features = 2`, размер наблюдения
1851, размер relation-вектора 35. Модель обучалась на train-сплитах:

| Конфигурация | Train-ответы | Train-решений | Validation-ответы | Validation-решений |
| :--- | ---: | ---: | ---: | ---: |
| `en_4_normal` | 150 из 350 | 535 | 40 из 75 | 142 |
| `en_6_normal` | 120 из 489 | 309 | 30 из 105 | 77 |

BC-траектории сгенерированы экспертом
`b4_entropy_candidate_tiebreak` только на train. Validation использовалась
для early stopping и выбора checkpoint. Тест `en_4` (60 ответов) и `en_6`
(40 ответов) оценивался после заморозки модели.

Гиперпараметры: `epochs=12`, `batch_size=16`, `learning_rate=8e-4`,
`weight_decay=1e-4`, `dropout=0.1`, `max_batches_per_epoch=20`,
`early_stopping_patience=4`, seed 42, CPU. Полный конфиг:
`configs/experiments/multilength_bc.yaml`.

Ограничение протокола: из-за CPU-окружения использованы подмножества
train-ответов и ограничение батчей на эпоху. Это research-прогон, а не
финальное масштабное обучение; числа не следует напрямую сравнивать с
полноразмерным BC `en_5` из этапа 4.

## 4. Результаты

### 4.1. Обучение

Checkpoint: `models/bc_multilength/bc_model.pt`, best epoch 10 из 12,
299 287 параметров. Метрики экспертных действий (не win rate):

| Эпоха | Train loss | Train acc | Validation loss | Validation acc |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 7.307 | 0.210 | 8.994 | 0.137 |
| 4 | 3.057 | 0.510 | 2.864 | 0.548 |
| 8 | 0.904 | 0.831 | 1.235 | 0.781 |
| 10 (best) | 0.556 | 0.865 | 1.010 | 0.854 |
| 12 | 0.341 | 0.921 | 1.259 | 0.826 |

После эпохи 10 validation loss растёт, а train loss продолжает падать —
признак переобучения на малом наборе. Early stopping выбрал epoch 10.
Кривые: `models/bc_multilength/training_curves.png`, полная история:
`models/bc_multilength/training_metrics.json`.

Из-за `max_batches_per_epoch=20` одна эпоха видит не все train-решения:
629 из 844 сэмплов (320 из 535 для L=4 и все 309 для L=6). Это осознанное
ограничение CPU-прогона.

### 4.2. Замороженный тест

| Конфигурация | Solver | Win rate (95% CI) | Mean attempts | Median | Worst | p95 latency, ms |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| `en_4` (60 ответов) | B4 entropy | 100.0% (94.0–100.0%) | 3.517 | 4 | 5 | 48.5 |
| `en_4` (60 ответов) | multi-length BC | 91.7% (81.9–96.4%) | 4.117 | 4 | 6 | 21.1 |
| `en_6` (40 ответов) | B4 entropy | 100.0% (91.2–100.0%) | 2.675 | 3 | 4 | 1455.4 |
| `en_6` (40 ответов) | multi-length BC | 100.0% (91.2–100.0%) | 2.900 | 3 | 4 | 106.9 |

Распределение попыток:

| Конфигурация / solver | 2 | 3 | 4 | 5 | 6 | Поражение |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `en_4` B4 | 2 | 27 | 29 | 2 | 0 | 0 |
| `en_4` multi-length BC | 3 | 14 | 28 | 8 | 7 | 5 |
| `en_6` B4 | 14 | 25 | 1 | 0 | 0 | 0 |
| `en_6` multi-length BC | 10 | 24 | 6 | 0 | 0 | 0 |

Наблюдения:

* На `en_6` multi-length BC решает все 40 тестовых игр и уступает B4 всего
  0.225 попытки, но работает примерно в 13 раз быстрее (p95 107 мс против
  1455 мс), потому что делает один forward pass вместо перебора энтропии.
* На `en_4` качество заметно ниже: 5 поражений из 60 и +0.600 попытки к B4.
  Это честный отрицательный результат: 150 train-ответов и 535 решений
  недостаточно, а общая модель делит capacity между длинами. Мы не подбирали
  гиперпараметры по тесту и не скрываем это ухудшение.
* Тестовые выборки малы, поэтому интервалы широкие. Для `en_4` интервалы
  win rate BC и B4 перекрываются (81.9–96.4% против 94.0–100.0%), так что
  разница на этом объёме статистически не доказана; наблюдается лишь 5
  поражений и рост среднего числа попыток. Вывод об обобщении требует
  полноразмерного обучения.

Артефакты: `results/agents/bc_multilength_en_4_test/`,
`results/agents/bc_multilength_en_6_test/`,
`results/baselines/en_4_normal_test60/`,
`results/baselines/en_6_normal_test40/`.

### 4.3. Validation (мониторинг, не выбор по win rate)

Checkpoint выбирался по validation loss экспертных действий, а не по win
rate. Для полноты приведём win rate на validation после заморозки:

| Конфигурация | Ответы | Win rate (95% CI) | Mean attempts | p95 latency, ms |
| :--- | ---: | ---: | ---: | ---: |
| `en_4` | 75 | 98.7% (92.8–99.8%) | 4.040 | 20.1 |
| `en_6` | 105 | 97.1% (91.9–99.0%) | 3.057 | 109.6 |

На `en_4` validation заметно выше теста (98.7% против 91.7%), на `en_6` —
немного ниже (97.1% против 100%). При выборках 75–105 эпизодов такой разброс
ожидаем; он не использовался для дополнительного подбора модели.

### 4.4. Baseline B4

B4 — тот же эксперт, на траекториях которого обучался BC. На `en_4` он
решает 60/60 за 3.517 попытки, на `en_6` — 40/40 за 2.675. Это сильный
ориентир для imitation на данных подмножествах, а не доказательство
оптимальности: B4 сам не является идеальным решателем, но на этих коротких
словарях он очень силён.

## 5. Совместимость и воспроизводимость

* `models/bc_en5/bc_model.pt` загружается с `max_word_length=None` и
  воспроизводит прежние решения.
* Для multi-length checkpoint `scorer_config.max_word_length = 7`;
  `CandidateScorerSolver` автоматически создаёт `FeatureTable` с
  `padded_length=7` и `length_features=2` для любой конфигурации длины ≤ 7.
* Датасеты проверяют `observation_version`, `observation_dim`, `relation_dim`,
  число ответов/догадок и fingerprint конфигурации при загрузке.

Команды:

```bash
python main.py bc-generate --config configs/games/en_4_normal.yaml \
  --split train --output data/bc/en_4_normal/train.npz --padded-length 7
python main.py bc-generate --config configs/games/en_6_normal.yaml \
  --split train --output data/bc/en_6_normal/train.npz --padded-length 7
python main.py bc-train-multi --experiment configs/experiments/multilength_bc.yaml \
  --train configs/games/en_4_normal.yaml=data/bc/en_4_normal/train.npz \
  --train configs/games/en_6_normal.yaml=data/bc/en_6_normal/train.npz \
  --validation configs/games/en_4_normal.yaml=data/bc/en_4_normal/validation.npz \
  --validation configs/games/en_6_normal.yaml=data/bc/en_6_normal/validation.npz \
  --padded-length 7
python main.py evaluate --kind bc --model models/bc_multilength/bc_model.pt \
  --config configs/games/en_4_normal.yaml --split test --limit 60
python main.py evaluate --kind bc --model models/bc_multilength/bc_model.pt \
  --config configs/games/en_6_normal.yaml --split test --limit 40
```

## 6. Ограничения и честные выводы

* Модель обучалась на двух длинах (4 и 6), а не на всём диапазоне 1–7.
  Длина 5 поддерживается архитектурно, но в multi-length обучение не входила.
* Использованы подмножества ответов и батчей; это снижает качество и делает
  сравнение с полноразмерными моделями нечестным.
* Один seed обучения. Разброс между seed'ами не измерен.
* Тестовые выборки малы (60 и 40 эпизодов), поэтому доверительные интервалы
  широкие; выводы носят характер проверки работоспособности, а не финального
  качества.
* Динамический выбор действий означает разный размер action space для каждой
  конфигурации; один checkpoint нельзя использовать с чужим словарём догадок
  без пересчёта `guess_token_ids`.
* PPO в этом этапе не масштабировался на несколько длин: архитектура
  `MaskablePPO` остаётся привязанной к фиксированному числу действий.
