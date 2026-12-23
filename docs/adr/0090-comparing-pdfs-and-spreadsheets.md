# 0090. Bank statements, Excel to PDF and comparing files: shared Office, table and font code in the SDK

Status: Accepted
Date: 2026-12-24

## Context

The owner approved five document tools as one pull request on 2026-12-24: Bank Statement PDF to Excel, Compare Two Excel Files, Excel to PDF Converter, Compare Two PDFs and Extract Images from PDF. All five can be built with libraries the site already ships, but several rules tie a library to one tool:

- `@pdf-lib/fontkit`, `regenerator-runtime` and the Noto fonts were for Word to PDF Converter only (ADR 0087). Excel to PDF needs them for the same reason: pdf-lib's own fonts have no ₹ sign and no Hindi.
- PDFium was described for Compress PDF only (ADR 0062), although Unlock PDF uses it as well. Extract Images needs it, because PDF.js hands out decoded pixels and never the JPEG as it is stored.

Three of the tools also need code that already existed inside another tool's folder: finding a table in a PDF (PDF Table to Excel), writing an .xlsx file (the same tool), opening an Office package safely and embedding fonts (Word to PDF Converter), and comparing two lists (Text Diff Checker). A tool folder may not import from another one, and copies drift apart.

## Decision

1. **No new library.** The five tools use pdf-lib, PDF.js, fflate, fontkit, regenerator-runtime and PDFium at the versions already pinned.
2. **Shared, pure modules in the SDK**, each moved from the tool that had it, whose tests pass unchanged, or new here:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `pdf-table` | Rows and columns from placed text | PDF Table to Excel, Bank Statement PDF to Excel |
   | `xlsx-write` | An .xlsx file from values and a few cell tones | both of the above, Compare Two Excel Files |
   | `office` | Opens a .docx or .xlsx after index checks, one part at a time | Word to PDF Converter, Compare Two Excel Files, Excel to PDF Converter |
   | `xlsx` | Reads a workbook: values, styles, merged cells, print settings | Compare Two Excel Files, Excel to PDF Converter |
   | `number-format` | Shows a value as its Excel number format says, lakh grouping included | the same two |
   | `pdf-fonts` | Picks, pads and slants the Noto fonts | Word to PDF Converter, Excel to PDF Converter |
   | `diff` | Matches two lists in order | Text Diff Checker, Compare Two Excel Files, Compare Two PDFs |

   Libraries are still loaded only by a tool's `worker.ts` and handed to these modules as parameters.
3. **fontkit, regenerator-runtime and the Noto fonts** may be loaded by Word to PDF Converter and Excel to PDF Converter, in both only from `worker.ts`. The files, versions and folders are those of ADR 0087.
4. **PDFium** may be loaded by Compress PDF, Unlock PDF and Extract Images from PDF, in all three only from `worker.ts`, all with the same wasm file. Extract Images only reads: a JPEG in grey or RGB with no mask is copied out byte for byte; every other picture is drawn alone, upright, at its own size and with its mask, and written by the tool's own PNG encoder, because a canvas rounds the colours of see-through pixels.
5. **Files that carry someone else's restrictions are not opened around them.** Extract Images refuses a PDF with an owner password and points to Unlock PDF. Bank Statement opens a locked statement only with the password the visitor types; it stays in the tab.
6. **Limits:** Bank Statement 24 PDFs of 50 MB; Compare Two Excel Files 2 files; Excel to PDF one workbook of 25 MB and 1,000 pages; Compare Two PDFs 2 files of 50 MB and 1,000 pages, at most 100 of them compared by their looks; Extract Images one PDF of 100 MB, 1,000 pages, 1,000 pictures and 400 MB of output.
7. **`MarkedPage`** joins the design system: a page picture with highlighted places that are drawn and never focused. PageCanvas is for items a visitor moves; hundreds of changed words as buttons would be unusable with a keyboard.
8. **What the tools say they cannot do** stands on their pages: no bank is named as supported, scans have no table to read, charts and shapes of a workbook are left out and counted, formulas show their last saved value, and a comparison by words does not see pictures or formatting.

## Consequences

- A fix to the reader of .xlsx files, to the table finder or to the fonts reaches every tool that uses it, and a change to one of these modules runs the full test suite (ADR 0054).
- Upgrading fontkit, a Noto package or PDFium now means running the specs of every tool named above.
- `.xls`, `.xlsb` and spreadsheets with a password stay unsupported. Reading them would need a new library and its own ADR.
