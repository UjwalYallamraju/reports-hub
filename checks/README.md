# Site checks

Automatic checks for the five tools and the landing pages. They run on GitHub after every push
(see the Actions tab); a red cross next to a commit means something broke.

## What they check

| File | What it protects |
|---|---|
| `test_pages.py` | Every page opens without script errors, light and dark; no code is loaded from other sites; a clear notice appears if a library fails to load. |
| `test_reports.py` | Each tool's sample file gives the same headline numbers as before; PDF downloads have a cover page and readable text; Excel downloads open; "Copy summary" copies a short plain summary. |
| `test_cards.py` | Group-wise student report cards: one page each, no cover page, numbers matching an independent count; a section ZIP has every student plus one PDF for printing. |
| `test_courses.py` | Group-wise with a course progress file: matching, course-to-test links, averages by course completion (checked independently), Excel and PDF, refusing a test file. |
| `test_data.py` | Names containing HTML are shown as text, never run; Member Ids keep leading zeros; a 5,000-student class loads and its Excel file has every student. |
| `test_profile.py` | The college profile: old per-tool settings carried over, one tool fills the others (also live in another tab), the cover page uses it, the cut-off company name stays separate. |
| `test_memory.py` | Settings chosen for a test come back when the same file is opened again, with a note; "Use the defaults" really goes back to the defaults. |
| `test_security.py` | Every tool reads spreadsheets with SheetJS 0.20.2 or newer (older versions have known flaws with crafted files). |
| `test_history.py` | Semester history: saving, the trend and its change sentence, one student across saved reports, the backup file and clearing. |
| `test_design.py` | On the rendered pages: no em dashes or emoji, no purple, no pill-shaped buttons. |

The expected numbers in `test_reports.py` come from the files in `shared/samples/`. If you change how a
tool calculates something on purpose, update them in the same commit and say why.

## Running them on your computer

```
pip install -r checks/requirements.txt
python -m playwright install chromium
python -m pytest checks -q
```

About two minutes. To run one file or one tool: `python -m pytest checks/test_reports.py -k cutoff`.
