# 0087. PDF to Word and Word to PDF Converter: fontkit, the Noto fonts and the SDK's ZIP and XML readers

Status: Accepted
Date: 2026-12-22

## Context

The owner approved PDF to Word and Word to PDF from the researched tool list for this period. Both are worker tools that read or write Office Open XML packages, which are ZIP files of XML parts.

- **PDF to Word** reads a PDF with PDF.js (ADR 0057) and writes a .docx. It needs no new library: fflate (ADR 0064) zips the parts, as PDF Table to Excel does for .xlsx.
- **Word to PDF** reads a .docx and draws it with pdf-lib (ADR 0057). pdf-lib's standard fonts hold only Latin-1, so it cannot draw Hindi, the ₹ sign or most text people write in India. pdf-lib embeds other fonts only through fontkit, and Hindi needs fontkit's shaper to join letters into conjuncts and to move vowel signs.
- A .docx is a ZIP, so AGENTS.md requires reading its central directory and refusing encrypted, ZIP64 and oversized packages before unpacking. That code lived inside ZIP Create & Extract, and its XML must be read without the entity tricks ("billion laughs", external entities) that a crafted file can carry.

## Decision

1. **Shared ZIP checks.** `@networksinsights/tool-sdk/zip` holds what ZIP Create & Extract did privately: finding the end record (`locateDirectory`), reading the central directory (`readDirectory`), names (`decodeName`), `dataOffset`, `crc32`, and a new `checkArchive(records, limits)` that refuses too many entries, any encrypted entry and more declared bytes than the limit. It returns problem codes; each tool words its own messages. ZIP Create & Extract now uses it, with its tests unchanged. Word to PDF Converter allows 10,000 parts and 300 MB unpacked, inflates only the XML parts and the pictures the document shows, and stops each one the moment it passes its declared size, then checks its CRC.
2. **A safe XML reader.** `@networksinsights/tool-sdk/xml` (`parseXml`) is a small namespace-aware reader written for this. It refuses any DOCTYPE outright, so no entity is ever defined or expanded and nothing is fetched; it knows only the five predefined entities and character references, and stops past 256 levels or 2,000,000 nodes. `escapeXml` drops the characters XML 1.0 cannot hold. Both tools use it: Word to PDF Converter to read every part, PDF to Word's tests to read back what it writes.
3. **`@pdf-lib/fontkit` 1.1.1** (MIT; it bundles the Brotli decoder, Apache-2.0, credited together) is the only font engine, loaded only from Word to PDF Converter's `worker.ts`. pdf-lib 1.17.1 depends on this fork, not on upstream fontkit.
4. **`regenerator-runtime` 0.14.1** (MIT) is imported first in that worker. fontkit's Indic shaper is compiled to generator code that expects a global `regeneratorRuntime`; without it, shaping Hindi throws "regeneratorRuntime is not defined". Version 0.14 sets it through `globalThis`, never through `Function`, so the CSP needs no `'unsafe-eval'`.
5. **Four Noto font packages, served unmodified.** `@expo-google-fonts/noto-sans`, `noto-serif`, `noto-sans-mono` and `noto-sans-devanagari`, all 0.4.2 (package licence "MIT AND OFL-1.1"; the fonts are OFL-1.1, "Copyright 2022 The Noto Project Authors"). They are Google Fonts' builds as plain TTF files. `apps/web/src/config/fonts.ts` lists the files; the build copies them to `/vendor/expo-google-fonts-<family>/0.4.2/`, with each package's `LICENSE_FONT` as `OFL.txt`, and `versionedVendorPaths` caches them for a year. The worker fetches only the fonts a document's text needs:

   | File | Bytes | SHA-256 |
   | --- | ---: | --- |
   | NotoSans_400Regular.ttf | 629,024 | fe8c022f48d8dd29f17b744d16f9346f4357e16f7d4f7be58b000ae7c291b614 |
   | NotoSans_400Regular_Italic.ttf | 642,344 | feb3e57888ce3acb604f270c278cfb304c674306518771619ddbdefca42a066b |
   | NotoSans_700Bold.ttf | 630,968 | 13a813c49624ae3ba3c5c6e72c5ebffc4b9e1e6ea32f421c04069b037c6ad431 |
   | NotoSans_700Bold_Italic.ttf | 644,344 | 7e34616e092593c340449baf9a259075a054c6419511ccf21ff0d83a1c9dd0d0 |
   | NotoSerif_400Regular.ttf | 504,932 | a7e8ea1ab7e7d368b001c892d6148325fffc849a46e030e55e1bdc597bbe939d |
   | NotoSerif_400Regular_Italic.ttf | 534,156 | 15d5f8050fc1f142545e7a26a50bd07a0434eca535d4d98aad9d5e8f03741e43 |
   | NotoSerif_700Bold.ttf | 506,864 | 1b941681106aae26ead3a24c6f15b51f994b1b26adce8742a37ce96648f0fe0a |
   | NotoSerif_700Bold_Italic.ttf | 534,540 | 2400339667ad2701320aa671e337d1632731e56b397564afe14e981124b899c6 |
   | NotoSansMono_400Regular.ttf | 405,892 | 11b5d661e57865bce89d3f103a654cfa4faf9347abebac252e30742be1e657b2 |
   | NotoSansMono_700Bold.ttf | 405,596 | c13b63c28f97181761213a0ba8fdb5d887c6d3855098937907c76b3b6efc1566 |
   | NotoSansDevanagari_400Regular.ttf | 217,048 | 30f20b135b2b7b8c370ea30dd8c88f5174c1209f0373534ad4c814717f375b9e |
   | NotoSansDevanagari_700Bold.ttf | 217,620 | 614d1bf087d082e88f0802a6259d96ec846351c0a6fb736294af01fadd09ebac |

   Word's fonts are matched by kind: plain fonts to Noto Sans, fonts with serifs (Times, Cambria, Georgia …) to Noto Serif, typewriter fonts to Noto Sans Mono, Devanagari text to Noto Sans Devanagari. Mono and Devanagari have no italic; the worker slants them by 12 degrees.
