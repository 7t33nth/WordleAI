# Dictionary data

This directory contains real-word dictionaries used by game configurations.
Every dataset must document its source, version, normalization policy, counts,
hashes, and licensing status. Code and data are licensed separately.

## English classic configuration

| Property | Value |
| :--- | :--- |
| Dataset ID | `classic_en_5` |
| Version | `classic_2022_v1` |
| Language | English (`en`) |
| Word length | 5 |
| Answer dictionary | 2,315 words |
| Guess dictionary | 12,972 words |
| Answer subset of guesses | Yes, validated during preparation and config loading |
| Normalization | Unicode NFC, strip, lowercase |
| Word validation | `^[a-z]{5}$`, duplicates removed |
| Answer order | lexicographic |
| Guess order | lexicographic union of answers and allowed guesses |

Files:

* `data/en/classic_2022_v1/answers_5.txt` — possible answers.
* `data/en/classic_2022_v1/guesses_5.txt` — all words accepted as guesses.
* `data/en/classic_2022_v1/manifest.yaml` — provenance, counts, SHA-256 hashes.
* `data/en/classic_2022_v1/nyt_extra_answers_5.txt` — 60 official answers (no. 1700 to 2014, to 24 December 2026) that are missing from `answers_5.txt`. Only the assistant uses them as extra candidates; games, solvers, models and results use the 2,315-word list. Source: the answer history on xfire.com, read once and not cross-checked; earlier answers were not checked.

### Sources

The lists are downloaded from two widely mirrored transcriptions:

* answers: <https://gist.githubusercontent.com/cfreshman/a03ef2cba789d8cf00c08f767e0fad7b/raw/wordle-answers-alphabetical.txt>
* allowed guesses excluding answers: <https://gist.githubusercontent.com/cfreshman/cdcdf777450c5b5301e439061d29694c/raw/wordle-allowed-guesses.txt>

The guess list is the union of the answer list and the allowed-guess list. This
ordering and composition reproduce the historical 2,315 / 12,972 configuration
that is commonly used for comparisons with published Wordle analyses.

### Licensing status

The upstream mirrors do not declare an explicit license for the word lists.
They are included for non-commercial research and educational use. The
project's MIT license applies to source code only and does **not** cover these
dictionaries. Licensing and redistribution must be re-reviewed before a public
data release. Do not assume that a public repository implies redistribution
rights.

### Reproduction

```bash
python scripts/prepare_classic_en.py --force
```

The script re-downloads the sources, validates counts and word shape, writes
deterministic files, and regenerates SHA-256 hashes in `manifest.yaml`. Config
loading verifies the hashes, so silent data edits are rejected.

### Adding a dictionary version

Create a new versioned directory instead of editing an existing one. Add a
manifest entry per supported word length, update the game config, and document:

* language and tokenizer policy;
* source, author, URL, and retrieval date;
* license, attribution, and redistribution terms;
* inclusion criteria and filters;
* counts per length;
* normalized file hash;
* spelling-variant policy (for example Russian ё/е).

## English multi-length research dictionaries

| Property | Value |
| :--- | :--- |
| Dataset ID | `multi_length_en` |
| Version | `multi_length_2026_v1` |
| Language | English (`en`) |
| Word lengths | 4, 6, 7 |
| Answers | 500 (L=4), 700 (L=6), 700 (L=7) |
| Guesses | 7,190 (L=4), 29,884 (L=6), 41,999 (L=7) |
| Answer source | `FrequencyWords` `en_50k` (MIT) |
| Guess source | `dwyl/english-words` `words_alpha.txt` (Unlicense) |
| Normalization | Unicode NFC, strip, lowercase |
| Word validation | `^[a-z]{N}$`, duplicates removed |

Answers are the most frequent words of each length in `FrequencyWords`; guesses
are the union of those answers with every same-length word from
`dwyl/english-words`. Length 7 is deliberately held out from multi-length
training in stage 5 and serves as the zero-shot/few-shot target in stage 6.
The full provenance, retrieval date, per-length counts and SHA-256 hashes are in
`data/en/multi_length_v1/manifest.yaml`.

Files per length `N`:

* `data/en/multi_length_v1/answers_N.txt` — possible answers.
* `data/en/multi_length_v1/guesses_N.txt` — all words accepted as guesses.
* `data/en/multi_length_v1/manifest.yaml` — provenance and hashes.

### Reproduction

```bash
python scripts/prepare_multi_length_en.py
```

### Licensing status

`FrequencyWords` is distributed under the MIT license and
`dwyl/english-words` is released under the Unlicense. The original license
terms and attribution are retained in the manifest. The project's MIT license
covers source code only; the word lists keep their upstream terms.

## Russian five-letter research dictionary

| Property | Value |
| :--- | :--- |
| Dataset ID | `ru_5` |
| Version | `ru_5_2026_v1` |
| Language | Russian (`ru`) |
| Word length | 5 |
| Answer dictionary | 500 words |
| Guess dictionary | 25,647 words |
| Answer source | `FrequencyWords` `ru_50k` (MIT) |
| Guess source | `danakt/russian-words` `russian.txt` (MIT, windows-1251) |
| Normalization | Unicode NFC, strip, lowercase, **ё → е** |
| Word validation | `^[а-я]{5}$` after normalization; duplicates removed |
| Alphabet | 32 letters, excludes `ё` |
| Spelling policy | Variant B (`ё → е`) |

Answers are the 500 most frequent five-letter words in `FrequencyWords` that
also occur in the full Russian word list. Guesses are every five-letter word in
`danakt/russian-words`. The answer dictionary is a subset of the guess
dictionary; config loading verifies hashes, counts and this inclusion.

The frequency source contains names, inflected forms and colloquial/profane
words. The answer list is therefore **not** a hand-curated game answer list like
the classic English 2,315-word list; it is a reproducible frequency-based
research list. This is documented rather than hidden, and the UI must not
present it as an official Wordle dictionary.

Files:

* `data/ru/ru_5_v1/answers_5.txt` — possible answers.
* `data/ru/ru_5_v1/guesses_5.txt` — all words accepted as guesses.
* `data/ru/ru_5_v1/manifest.yaml` — provenance, counts, SHA-256 hashes,
  source hashes, encoding and spelling policy.

### Reproduction

```bash
python scripts/prepare_russian.py
```

### Licensing status

`FrequencyWords` and `danakt/russian-words` are both distributed under the MIT
license. The original license terms and attribution are retained in the
manifest. The project's MIT license covers source code only; the word lists
keep their upstream terms.

### ё/е policy

Version `ru_5_2026_v1` uses variant B: `ё` is normalized to `е`. The conversion
is applied identically to the answer dictionary, guess dictionary, user input,
pattern matrix and training data through `configs/languages/ru.yaml`. The game
alphabet therefore excludes `ё`; the language config declares the variant
mapping so the policy is enforced by the shared normalization pipeline rather
than by ad-hoc string replacement in game code.
