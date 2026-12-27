# 0092. Labels, certificates, posters, worksheets and barcodes: shared print code, and three new fonts

Status: Accepted
Date: 2026-12-24

## Context

The owner approved five tools as one pull request on 2026-12-24: Barcode Generator, Address Label Maker, Bulk Certificate Maker, Poster Printer and Handwriting Worksheet Maker. All five print. pdf-lib (ADR 0057), fontkit and the Noto fonts (ADR 0087, ADR 0090) already do most of the work, but:

- Drawing text in a PDF, and reading a CSV file, lived inside the folders of Excel to PDF Converter and Compare Two Excel Files. A tool folder may not import from another one, and copies drift apart (ADR 0090).
- fontkit was allowed in Word to PDF Converter and Excel to PDF Converter only.
- A handwriting worksheet needs letters shaped the way they are taught, which Noto Sans is not, and a certificate wants a flowing hand for the name.
- A label printed 2 mm off is a wasted sheet, so a layout must come from a published source, not from memory.

## Decision

1. **Shared, pure modules in the SDK**, moved from the tool that had them, whose tests pass unchanged, or new here:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `csv` | Reads delimited text and finds its encoding and delimiter | Compare Two Excel Files, and `list-file` |
   | `lists` | Pasted lists, headings, and `{Column}` names in a text | Barcode Generator, Address Label Maker, Bulk Certificate Maker |
   | `list-file` | A list out of an Excel or CSV file, for a worker | The same three |
   | `label-sheets` | Where each label lies on a sheet | Barcode Generator, Address Label Maker |
   | `glyph-outlines` | The letters of a font as outlines | Barcode Generator, Handwriting Worksheet Maker |
   | `pdf-marks` | Pages as lists of marks, text cut by font and wrapped | Excel to PDF Converter and the new tools |
   | `print-worker` | Loads and embeds fonts, draws marks into a PDF or a preview | The workers of the same tools |

   `print-worker` is only for a tool's `worker.ts`: pdf-lib and fontkit are handed to it, and it imports only their types. The preview of a page and the PDF are drawn from the same marks. The forms for a list and for a label sheet are `ListInput` and `LabelSheetFields` in the design system.
2. **fontkit in four more tools**: Barcode Generator, Address Label Maker, Bulk Certificate Maker and Handwriting Worksheet Maker, under the same rules as before: `@pdf-lib/fontkit` 1.1.1 with `regenerator-runtime` 0.14.1 imported first, only from `worker.ts`, and fonts padded by `alignGlyphs` and embedded as subsets.
3. **Three new font packages, all OFL-1.1**, served unmodified like the Noto fonts and loaded only when a visitor asks for them:

   | File | Size (gzip) | For | SHA-256 |
   | --- | --- | --- | --- |
   | `@expo-google-fonts/andika` 0.4.1, `Andika_400Regular.ttf` | 647 KB (326 KB) | Print letters for learning to write | `0d9b1673be9264d5605b65c05aeef25b69934dbcf7f60141e5d67a35f10a9f5a` |
   | `@expo-google-fonts/playwrite-in` 0.4.1, `PlaywriteIN_100Thin.ttf` | 234 KB (105 KB) | Joined letters as taught in India | `557eb6778ac90ec3c8d8aaaeb954a7e7d30d10b1961e37a945629d0598e8c9a8` |
   | `@expo-google-fonts/great-vibes` 0.4.1, `GreatVibes_400Regular.ttf` | 445 KB (211 KB) | Names on certificates | `8671b4332bff26a2ca32c7388a2929320e0ade036e460bd76cd1a22abbd4d5b4` |

   `NotoSansDevanagari_100Thin.ttf` (217 KB, 86 KB gzip, `dfdb92989fe1a4ad9ea05ef0f5ed93ca13db216e64bc623b0ef791c25bdeb72c`) comes from the package already installed.
4. **No barcode library.** Barcode Generator holds its own encoders for EAN-13, EAN-8, UPC-A, UPC-E, Code 128, GS1-128, Code 39 and ITF-14, written from the published tables. Before the pull request, finished PNG files and PDF pages of every type were read back with ZXing outside the repository; ZXing is not a dependency.
5. **Label sheets are offered only with a published layout.** US Letter sheets follow Microsoft's table of Avery sizes (KB 146892) and the gLabels templates (`avery-us-templates.xml`). A4 sheets follow the gLabels templates (`avery-iso-templates.xml`, `zweckform-iso-templates.xml`) and, where those differ by up to a millimetre, the printer templates of the University of Bristol's print services, measured from their PDFs. A visitor can type any other layout, and print a test page first.
6. **Barcode sizes** offered first are GS1's: 0.33 mm bars, 22.85 mm high for EAN and UPC, 0.495 mm and 31.75 mm for ITF-14 and GS1-128 (GS1 General Specifications). Which GS1-128 fields have a fixed length comes from GS1's Barcode Syntax Dictionary. The page says that making the picture does not register a number: GS1 does.
7. **Limits:** 2,000 barcodes, 5,000 addresses, 500 certificates, 100 poster sheets and 20 worksheet pages at a time.
8. **The lines to trace on a worksheet** are worked out from the outlines of the fonts by the tool's own code (`strokes.ts`), with no library. A test checks that no part of any English or Hindi letter is lost; a letter whose lines cannot all be found is shown whole in pale grey instead.
9. **Previews are never cancelled.** A preview that a worker makes while the visitor types uses `usePreview` from `@ui`: one job at a time, and of those asked for meanwhile only the newest. Cancelling each one for the next terminated workers that were still loading their fonts, and the new preview stopped with them.

## Consequences

- A fix to one of these modules reaches every tool that uses it, and runs the full test suite (ADR 0054).
- Upgrading fontkit, pdf-lib or a font now means running the specs of six tools.
- The E2E specs open the finished PDFs and measure where marks lie in millimetres, against the layouts above.
- Nothing here can prove that a printer feeds paper straight. The test page and the nudge in millimetres are for that.

## Revisit when

- A label sheet people ask for has a published layout that is not listed.
- A script outside Latin, Greek, Cyrillic and Devanagari is asked for often: it needs its own Noto package and a new ADR.
