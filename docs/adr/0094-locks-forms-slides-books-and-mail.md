# 0094. Locking PDFs, making forms, slides, books and mail: one document engine and hostile HTML

Status: Accepted
Date: 2026-12-25
Amends: [ADR 0087](0087-word-and-pdf-converters.md) and [ADR 0092](0092-printing-on-sheets-fonts-and-barcodes.md) (fontkit in three more tools), [ADR 0090](0090-comparing-pdfs-and-spreadsheets.md) (PDFium in one more tool, more shared modules)

## Context

The owner approved five tools as one pull request on 2026-12-24, with three choices made in the approval: Protect PDF with Password, Fillable PDF Form Creator, PDF to PowerPoint, EPUB to PDF, and Outlook MSG and EML Viewer.

- An e-book and an email are both HTML, written by someone else. Neither may run anything or call out, and both have to become pages of a PDF.
- Word to PDF Converter had a good engine for laying out paragraphs, lists and tables, inside its own folder.
- Fourteen older PDF tools each carry their own copy of the same few lines that let PDF.js draw in a worker.
- Libraries exist for `.msg` and `.eml` files, for HTML and for PowerPoint. Each would add a package to audit, and none is needed.

## Decision

1. **No new package and no new licence.** pdf-lib, PDF.js, PDFium, fontkit and fflate are installed already.
2. **Shared modules in the SDK:**

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `html`, `css` | Our own forgiving readers of HTML and style sheets, with limits on depth and size | EPUB to PDF, Outlook MSG and EML Viewer |
   | `html-doc` | HTML as the blocks of a document | the same two |
   | `doc-layout` | Blocks as pages: Word to PDF's engine, moved with its tests unchanged, plus links, places to jump to, and rows that go on over a page | Word to PDF Converter and the same two |
   | `doc-worker` | Those pages as a PDF with bookmarks and links | the same two |
   | `pdfjs-worker` | How a worker opens a PDF with PDF.js, draws a page and reads a copy again | Unlock PDF, Protect PDF with Password, Fillable PDF Form Creator, PDF to PowerPoint |
   | `pdfium-worker` | Opening and saving with PDFium | Unlock PDF, Protect PDF with Password |
   | `pdf-page` | Places on a page as seen, in the PDF's own points | Edit PDF, Fillable PDF Form Creator |
   | `page-list`, `picture-facts` | "1, 3-4"; the size of a picture | PDF to Word and PDF to PowerPoint; EPUB and mail |

   The older tools keep their copies until they are changed for another reason. A new tool never adds one.
3. **Protect PDF with Password uses AES-256 (revision 6) and nothing weaker.** The password to open and the one that lifts the limits must differ, or everyone who can open the file could lift them. Characters that programs read in different ways (SASLprep) are refused, so a password that is accepted opens everywhere. The copy is given back only after PDFium finds the encryption and the limits asked for, PDF.js is refused without the password, and every page reads the same as before. The page says that limits are only a request, and that nobody can recover a lost password.
4. **Fillable PDF Form Creator** writes fields with pdf-lib; a signature field is an unsigned `/Sig` field, which pdf-lib does not make itself. Answers in a dropdown are limited to Windows-1252, because readers draw them with a font of their own. XFA forms are refused. The finished form is read again and must hold every field.
5. **PageCanvas can resize.** A tool that gives `onResize` gets a corner handle, and Alt with an arrow key does the same from the keyboard.
6. **PDF to PowerPoint makes two layers**: text boxes over a picture of the rest. The page is drawn twice, with its text and without, and the difference gives each text its colour and shows which text is invisible. Rebuilding charts and shapes was rejected: a PDF does not say what they are. The operations left out are numbered in the list of the drawing itself (`_internalRenderTask` of PDF.js), because PDF.js joins some operations before it draws. That is not a public part of PDF.js, so a test must see it work after each upgrade. A line in a box never wraps, because a program without the PDF's font uses a wider one. When a PDF holds Hindi or a similar script in the order it is drawn, or leaves letters unnamed, those words stay in the picture and the page says so.
7. **EPUB to PDF refuses copy-protected books** and never tries to open one. Books with a script outside Latin, Greek, Cyrillic and Devanagari are opened, and the script is named before the PDF is made.
8. **Outlook MSG and EML Viewer draws a message from a list** of allowed elements and styles, as React elements. No address in a message is ever fetched: pictures on the internet are counted and left out. Each link shows where it leads, and one whose words name another site gets a warning. An Exchange address is not shown as an email address. Encrypted messages are named as such.
9. **An email can be saved as a PDF**, through the same engine as a book.
10. **Limits:** 100 MB to lock; 50 MB, 100 pages and 1,000 fields for a form; 100 MB and 200 pages for slides; 100 MB and 2,000 pages for a book; 20 emails and 100 MB, and 500 pages for a saved email.

## Sources

The file formats, from their owners' own documents: ISO 32000-2 (encryption, forms), ECMA-376 (PresentationML), W3C EPUB 3, Microsoft [MS-CFB], [MS-OXMSG], [MS-OXPROPS], [MS-OXRTFCP] and [MS-OXRTFEX], and RFC 2045 to 2049, 2231 and 5322. The `.msg` reader was tried on the sample files of Apache POI (Apache-2.0); none of them is kept in this repository. The slides were opened in LibreOffice, with a deck printed by Chrome and a public LaTeX deck, and compared with their PDFs by eye.

## Consequences

- A fix to the layout engine reaches Word documents, books and mail at once, and runs the full test suite (ADR 0054).
- A book looks like a book of ours: fixed layouts, columns and floating pictures are not kept.
- A slide's charts cannot be edited, and the page says so.
- The email reader is ours to keep: an odd message is fixed in our code.

## Revisit when

- PDF.js is upgraded: check decision 6 first.
- Another script is asked for often: it needs its own Noto package.
- Visitors ask for Outlook's mailbox files (`.pst`), which are a different format.