6. **Glyphs padded before subsetting.** fontkit 1.1.1's subsetter copies each glyph's bytes as they are and then writes the short `loca` form, which halves every offset; that is only right when every glyph has an even length. The Noto Sans, Serif and Mono builds use the long form and about a third of their glyphs (1,103 to 1,323 per font) have odd lengths, so their subsets lost glyphs: readers drew "Co" for "Company Header". The worker passes each font through `alignGlyphs` (`tools/pdf/word-to-pdf/fonts.ts`), which pads every glyph to an even length and writes a long `loca`, before pdf-lib embeds it. The served files stay byte for byte as published; a test embeds the padded Noto Sans and checks that every glyph of the subset draws the outline it has in the original.
7. **Hindi is drawn in display order, with its typed order as ActualText.** fontkit reorders a vowel sign such as ि before its consonant, and the PDF records glyphs in that order. Each Devanagari word is therefore wrapped in a marked-content span whose `ActualText` holds the word as typed (ISO 32000-1, 14.9.4), so readers that honour it copy and search the right letters. PDF.js does not use ActualText when it extracts text, so in Firefox and other PDF.js viewers a copied vowel sign can come before its consonant. The page says so in its FAQ.
8. **What Word to PDF Converter does not draw, said on the page.** Scripts other than Latin, Greek, Cyrillic and Devanagari show as empty boxes and are named with their character counts; text boxes, shapes, charts and equations are counted and named as left out; pictures in formats the browser cannot draw (EMF, WMF) become grey boxes and are counted. Old .doc files and password-protected documents are refused.

## Consequences

- Hindi, Marathi and Nepali documents convert with joined letters, and every PDF is small: fonts are subset, so a page of text costs kilobytes, not the 0.2 to 0.6 MB of a whole font.
- fontkit, regenerator-runtime and pdf-lib load only with Word to PDF Converter's worker, never with a page's first JavaScript, and each font only when a document's text needs it.
- Upgrading fontkit means checking whether its subsetter still needs the padding, and repeating the font-subset test; upgrading a Noto package means a new folder, new hashes here and new credits. Dependabot ignores all six packages (ADR 0076).
- Another script (Bengali, Tamil, Arabic) is one more Noto package, its folder and credit, and a branch in the font choice, recorded in an ADR that extends this one. Right-to-left scripts also need bidirectional layout, which this engine does not do.
