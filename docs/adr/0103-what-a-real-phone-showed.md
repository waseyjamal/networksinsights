# 0103. What a real phone showed: one round of fixes

Status: Accepted
Date: 2026-12-29

## Context

All 182 tools were used on a real Android phone (Chrome, a screen 360 pixels wide). Every tool worked, but the phone showed faults no test had looked for: pages that slid sideways, answers off the screen, a photo made smaller without a word, a page that could not open offline after an update, a model download that waited without end. The owner approved the list of fixes on 2026-12-29, on one condition: nothing else may change.

## Decision

### Layout

- `DataTable` takes `phone`. `wrap` lets long values break, for a table of names and values (Chmod Calculator, CIDR Range Converter, Subnet Calculator). `stack` shows each row as a block with the column's name before each value, for three or four columns (IPv6 Expander and Compressor, Income Tax Calculator India, UK Stamp Duty Calculator, US Federal Income Tax Calculator). `stack` sets the table roles by name, because a browser drops them when a table's `display` changes. Both act only under 40 rem; a wider screen shows the table as before.
- A long file name, a long button text and a long word in a page's text break instead of making the page wider. Everything inside a tool's card may shrink to the card.
- On a page canvas (`PageCanvas`), the corner that resizes an item moves out from an item smaller than 36 pixels. It used to cover the item, so every drag resized it. A finger gets at least 24 pixels to hit an item; that extra area lies under the other items and takes no tap from them.

### A photo the browser opened smaller

Chrome on the phone opened a JPEG of more than about 34 megapixels at a fraction of its size and said nothing, so a tool called the smaller size the photo's own. No setting asks for the whole picture, so the tools say it: `smallerNote` and `openedSmaller` in `@networksinsights/tool-sdk/picture-facts` compare the size in the file with the size that was opened. A photo stored on its side is compared the way it was opened. Image Converter, Compress Image, Crop Image, Add Watermark to Image, Image Grid Splitter, Screenshot Beautifier and Blur and Censor Image use it.

### MP3 in the audio tools

Audio Converter, Audio Cutter and Audio Silence Remover read MP3 where the browser decodes it. Audio Cutter offers an exact cut as WAV and does not offer to keep the MP3 as it is.

### Pages kept for offline use

A page kept from one build needs the built files of that build. A file that only the shell held was not kept with the page, and the next build deletes the old shell, so the page opened offline without its styles. Now such a file is copied to the kept files with the page, and a new build moves the old shell's built files there before it deletes the shell. The limit on kept files stays the same.

### Downloading a model

`@networksinsights/tool-sdk/model-download` is one module instead of four copies in Object Remover, Speech to Text, Auto Subtitle Generator and Vocal Remover. It checks size and SHA-256 as before. New: a download in which nothing arrives for 30 seconds stops with a clear message, and so does a lost connection. The files that had already arrived and passed their check stay in the worker's memory for the next try. A file that does not match its checksum still throws everything away (ADR 0068), and so does Cancel. The 30 seconds are our own choice.

### Single tools

- Webcam Test asks for the camera that faces the visitor, and does not mirror one that faces away.
- Online Timer shows the running timers above the form.
- Invoice Generator starts with today's date and 30 days to pay.
- Bulk Certificate Maker has a list to choose the text or picture to change.
- Scientific Calculator shows the memory again after M+, M− and MC.
- EPUB to PDF and other tools that lay out HTML give a table's column room for its widest letters.
- Chmod Calculator reads a mode that a phone's keyboard began with a capital. Fields for technical text no longer ask for capitals.
- Grade Calculator opens the number keys for a weight. Code to Image Converter, Dead Pixel Test and Keyboard Tester each have one clearer sentence.

## Left out

Freezes on very large pastes, Cloudflare's choice of data centre, swiping in Passport Photo Maker, Hindi in the invoice and résumé PDFs, and the key hints of Stopwatch. Remove Background from Image and AI Image Upscaler load their models with their own code, which this change does not touch.

## Consequences

- `phone-layout.spec.ts` (360 pixels) and `large-photo.spec.ts` hold these fixes. No browser in the tests opens a photo smaller by itself, so that spec makes it do so.
- Every page was photographed at 360 and 1280 pixels before and after, and each difference was looked at.
- No new dependency, no change to the headers or the CSP.
