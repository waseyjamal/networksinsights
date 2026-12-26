# 0101. A tuner, a teleprompter, word puzzles, and 7-Zip for RAR and 7Z files

Status: Accepted
Date: 2026-12-26
Amends: [ADR 0079](0079-camera-microphone-and-screen-for-named-tool-pages.md), [ADR 0085](0085-microphone-test-and-gamepad-tester.md) and [ADR 0088](0088-timers-alarms-and-the-screen-wake-lock.md) (two more pages with a grant), [ADR 0049](0049-supply-chain-automation.md) (one more licence exception)

## Context

The owner approved four tools: Guitar and Ukulele Tuner, Teleprompter, Word Search and Crossword Maker, and RAR and 7Z Extractor. The first two need a feature that every page is denied. The last needs a library whose licence is outside the allowed set.

**Opening RAR files.** RAR is a proprietary format. Every reader is either built on RARLAB's unRAR source or written independently, as libarchive's is. The packages on npm on 2026-12-26:

| Package | What it is | Finding |
|---|---|---|
| `7z-wasm` 1.2.0 | 7-Zip 24.09 as WebAssembly | Opens RAR4, RAR5 and 7Z, with passwords, solid and split archives. "GNU LGPL + unRAR restriction". 1.65 MB, 667 KB gzip |
| `libarchive-wasm` 1.2.0 | libarchive 3.7.7, MIT and BSD | Its own messages say that encrypted RAR and solid RAR4 archives are not supported; several fixes to its RAR reader came later, in 3.8 |
| `extract-zip-rar` 1.0.0 | libarchive 3.8.11, MIT and BSD | No 7Z, and no public source repository is named |

`7z-wasm` was tried on archives from libarchive's own tests: stored, compressed, solid, split and encrypted RAR4 and RAR5, and 7Z with LZMA, LZMA2, PPMd, BZip2, Deflate and its filters. They opened, except 7Z with Zstandard, which 7-Zip itself does not read, a hard link, which its in-memory file system cannot make, and two archives built by hand to break readers, for which it reported an error. A 64 MB text file packed as 7Z came back byte for byte in 4.1 seconds. On the finished page, a 7Z that unpacks to 900 MB, mostly zeros, was saved as a ZIP in 50 seconds in Chromium and 66 in Firefox, on a laptop with 12 GB of memory; phones were not measured.

**The licence.** The LGPL part is like libheif's (ADR 0060). The unRAR part says that the source "may be used in any software to handle RAR archives without limitations free of charge, but cannot be used to re-create the RAR compression algorithm". It is not a copyleft or non-commercial licence, but it limits a field of use, and Fedora and Debian class it as non-free.

**Known faults.** 7-Zip 24.09 has a heap overflow in its RAR5 reader, CVE-2025-53816, fixed in 25.00. No WebAssembly build of a later version is published on npm.

## Decision

1. **The grants of this ADR:**

   | Tool | Page | Permissions |
   |---|---|---|
   | Guitar and Ukulele Tuner | `/guitar-tuner/` | `microphone`, `screen-wake-lock` |
   | Teleprompter | `/teleprompter/` | `screen-wake-lock` |

   The tuner listens only after the visitor presses its button and the browser has asked them. It measures the pitch on the page, records nothing and sends nothing. Both pages have a switch for keeping the screen on, and ask for it only while the microphone is on or the script is scrolling.
2. **The tuner's pitch detection is our own code**, after the McLeod pitch method, in `logic.ts`. No library. The words for a microphone that fails are shared with Microphone Test in `@networksinsights/tool-sdk/microphone`.
3. **The teleprompter does not follow the voice.** Browsers' speech recognition may send the voice to the browser's maker. It does not use the camera either.
4. **The puzzles are our own code**, on `/chart` and `/saved-work` (ADR 0096). There is no built-in list of words: the visitor gives them.
5. **`7z-wasm` 1.2.0 is allowed, for that exact version only**, as a scoped exception in `scripts/lib/licenses.ts`, for RAR and 7Z Extractor alone.
   - Its wasm, which is 7-Zip itself, and both licences are served unmodified from `/vendor/7z-wasm/1.2.0/`, as files of their own, so the library can be replaced. The JavaScript that starts it is bundled into the tool's worker, as libheif's is. It loads only from the tool's `worker.ts`, after a file is chosen.
   - It is used to open archives and never to make one. The code may not be used to develop a RAR (WinRAR) compatible archiver; the credits say so, as its licence asks.
6. **An archive is hostile input.** 7-Zip runs in WebAssembly's own memory, in a worker, on a page that may fetch only from our origin, and every listing and every unpacking starts a new copy of it with new memory (`seven.ts`). The fault above can therefore spoil that memory and that one result, not the visitor's device or the next archive. The format is decided by the first bytes, so none of 7-Zip's other readers is ever used. The list of files is read and checked against the limits before anything is unpacked, every byte written is counted and the work stops at 1 GB, names are cleaned, and links are not followed. A file 7-Zip complains about is named and never given as if it were whole. An archive that is cut short, as after a download that stopped, still opens: the page says that files may be missing, and gives those that are whole.
7. **Passwords are kept nowhere** and never leave the page. With a wrong password for a 7Z whose names are locked, this build breaks off without a message; the tool therefore reads from the archive's own header that its list is encrypted.
8. **The cleaning of names in an archive is shared** with ZIP Create and Extract, in `@networksinsights/tool-sdk/archive-names`.

## Consequences

- Eight pages have their own `Permissions-Policy`; `check:production` checks each one's live header.
- Another RAR or 7Z library, or another version of this one, needs a new ADR.
- Tests of the extractor use small archives of our own or from libarchive (BSD), never one that a visitor sent.

## Revisit when

- A build of 7-Zip 25.00 or later is published: move to it.
- libarchive opens encrypted and solid RAR archives, in a package with a public source: the exception could then go.
