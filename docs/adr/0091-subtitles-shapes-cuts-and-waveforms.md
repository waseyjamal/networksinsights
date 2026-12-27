# 0091. Subtitles, shapes, jump cuts and waveforms: shared video code, and Noto Sans in two video tools

Status: Accepted
Date: 2026-12-24

## Context

The owner approved five tools as one pull request on 2026-12-24: Burn Subtitles into Video, Resize Video for Reels, Shorts & YouTube, Auto Jump Cut, Audio to Video with Waveform and GIF Compressor. All five can be built with what the site already ships: Mediabunny and the browser's WebCodecs (ADR 0061), gifenc and the Noto fonts (ADR 0087). But:

- Reading and writing subtitles, finding silence, and the rules for asking a browser what it can write lived inside the folders of Auto Subtitle Generator, Audio Silence Remover and Video Merger. A tool folder may not import from another one, and copies drift apart (ADR 0090).
- Text drawn on a canvas uses whatever fonts the device has. Subtitles would look different on every device, and Hindi could come out as empty boxes.
- The best known GIF optimiser, gifsicle, is under the GPL, which this site does not ship.

## Decision

1. **No new library.** Mediabunny, gifenc and the Noto packages stay at the versions already pinned, and load only from a tool's `worker.ts`.
2. **Shared, pure modules in the SDK**, moved from the tool that had them, whose tests pass unchanged, or new here:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `subtitles` | Reads and writes SRT and WebVTT | Auto Subtitle Generator, Burn Subtitles into Video |
   | `silence` | Loudness every 10 ms, and the stretches to keep | Audio Silence Remover, Auto Jump Cut |
   | `video` | What a video holds, which files a browser can make of it, 1080p fitting, steady 48 kHz sound | Video Merger and the four new video tools |
   | `canvas-text` | The font for text in a picture, which scripts it has, line wrapping | Burn Subtitles into Video, Audio to Video with Waveform |

   The questions put to WebCodecs are in `apps/web/src/lib/runtime/codecs.ts` and reach a tool through `@ui`.
3. **One font for text in videos: Noto Sans Bold** from `@expo-google-fonts/noto-sans` 0.4.2, the file already served from `/vendor/expo-google-fonts-noto-sans/0.4.2/` for Word to PDF Converter. It holds Latin, Greek, Cyrillic and Devanagari, with the rules that join Hindi letters. The worker registers it with `FontFace`; nothing is subset or changed. A line in a script it lacks is refused by name, never drawn as boxes. Emoji come from the device.
4. **The preview is the video.** In all four video tools one drawing function in the worker makes both, except in Auto Jump Cut, whose preview is the visitor's own video in a player that jumps over the cuts.
5. **Sound.** Burn Subtitles and Resize Video copy it unchanged where the new file can hold it. Auto Jump Cut and Audio to Video cut or start from decoded sound, so they always encode it. A browser that can write the pictures but not the sound is told so; a video never loses its sound silently.
6. **GIF Compressor uses code of our own** for reading GIFs, for packing them with small losses and for leaving out what does not change, with gifenc only choosing colours. The method, a tolerant match in LZW, is described in public; no line of gifsicle was used or read.
7. **Limits:** videos 500 MB and 10 minutes, output at most 1920 × 1080 pixels; recordings 200 MB and 10 minutes; GIFs 50 MB, 3,000 frames and 16 million pixels a frame. The finished video is built in memory, and 10 minutes at 1080p already comes to several hundred megabytes; a longer limit would risk the tab on a phone.

## Consequences

- A fix to the subtitle reader, the silence finder or the browser questions reaches every tool that uses it, and a change to one of these modules runs the full test suite (ADR 0054).
- Upgrading the Noto Sans package now means running the specs of the two video tools as well as those of the PDF tools.
- The E2E specs open the finished videos in the browser's own player and compare pictures and sound with clips whose growing bar and tones tell the time (`e2e/playback.ts`, `e2e/timeline.ts`), so a cut or a subtitle that is late fails.
- Resize Video never asks a decoded frame for a part of itself: WebKit ignores the part and squeezes the whole frame in (CI, 2026-12-24). It draws the frame whole on a canvas and takes the part from there, as its preview does.
- Browsers without WebCodecs video encoding get a message instead of a result, before any work.

## Revisit when

- Browsers let a page write a long video straight to disk everywhere: the 10-minute limit could go.
- A script outside the four in the font is asked for often: it needs its own Noto package and a new ADR.
