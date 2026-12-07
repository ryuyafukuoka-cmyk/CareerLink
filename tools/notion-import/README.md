# Notion → CareerLink import (dev VM only)

Notion markdown → (Gemini) → JSON → (importer) → local MariaDB VM. Never point this at RDS.

## Flow

1. Unzip the Notion export (Markdown & CSV) to a short path, e.g. `C:\notion`. Then tidy it into `tools/notion-import/data/md/` (git-ignored, real student data):

    ```powershell
    node tools/notion-import/prepare.mjs --in C:\notion --out tools/notion-import/data/md
    ```

    This drops 予定 rows and non-activity pages, names files `YYYY-MM-DD_LASTNAME.md` (e.g. `2026-10-01_GONZAGA.md`) (`_2`, `_3` if the same person has several on one day), and writes `data/student-names.json` (surname → `name` + `romaji`). Open that file, fix names and fill in empty `romaji` (family name only, e.g. `Fukuoka`) (warnings list what's missing), then re-run. Delete old files in `data/md` and `data/json` first if you ran an earlier version.

2. Convert with Gemini (Windows PowerShell, repo root):

    ```powershell
    $env:GEMINI_API_KEY = "<key>"
    node tools/notion-import/convert.mjs --model <gemini-model> --in tools/notion-import/data/md --out tools/notion-import/data/json
    ```

    Converted files are skipped on re-run (`--force` to redo). Files that produce no entries get no JSON (so they are sent again on re-run). Failures are listed at the end.

3. Look at a few JSON files by hand, then dry run (everything is rolled back):

    ```powershell
    cd backend
    node --env-file-if-exists=.env scripts/import-json.js ../tools/notion-import/data/json --dry-run
    ```

4. Import for real (drop `--dry-run`). Take a VMware snapshot first.

Optional: `--default-student "名前"` and `--default-year 2027` for pages that don't name the student.

## Rules

- Only fields with data are filled. Unknown fields stay NULL; no new sections or columns.
- Data with no field goes into existing free text as `【備考】…`: record-level `remarks` → interview/exam `cautions`, briefing/other `key_points`; page-level `unmapped` (and unknown regions) → `applications.selection_notes`.
- A record that misses the app's required fields is saved as a **draft** (only owner/admin see drafts, so they won't show in search). Check the importer's `recordsDraft` count.
- Unknown interview question category → `その他`, except in a `considering` round (NULL allowed).
- Unknown katakana name → official name as a placeholder (warned; fix in the UI).
- Region names are matched against the `prefectures` table; unmatched names go to the note.
- Imported students use auth issuer `notion-import` (no AD login). Re-runs are idempotent: students by name+year, companies by normalized name, rounds by student+company+application date, records by round+date+type set (two same-day same-type records in one round collapse into one).

## Privacy

The markdown contains student names and interview content. The Gemini API sends it to Google, so check the plan's data-use terms (free tiers may use inputs for training) before sending real data.
