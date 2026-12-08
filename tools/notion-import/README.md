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

3. (Optional) Fill blanks with `enrich.mjs`. It writes to a **new** folder; the converted JSON is left as is:

    ```powershell
    node tools/notion-import/enrich.mjs --model <gemini-model> --in tools/notion-import/data/json --out tools/notion-import/data/json-filled
    ```

    - **応募日 (code, no Gemini):** per student × company, the earliest record date becomes the application date of every round whose date is empty. If an entry already states an application date, the earliest stated one is used instead.
    - **Company info (Gemini + Google Search):** for each distinct company with blanks, fills only empty fields: formal name (`Google` → `Google LLC`), official website URL, katakana name, head-office prefecture. Nothing is filled when the company can't be identified uniquely. A new official name must contain the original name; the original is kept as `company.aliases` so the importer still matches an existing company imported under the short name. URLs are checked with a real request and job sites/SNS are rejected.
    - `--no-company` fills dates only (no API key). `--fields name,url,kana,prefectures` limits which company fields are filled. `--no-search`, `--no-verify`, `--refresh` as needed.
    - Review `data/enrich-report.md` (what was filled, sources, what needs a human). Results are cached in `data/company-cache.json`.
    - Katakana names are written without the legal form (e.g. `グーグル`).

    No API? `node tools/notion-import/list-companies.mjs` writes `data/company-list.txt`: the rules plus a de-duplicated company list, ready to paste into the Gemini web UI (no student names or interview content in it).

    Pasted the result of `company-list.txt` into the Gemini web UI? Save its JSON (`{"companies":[...]}`) as `data/company-results.json` and run (no API key, no `--model`):

    ```powershell
    node tools/notion-import/enrich.mjs --companies tools/notion-import/data/company-results.json --in tools/notion-import/data/json --out tools/notion-import/data/json-filled
    ```

    Results are matched by `input` (normalized name) and cached in `data/company-cache.json`. Because the list was reviewed by a human, a new official name is accepted even if it doesn't contain the original (e.g. `(株)ユニシス` → `株式会社ユニシス`); the original is kept as an alias. Entries with `confident: false` and companies missing from the list are left unchanged and listed under 要確認 in `data/enrich-report.md`. Add `--no-verify` to skip the website reachability check.

    Then use `data/json-filled` in the next steps instead of `data/json`.

4. Look at a few JSON files by hand, then dry run (everything is rolled back):

    ```powershell
    cd backend
    node --env-file-if-exists=.env scripts/import-json.js ../tools/notion-import/data/json-filled --dry-run
    ```

5. Import for real (drop `--dry-run`). Take a VMware snapshot first. If you already imported the same files without enrich, restore the snapshot first: rounds are matched by application date, so an added date creates a second round and duplicates the records.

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

The markdown contains student names and interview content. The Gemini API sends it to Google, so check the plan's data-use terms (free tiers may use inputs for training) before sending real data. `enrich.mjs` sends only company names plus company-level notes (`unmapped`, location, website), never student names or interview content.
