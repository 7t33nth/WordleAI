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
