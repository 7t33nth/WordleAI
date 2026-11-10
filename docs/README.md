# Документация WordleAI

* [Итоговый технический отчёт](final_report.md) — RQ, методология, все этапы,
  результаты, отрицательные результаты и ограничения.
* [Stage 3: runbook BC/PPO](training_en5.md) — окружение, обучение, evaluation.
* [Stage 4: анализ BC/PPO](stage4_analysis.md) — метрики, latency, причины
  деградации PPO.
* [Stage 5: multi-length](stage5_multilength.md) — padded observation,
  динамический action space, результаты на en_4/en_6.
* [Stage 6: zero-shot/few-shot](stage6_transfer.md) — перенос на en_7,
  direct control, ограничения протокола.
* [Stage 7: Hard Mode](stage7_hard_mode.md) — `hard_v1`, тесты, Normal/Hard
  сравнение.
* [Stage 8: русский язык](stage8_russian.md) — словарь `ru_5_2026_v1`,
  политика `ё/е`, русская BC, EN → RU probe.
* [Stage 9: UI](stage9_ui.md) — архитектура Streamlit, режимы, тесты,
  ограничения.

Происхождение и лицензии словарей: [`../data/README.md`](../data/README.md).
История релиза: [`../CHANGELOG.md`](../CHANGELOG.md).
