# 0093. Citations, readability, resumes, Kruti Dev and WhatsApp chats: two look-up services, shared readers, and tables of our own

Status: Accepted
Date: 2026-12-24
Amends: [ADR 0082](0082-dns-over-https-to-named-services.md) (two more listed services), [ADR 0092](0092-printing-on-sheets-fonts-and-barcodes.md) (fontkit in one more tool)

## Context

The owner approved five tools as one pull request on 2026-12-24, with three choices made in the approval: Citation Generator, Readability Checker, ATS Resume Checker, Kruti Dev to Unicode Converter and WhatsApp Chat to PDF.

- Typing a reference by hand is slow and full of mistakes. A DOI or an ISBN names a public record that holds most of it, but that record is on someone else's server.
- Reading a Word file, and putting the text of a PDF page in order, lived inside the folders of Word to PDF Converter and PDF to Word. A tool folder may not import from another one (ADR 0090).
- The obvious libraries have licences this project does not allow: `citeproc` is CPAL or AGPL, the CSL styles are CC BY-SA 3.0, and the best known Kruti Dev converter (`ltrc/kru2uni`) is GPL-3.0.
- The PDF fonts have no emoji, and a chat is full of them.

## Decision

1. **Two more listed services.** Citation Generator may ask `https://api.crossref.org` ("Crossref") for a DOI and `https://openlibrary.org` ("Open Library") for an ISBN, only when the visitor presses Look up, and only on its own page. The address holds the number and nothing else: no email, no cookie, no referrer. An ISBN with a wrong check digit is never sent. `lookUp` from `@ui` is the one fetch; it refuses an origin that is not in `CONNECT_SERVICES`. The privacy line and the Quick facts are derived, as in ADR 0082.
2. **No new package.** Every tool uses what is installed.
3. **Two more shared, pure modules in the SDK**, moved from the tools that had them:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `docx` | Reads a Word document, and the font behind each run | Word to PDF Converter, ATS Resume Checker, Kruti Dev to Unicode Converter |
   | `pdf-lines` | Lines of a PDF page in reading order, columns included | PDF to Word, ATS Resume Checker |

   A picture mark of `pdf-marks` may carry the text it stands for (`actualText`), so a copied emoji is still an emoji.
4. **Citation styles are our own code**, written from university guides and the MLA's own pages, listed below. No CSL file was copied. Harvard follows Cite Them Right, 13th edition; a tick box adds the place of publication of the 12th, which some universities still use. Chicago is offered in both of its systems.
5. **Readability counts syllables by rules**, with a short list of exceptions. They were tuned against the CMU Pronouncing Dictionary, which is not shipped: 98.65% of the words of running text get the same count.
6. **The Kruti Dev table is our own**, one entry for each key of the font. MIT-licensed converters (`legacy-fonts-to-unicode`, `KovaPDF/krutidev-unicode`, `textease-tools/krutidev-to-unicode`) served to check facts about the font. No GPL code was used.
7. **ATS Resume Checker gives no score.** Hiring systems differ and do not publish how they rank people, so a number would be invented. It shows the text a program can read, plain findings, and which words of an advert are missing. The words are picked by counting, and the visitor can change them.
8. **fontkit in WhatsApp Chat to PDF**, under the rules of ADR 0092. The chat is laid out with Noto Sans and Noto Sans Devanagari, so it covers English and other European languages, Hindi, Marathi and Nepali. Any other script is named before the PDF is made.
9. **Emoji are pictures from the device's own emoji font**, each drawn once in the worker. No emoji font is shipped. Chrome on Windows has no coloured flags, and the page says so.
10. **Limits:** 300 sources in a list; 20 MB and 30 pages for a resume; 200,000 characters or a 50 MB Word file for Kruti Dev; a 500 MB ZIP, 30 MB of text, 500 photos and 2,000 pages for a chat. Of a chat's ZIP only the text and the photos shown are unpacked, each read by its own slice of the file.

## Sources of the citation styles

Read on 2026-12-24:

- APA 7: Victoria University, <https://libraryguides.vu.edu.au/apa-referencing/7JournalArticles> and its pages for books, reports, theses, web pages, newspapers, video and in-text citations.
- MLA 9: the MLA Style Center, <https://style.mla.org/works-cited/works-cited-a-quick-guide/> and <https://style.mla.org/works-cited/citations-by-format/>; Monmouth University, <https://monmouth.edu/resources-for-writers/mla-9-works-cited>; Portland Community College, <https://www.pcc.edu/library/html_handouts/mla-9-citation-samples/>.
- Harvard: Queen Margaret University, <https://libguides.qmu.ac.uk/referencing/qmu>; Robert Gordon University, <https://library.rgu.ac.uk/referencing-updates-staff/harvard-changes>; the University of Dundee, <https://libguides.dundee.ac.uk/referencing/harvard>; UHI, <https://libguides.uhi.ac.uk/blog/referencing-update-cite-them-right-13th-edition>; UWE Bristol, <https://www.uwe.ac.uk/study/study-support/study-skills/referencing/cite-them-right-harvard>; the University of Wolverhampton, <https://www.wlv.ac.uk/lib/info/news/2025/cite-them-right-harvard-update.php>.
- Chicago 18: Trinity University, <https://lib.trinity.edu/wp-content/uploads/2025/04/18th-Edition_Chicago_Author_Date-Style.pdf> and <https://lib.trinity.edu/wp-content/uploads/2025/04/18th-Edition_Chicago-Notes-Bibliography-Style.pdf>; Douglas College, <https://guides.douglascollege.ca/Chicago18/Author-Date>; Monash University, <https://guides.lib.monash.edu/chicago-18-a-notes/books-and-chapters>; California State University Channel Islands, <https://www.csuci.edu/wmc/pdf/citations/wmc-chicago-authdate-18threv2026.pdf>.

The style manuals themselves are sold, and were not read. The tests quote examples from these guides.

## Consequences

- Citation Generator depends on two services being up. When one fails, the page says so and every field can still be typed.
- A record can be wrong or thin. The page asks the visitor to compare it with the source.
- A fix to `docx` or `pdf-lines` reaches every tool in the table, and runs the full test suite (ADR 0054).
- The same chat can look a little different on two devices, because the emoji are the device's own.

## Revisit when

- Crossref or Open Library stops sending `Access-Control-Allow-Origin: *` or changes its answers.
- A new edition of a style appears.
- A script outside Latin, Greek, Cyrillic and Devanagari is asked for often: it needs its own Noto package and a new ADR.
