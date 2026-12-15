# WordleAI

Исследовательская платформа для Wordle-подобных игр: воспроизводимое игровое
ядро, алгоритмические baseline, Behavioral Cloning, PPO, перенос стратегии на
новую длину слова, Hard Mode, русские словари и браузерный продукт на
React + FastAPI. Обученный BC-агент — основной AI продукта: он даёт подсказки,
разбирает партии и решает слова в Live Demo.

![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Tests](https://img.shields.io/badge/tests-135%20passed-brightgreen)
![Status](https://img.shields.io/badge/release-v1.0.0-blue)

> Это независимый исследовательский проект. Он не аффилирован с NYT Wordle и
> не использует визуальную идентичность оригинальной игры.

![Демонстрация WordleAI: игра, решение ИИ и помощник](docs/assets/ui_demo.gif)

_Демонстрация UI: партия на классическом словаре, полный прогон обученного
BC-агента и помощник для внешней игры. Статические кадры — в разделе
«Демонстрация»._

## Что исследует проект

Главный вопрос: **переносится ли стратегия решения Wordle между конфигурациями
— длиной слова, словарём и языком — и какой ценой?**

Проект отвечает на него не одной «средней цифрой», а серией контролируемых
экспериментов:

1. Насколько сильны энтропийные baseline на классическом словаре?
2. Может ли BC имитировать сильного эксперта и превзойти его?
3. Почему PPO деградировал и что это говорит о постановке reward?
4. Работает ли одна multi-length модель на длинах, которых не было в обучении?
5. Помогает ли few-shot дообучение по сравнению с zero-shot и обучением с нуля?
6. Как меняется поведение решателей в Hard Mode?
7. Работает ли общее ядро с кириллицей и отдельным русским словарём?

Ответы, включая отрицательные, зафиксированы в таблицах ниже и в
[итоговом отчёте](docs/final_report.md).

## Ключевые результаты

Все числа получены на замороженных split'ах seed 42. Тестовые ответы не
использовались для генерации BC-траекторий, обучения, early stopping или
выбора checkpoint. «Попытки» — среднее с штрафом за поражение
`max_attempts + 1`.

| Этап | Конфигурация | Solver | Win rate | Попытки | Комментарий |
| :--- | :--- | :--- | ---: | ---: | :--- |
| 4 | `en_5_normal`, 348 test | B4 entropy | 100.0% | 3.491 | сильнейший практический baseline |
| 4 | `en_5_normal`, 348 test | BC | 100.0% | 3.497 | имитирует B4, но не превосходит |
| 4 | `en_5_normal`, 348 test | PPO | 0.3% | 6.986 | документированный коллапс |
| 5 | `en_4_normal`, 60 test | B4 / BC | 100% / 91.7% | 3.517 / 4.117 | отрицательный результат BC на L=4 |
| 5 | `en_6_normal`, 40 test | B4 / BC | 100% / 100% | 2.675 / 2.900 | BC быстрее B4, но чуть слабее |
| 6 | `en_7_normal`, 40 test | zero-shot BC | 100.0% | 2.825 | длина 7 не была в обучении |
| 6 | `en_7_normal`, 40 test | few-shot 5 | 100.0% | 2.525 | лучший few-shot бюджет |
| 6 | `en_7_normal`, 40 test | direct scratch 50 | 5.0% | 6.925 | pretraining критичен |
| 6 | `en_7_normal`, 40 test | B4 | 100.0% | 2.400 | BC уступает 0.125 попытки |
| 7 | `en_5_normal`, 60 test | B4 / BC | 100% / 95.0% | 3.400 / 3.750 | согласованные модели |
| 7 | `en_5_hard`, те же 60 | B4 / BC | 100% / 93.3% | 3.567 / 3.783 | Hard Mode слегка дороже |
| 8 | `ru_5_normal`, 75 test | B4 / BC | 100% / 96.0% | 2.973 / 3.293 | отдельная русская модель |

Главный вывод: **перенос на новую длину работает, few-shot даёт небольшой
выигрыш, pretraining критичен, но BC не превосходит своего учителя B4 по числу
попыток.** Практическое преимущество BC — скорость: один forward pass вместо
перебора энтропии по словарю. Поэтому в продукте BC выбран основным агентом, а
B0–B4 остаются исследовательскими baseline.

## Демонстрация

| Играть | ИИ решает загаданное слово |
| :---: | :---: |
| ![Партия](docs/assets/ui_play.png) | ![ИИ решает](docs/assets/ui_ai_solve.png) |

Streamlit-оболочка для исследований:

```bash
python main.py ui
# или
streamlit run ui/app.py
```

Она содержит четыре режима: «Играть», «Помощник для внешней игры», «ИИ решает
загаданное слово» и «Отчёты». UI не реализует правила заново: цвета,
повторяющиеся буквы, Hard Mode, проверка словаря и маска допустимых действий
приходят из общего ядра.

## Веб-приложение (React + FastAPI)

Продуктовый интерфейс находится в `web/`: доступные карточки выбора
(язык / длина / режим), игра с подсказками BC, статистика со стриком и
отдельная иммерсивная **BC Live Demo**, которая проигрывает реальную
траекторию модели. Backend отдаёт статику и API из одного процесса FastAPI.

```bash
# backend + API
pip install -e ".[dev,product,ml]"

# frontend (сборка кладётся в web/dist и раздаётся FastAPI)
cd web
npm ci
npm run build
cd ..

uvicorn api.main:create_app --factory --host 127.0.0.1 --port 8000
```

Проверка состояния продукта и BC-агента:

```bash
curl http://127.0.0.1:8000/api/ready
curl http://127.0.0.1:8000/api/ai/bc
```

`/api/ai/bc` возвращает только те конфигурации, для которых реально загружен и
проверен настоящий checkpoint. Если модель недоступна, API отвечает явной
ошибкой `bc_unavailable`; тихого переключения на B4 нет. `render.yaml` и
`Dockerfile` описывают CPU-only деплой на free Render plan.

## Быстрый старт

Требования: Python 3.11 или 3.12. Проект тестировался на Windows и в CI на
Ubuntu.

```bash
python -m venv .venv
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
# Linux/macOS
source .venv/bin/activate

python -m pip install --upgrade pip
pip install -e ".[dev]"
```

Опциональные группы зависимостей:

```bash
pip install -e ".[dev,ml]"   # PyTorch, SB3, Gymnasium, TensorBoard
pip install -e ".[dev,ui]"   # Streamlit
pip install -e ".[dev,ml,ui]"
```

Проверка установки и данных:

```bash
pytest
ruff check .
python main.py config-check --config configs/games/en_5_normal.yaml
```

Основные команды:

```bash
# сыграть партию в терминале
python main.py play --config configs/games/en_5_normal.yaml

# benchmark алгоритмических baseline
python main.py benchmark --config configs/games/en_5_normal.yaml --split test

# один ответ одним решателем
python main.py solve --config configs/games/en_5_normal.yaml \
  --solver b4_entropy_candidate_tiebreak --answer crane

# проверить Gymnasium-среду
python main.py env-check --config configs/games/en_5_normal.yaml

# веб-интерфейс
python main.py ui --port 8501
```

## Архитектура

```text
wordle/        игровое ядро: конфигурации, словари, паттерны, режимы, игра
solvers/       B0–B4, entropy, candidate tie-break, BC/PPO-обёртки
environment/   Gymnasium-среда и observation/action spaces
evaluation/    splits, метрики, Wilson/bootstrap CI, отчёты, графики
api/           FastAPI routes, sessions, schemas и product orchestration
ui/            framework-independent services + Streamlit shell
web/           React 19 + Vite PWA (игра, стрик, конфигуратор, BC demo)
scripts/       подготовка словарей и воспроизводимые stage-runners
configs/       game configs, language configs, experiment configs
data/          версионированные словари и манифесты
tests/         unit, integration, ML-smoke и UI smoke тесты
results/       JSON/CSV/PNG-артефакты экспериментов
docs/          stage-документы, отчёт, runbook
models/        research checkpoints + 5 продуктовых BC-весов (в git)
```

Ключевое разделение: **ядро не знает о модели, модель не знает о UI, UI не
дублирует правила.** Решатели получают `GameStateView` и
`legal_guess_indices`; маска Normal/Hard Mode строится в `wordle/modes.py`.

## Правила, словари и Unicode

Поддерживаются Normal Mode (`classic_v1`), Hard Mode (`hard_v1`) и отдельный
экспериментальный `strict_candidate_v1`.

`hard_v1`:

* зелёные буквы фиксируются на позициях;
* жёлтые обязаны присутствовать в следующей догадке;
* жёлтая буква не может остаться на прежней позиции;
* подтверждённая кратность задаёт нижнюю границу числа копий;
* серые верхние границы используются для фильтрации кандидатов, но не
  добавляются в action mask;
* повторные догадки запрещены настройкой конфигурации.

Словари версионированы, проверяются по SHA-256 при загрузке, а ответы всегда
являются подмножеством допустимых догадок.

| Dataset | Язык | Длины | Ответы | Догадки | Лицензия |
| :--- | :--- | :--- | ---: | ---: | :--- |
| `classic_2022_v1` | en | 5 | 2 315 | 12 972 | исследовательское использование, см. `data/README.md` |
| `multi_length_2026_v1` | en | 4, 6, 7 | 500 / 700 / 700 | 7 190 / 29 884 / 41 999 | MIT + Unlicense |
| `ru_5_2026_v1` | ru | 5 | 500 | 25 647 | MIT |

Политика русского словаря: Unicode NFC, lowercase, `ё → е`, алфавит из 32
букв. Частотный русский answer list содержит имена, словоформы и разговорную
лексику; это воспроизводимый исследовательский список, а не выверенный
официальный словарь Wordle.

## Baseline и ML-агенты

* **B0** — случайная догадка из Guess dictionary.
* **B1** — случайный кандидат.
* **B2** — частотная эвристика.
* **B3** — жадная максимизация энтропии.
* **B4** — энтропия + tie-break по кандидату; эксперт для BC.
* **BC** — candidate-conditioned scorer: состояние кодируется один раз, затем
  скалярно оцениваются только легальные действия.
* **PPO** — MaskablePPO с фиксированным action space; на stage 3–4
  деградировал и сохранён как отрицательный результат.

BC-архитектура использует padded-словарь и pad-masked word encoder. Для
multi-length checkpoint: `padded_length=7`, `length_features=2`, observation
dim 1851. Старый `observation-v1` сохранён бит-в-бит для checkpoint'ов L=5.

## Evaluation protocol

* Split фиксируется seed 42 и хранится в `results/splits/*.json`.
* Train используется для экспертных траекторий и обновлений; validation — для
  early stopping и выбора checkpoint; test — только для финальной оценки.
* Zero-shot: target-обновлений нет, оценивается замороженный checkpoint.
* Few-shot: бюджеты 5/10/25/50 — вложенные подмножества `adapt_pool` из train.
  `adapt_test` — первые 40 ответов test-сплита en_7, не участвует в обучении.
* Direct control: модель с нуля на тех же 50 эпизодах.
* Метрики: win rate с Wilson CI, mean attempts с failure penalty, bootstrap CI,
  распределение попыток, median/worst, p95 latency.
* Один training seed на эксперимент; это ограничение, а не доказательство
  устойчивости.

## Отрицательные результаты и ограничения

Проект показывает не только успехи:

* **PPO коллапсировал.** Архивный best checkpoint даёт 0.3% на test и 1.4% на
  validation. Политика никогда не называет кандидата, хотя ответ остаётся в
  финальном множестве. TensorBoard обрывается на 110 592 шагах; финальный
  checkpoint 200k не сохранён. Это зафиксировано как negative result.
* **BC не превосходит B4.** На en_5 парная разница +0.0057 попытки
  статистически неотличима от нуля; траектории совпадают в 96.3%.
* **BC на en_4 хуже B4**: 91.7% против 100% и 4.117 против 3.517 попытки.
  Малый train-набор и общая capacity на две длины — честное ограничение.
* **Few-shot кривая не монотонна.** 5/10/25/50 эпизодов дают 2.525/2.550/
  2.675/2.625; различия меньше ширины интервалов. Нельзя заявлять scaling law.
* **Few-shot PPO не запускался.** Выход PPO привязан к размеру словаря, а
  минимальный rollout SB3 превышает бюджеты 5–50 эпизодов.
* **EN → RU transfer не заявляется.** Английский checkpoint несовместим по
  словарю символов и форме observation; compatibility probe возвращает
  `ValueError`. Русская модель обучена с нуля.
* **Русский answer list — частотный**, а не выверенный игровой.
* **Полный русский Hard/Normal эксперимент не запускался**; Hard Mode на
  кириллице покрыт конфигурацией и unit-тестами.
* **Один seed, малые тестовые выборки, CPU-only.** Интервалы широкие;
  различия в десятые доли попытки не объявляются значимыми.
* **Основные research-веса не коммитятся.** `.gitignore` исключает
  `models/**/*.pt` и `*.zip`; в git намеренно включены только пять продуктовых
  BC-checkpoint'ов, которые загружает веб-приложение. Остальные эксперименты
  воспроизводятся обучением.
* **UI локальный и однопользовательский**: без аутентификации, комнат и
  интеграции с внешними сайтами.

## Воспроизведение этапов

```bash
# stage 4: анализ сохранённых артефактов BC/PPO
python scripts/analyze_stage4.py

# stage 5: multi-length BC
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

# stage 6: zero-shot / few-shot transfer на en_7
python scripts/run_stage6_transfer.py

# stage 7: Normal vs Hard
python scripts/run_stage7_hard.py

# stage 8: русский словарь и BC
python scripts/prepare_russian.py
python scripts/run_stage8_russian.py
```

Полные команды и ожидаемые артефакты — в stage-документах:

* [Stage 4: анализ BC/PPO](docs/stage4_analysis.md)
* [Stage 5: multi-length](docs/stage5_multilength.md)
* [Stage 6: zero-shot/few-shot](docs/stage6_transfer.md)
* [Stage 7: Hard Mode](docs/stage7_hard_mode.md)
* [Stage 8: русский язык](docs/stage8_russian.md)
* [Stage 9: UI](docs/stage9_ui.md)
* [Stage 3 runbook: BC/PPO](docs/training_en5.md)
* [Research website: публикация и активация](docs/research_website.md)

## Research website

Исследовательская записка вынесена в отдельный статический сайт
[`research-site/`](research-site/). Он не зависит от React, FastAPI или Render,
использует относительные ассеты и публикуется через GitHub Pages workflow
`.github/workflows/pages.yml`.

Ожидаемый адрес проекта: **https://7t33nth.github.io/WordleAI/**. На момент
подготовки репозиторий выглядит приватным (неаутентифицированный запрос к
GitHub возвращает 404), поэтому для публикации владельцу нужно включить GitHub
Pages: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Видимость репозитория и настройки Pages в рамках этой работы не менялись, сайт
не публиковался. Точные шаги, проверка и ограничения описаны в
[`docs/research_website.md`](docs/research_website.md).

Локальная проверка:

```powershell
python -m http.server 8000 --directory research-site
python scripts/validate_research_site.py
```

## Структура результатов

```text
results/
├── analysis/stage4/       # сравнение B4/BC/PPO, кривые, latency
├── agents/                # BC validation/test, PPO validation
├── baselines/             # B0–B4 по конфигурациям
├── transfer/stage6/       # zero-shot, few-shot, direct control
├── hard_mode/stage7/      # normal/hard, summary.json, график
├── russian/stage8/        # русский BC, baseline, compatibility probe
└── splits/                # замороженные split'ы seed 42
```

Каждый отчёт содержит `results.json`, `metrics.json`, `summary.md`,
`episodes.csv` и PNG-графики. Машинные сводки этапов лежат в
`summary.json`.

## Разработка

```bash
pytest                 # 135 тестов
ruff check .           # линтер
ruff format --check .  # форматирование
```

CI workflow: `.github/workflows/ci.yml`, Python 3.11/3.12, lint + format +
pytest. ML-тесты помечены `ml`, тяжёлые — `slow`.

Правила: не использовать test-сплит для настройки; не дублировать правила в
UI или решателях; новые словари добавлять только новой версией с манифестом,
хэшами и лицензией; отрицательные результаты документировать.

## Лицензии и данные

Код распространяется по MIT (`LICENSE`). Словари лицензируются отдельно:

* `FrequencyWords` — MIT;
* `dwyl/english-words` — Unlicense;
* `danakt/russian-words` — MIT;
* классический английский список — без явной лицензии upstream, включён для
  некоммерческого исследования; условия требуют повторной проверки перед
  публикацией данных.

Происхождение, даты загрузки, SHA-256, нормализация и ограничения описаны в
[`data/README.md`](data/README.md) и манифестах `data/**/manifest.yaml`.

## Планы развития

* Полноразмерное multi-length обучение на всех длинах и нескольких seeds.
* Отдельный протокол cross-lingual transfer с общим Unicode-vocabulary или
  language adapters.
* Исправление PPO: reward ablation, логирование candidate-guess share,
  архивирование финального checkpoint.
* Полный русский Hard/Normal benchmark.
* Публичное демо и запись GIF/видео с интерактивными сценариями.
* Расширение UI: сохранение истории, экспорт партии, сравнение решателей.

## Итоговый отчёт и релиз

* [Технический отчёт](docs/final_report.md) — методология, RQ, все этапы,
  таблицы, отрицательные результаты и выводы.
* [Release notes v1.0.0](CHANGELOG.md).

## Разделенное развертывание (Static Hosting + API Service)

Для возможности разделенного развертывания на Render Static Site и Render Web Service:

1. **Frontend (Static Site)**: 
   - Соберите клиентскую часть: `cd web && npm run build`
   - Разместите содержимое директории `web/dist` на CDN или Render Static Site

2. **API (Web Service)**:
   - Разместите сервер FastAPI на Render Web Service
   - Настройте переменную окружения `VITE_API_BASE` при сборке frontend'а, чтобы указать URL API сервиса

3. **Конфигурация**:
   - Убедитесь, что переменная `VITE_API_BASE` указывает на ваш API сервер
   - Для разработки используйте `VITE_API_BASE=http://localhost:8000`
   - Для продакшена используйте URL вашего Render Web Service

Клиент будет отображать интерфейс немедленно, а проверка доступности API будет происходить в фоне после загрузки.
