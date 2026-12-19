# Research website

The research note is a standalone static site in [`research-site/`](../research-site/).
It does not import `web/dist`, React, FastAPI, or any Render service. It uses
relative assets, plain HTML/CSS/JS, and no network requests at runtime.

## URL

The repository remote is:

```text
https://github.com/7t33nth/WordleAI.git
```

For a GitHub project site, the expected URL is therefore:

```text
https://7t33nth.github.io/WordleAI/
```

This URL is used centrally in the product by
[`web/src/lib/links.ts`](../web/src/lib/links.ts) as `RESEARCH_SITE_URL`. The
source repository is `SOURCE_REPO_URL` in the same file.

## Important: Pages activation is a repository-owner action

At the time this site was prepared, an unauthenticated request to the GitHub
repository returned 404, which means the repository appears to be private (or
otherwise not publicly visible). GitHub Pages for private repositories requires
an eligible GitHub plan. **Repository visibility and Pages settings were not
changed as part of this work, and the site was not published.**

Until Pages is enabled, the expected URL can return 404. This is an activation
state, not a broken site build.

### Exact activation steps

1. Confirm the repository is eligible for GitHub Pages (public repository, or a
   plan that supports Pages for private repositories).
2. Open **Settings → Pages** in the GitHub repository.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Run the **Research site** workflow from the **Actions** tab, or push a change
   under `research-site/` to `main`.
5. After the deploy job completes, open `https://7t33nth.github.io/WordleAI/`.

The workflow deliberately does **not** use `enablement: true`; it must not change
repository settings by itself. If Pages is not enabled, the `configure-pages`
step fails with a clear GitHub Pages error instead of silently altering the
repository.

## Workflow

[`.github/workflows/pages.yml`](../.github/workflows/pages.yml) is separate from
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml). It:

- triggers only on `main` pushes that touch `research-site/`, the validator, or
  the workflow file, plus manual `workflow_dispatch`;
- validates the static output with `scripts/validate_research_site.py`;
- uploads `research-site/` with the official `actions/upload-pages-artifact`;
- deploys with the official `actions/deploy-pages`;
- uses the `github-pages` environment and the minimum `pages: write` /
  `id-token: write` permissions.

It does not run product tests, so it cannot interfere with the existing CI
pipeline or change its results.

## Local preview and validation

```powershell
python -m http.server 8000 --directory research-site
# open http://localhost:8000/
```

```powershell
python scripts/validate_research_site.py
```

The validator uses only the Python standard library and checks:

- required files: `index.html`, `styles.css`, `app.js`, `favicon.svg`, `.nojekyll`;
- required sections: introduction, problem, methodology, results,
  generalization, limitations, reproducibility, conclusion;
- local asset and anchor references;
- duplicate ids and missing anchor targets;
- placeholder text and known fake domains;
- `target="_blank"` links use `rel="noopener noreferrer"`;
- verified content markers (for example `3.497`, `3.491`, `0.0057`, `37.5`,
  `96.3%`, `233,443`, `2.825`, `93.3%`, `96.0%`).

## Content and evidence rules

Every quantitative claim is taken from a frozen artifact:

| Claim | Artifact |
| :--- | :--- |
| Main B4 / BC / PPO comparison, paired interval, latency, PPO diagnostics | `results/analysis/stage4/metrics.json` |
| BC architecture, training data, best epoch, validation top-1 | `models/bc_en5/training_metrics.json` |
| B0–B4 English baselines | `results/baselines/en_5_normal/metrics.json` |
| Multi-length and length-7 transfer | `results/transfer/stage6/summary.json` |
| Hard Mode | `results/hard_mode/stage7/summary.json` |
| Russian | `results/russian/stage8/metrics.json` |
| Dataset sizes, hashes, licenses | `data/**/manifest.yaml` |
| Full narrative | `docs/final_report.md` |

The site states the model, language, word length, configuration, split, sample
size, and comparator for each experiment. Train, validation, test, and zero-shot
results are labeled separately.

### Documented discrepancies

- PPO's recorded run description claims 200,000 total timesteps; the preserved
  TensorBoard history ends at 110,592 environment steps, and the final 200k
  model was not archived. The archived best checkpoint reproduces the recorded
  validation metrics.
- The transfer summary stores absolute Windows checkpoint paths. The metrics are
  valid; the paths are not portable.
- The Russian summary JSON contains a mojibake alphabet field. The manifest,
  evaluation code, and numeric metrics are intact.
- The classic English word lists have unclear upstream licensing and are used
  for non-commercial research; redistribution requires review.

## App link

No public deployment URL for this app build could be verified. The previously
known `https://wordleai.onrender.com/` host serves a different, older
"Wordle Solver" application and does not expose `/api/ready` or `/api/ai/bc`.
The research site therefore links to the repository README for setup and
deployment instead of inventing an app URL. Replace that conclusion link only
after a real deployment of this build is verified.

## Languages and how the pages are built

The site has two pages: English at `research-site/index.html` and Russian at
`research-site/ru/index.html`. Both are generated from one template,
`scripts/research_site/template.html`, where each paragraph holds both
languages side by side as `[[English||Русский]]`. Edit the template, then run

```bash
python scripts/build_research_site.py
python scripts/validate_research_site.py
```

and commit the generated pages together with the template. The theme follows the
visitor's system setting and can be switched with the button in the header; the
choice is stored only in the visitor's own browser.
