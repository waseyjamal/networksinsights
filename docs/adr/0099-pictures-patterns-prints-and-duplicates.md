# 0099. Screenshots, code pictures, stitch patterns, lithophanes and duplicate photos

Status: Accepted
Date: 2026-12-26

## Context

The owner approved five tools as one pull request on 2026-12-26: Screenshot Beautifier, Code to Image Converter, Photo to Cross-Stitch Pattern, Photo to Lithophane STL and Duplicate Photo Finder. They raise four questions the earlier decisions do not answer:

- Two of them put a picture on a background with a window around it, and three open one photo in the page.
- Colouring code needs rules for each language, which nobody should write again by hand.
- Stitchers know threads by the number of a maker. DMC, the largest, publishes no screen colours for them.
- Finding duplicates is of use only when something can be done with them, and photos are often the one thing a person cannot replace.

## Decision

1. **Shared, pure modules in the SDK**, and components in the design system:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `backdrop` | Background, padding, corners, shadow, window frame, and the largest picture every browser can save | Screenshot Beautifier, Code to Image Converter |
   | `picture-input` | Which files are pictures, their limits, and making pixels smaller by averaging | Screenshot Beautifier, Photo to Cross-Stitch Pattern, Photo to Lithophane STL, Duplicate Photo Finder |
   | `heif`, `heif-worker` | The size of a HEIC photo before it is decoded, and decoding it with libheif (ADR 0060) | HEIC to JPG, Duplicate Photo Finder |

   In `@ui`: `BackdropFields`, `openPicture` and `pictureData`. HEIC to JPG gives up its own copy of the decoder; the rules of ADR 0060 now hold for the shared one.
2. **One new dependency: `highlight.js` 11.13.0** (BSD-3-Clause), only from the `worker.ts` of Code to Image Converter, as `highlight.js/lib/core` with 34 registered languages: 50 KB gzip MEASURED, against 326 KB for all of them. It writes HTML; the tool never puts that on a page. Its own reader takes the text and the names of the classes out of it, takes anything else as text, and the picture is drawn on a canvas. Its guess at the language is weak on short pieces: it took the tool's own TypeScript example for C++. So `guess.ts` looks for the plain signs of the common languages first, tested on 37 short samples, and asks highlight.js only when it finds none. The colours are our own five themes, and a test holds each of them to a contrast of 4.5 to 1.
3. **No thread numbers are built in.** The tables of DMC colours that circulate were measured or picked by eye by hobbyists, and the one found under a free licence was copied from a project that has none. The owner chose on 2026-12-26 to leave them out. A visitor pastes or opens a list of threads with colours, and the pattern then uses only those, or types a number beside each colour. The page says why.
4. **Photo to Cross-Stitch Pattern** measures how colours differ with CIEDE2000, checked against the published test values, and finds the main colours with k-means in CIELAB, started from colours far from one another so that small spots are kept. Up to 300 by 300 stitches and 60 colours, one for each symbol that can be told apart. The chart uses fontkit, pdf-lib and the Noto fonts under the rules of ADR 0092.
5. **Photo to Lithophane STL** makes a closed solid: tests read the STL back and require every edge to belong to exactly two triangles, in opposite directions, for every shape, with and without a frame. It starts at 0.8 mm for white and 3 mm for black, in the middle of what the printing guides of Creality, QIDI, 3D AI Studio and All3DP suggest (read 2026-12-26). At most 2 million triangles, a file of 95 MB. The models were checked by calculation, not by printing them, and the page says so.
6. **Duplicate Photo Finder** compares a fingerprint of 63 bits, from a discrete cosine transform, with a copy of 16 by 16 colours, and the bytes of files of equal size with SHA-256. Every photo is compared with the best one of its group and not with any member, so a series of shots does not become one group. At most 2,000 photos at once. MEASURED in Chromium on a busy laptop with 4 processors, 2 workers: 40 photos of 12 megapixels took 0.29 s each, and 2,000 small ones 92 s in all, with all 200 copies among them found. 21 groups also joined drawings that were not copies; the six looked at by eye were the same but for a few of their shapes, as the generator repeated itself. That is why the page shows the photos of a group side by side and leaves the choice to the visitor. Grouping all 2,000 again took 0.4 s and the page held 8 MB.
7. **Photos are moved, never deleted.** Where the browser lets a page change a folder the visitor opened (Chrome and Edge on a computer), a button moves copies into a folder named Duplicates:
   - The folder is opened to be read. The right to change it is asked for only when the button is pressed.
   - A photo that changed since it was compared is left alone.
   - Each one is written to its new place under a name that is free, read back and compared byte for byte, and only then taken from the old place. When anything fails, the photo stays where it was.
   - One photo of each group always stays, whatever is ticked, and undo puts all of them back in the same way.

   Other browsers offer the groups as a CSV list. The folder is forgotten when the page is closed: nothing is kept.

## Consequences

- A change to `backdrop`, `picture-input` or `heif` reaches several tools and runs the full test suite (ADR 0054).
- `highlight.js` is pinned and left out of Dependabot (ADR 0076). An upgrade can change which word gets which colour.
- A moved file is a new file for the system: its date is that of the move. The page says so. The date inside the photo stays.
- WebKit on Windows, used only in local tests, has no OffscreenCanvas in workers: Code to Image Converter and Duplicate Photo Finder say there that they cannot draw. Safari is not affected.

## Revisit when

- A maker of thread publishes its colours with leave to use them.
- Firefox or Safari let a page change a folder the visitor opened.
- People ask for more languages, half stitches, or lithophanes in other shapes.
