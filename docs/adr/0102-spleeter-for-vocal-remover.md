# 0102. Spleeter for Vocal Remover, and shared code for sound

Status: Accepted
Date: 2026-12-27

## Context

Vocal Remover takes the voice out of a song, or keeps only the voice, on the visitor's device. That needs a separation model whose licence allows this site to serve it, that fits in a browser and that runs at a bearable speed on one processor core. ADR 0066 asks for an ADR for every new model. ADR 0068 dropped a model because its training data forbade commercial use, so the training data counts here too.

The models, read in their own repositories on 2026-12-27:

| Model | Licence of the weights | Trained on | Finding |
|---|---|---|---|
| Spleeter 2 stems (Deezer) | MIT, by Deezer's paper | Deezer's own catalogue | Chosen |
| Demucs v4 (Meta) | MIT repository | MUSDB18-HQ and 800 more songs | MUSDB18 is "for educational purposes only" and not for "any commercial purpose" |
| Open-Unmix `umxhq` | MIT repository | MUSDB18-HQ | The same |
| Open-Unmix `umxl` | CC BY-NC-SA 4.0 | Private stems | Non-commercial |

**What Deezer says.** The paper of Spleeter (Journal of Open Source Software, 2020) says that "source code and pre-trained models are available on github and distributed under a MIT license", that the models "were trained on Deezer's internal datasets", and that they were "not trained, validated or optimized in any way with musdb18 data". The README is narrower: "The code of Spleeter is MIT-licensed". Users have asked since April 2024 whether the weights are covered (issue 898), and no answer from Deezer was found. **The owner accepted this on 2026-12-27**: the paper is Deezer's own written statement about the models.

## Decision

### The model: Spleeter 2 stems, as two 16-bit ONNX networks

- The files are `vocals.fp16.onnx` and `accompaniment.fp16.onnx` from `csukuangfj/sherpa-onnx-spleeter-2stems-fp16` on Hugging Face, revision `93ba771920ade509f8cbd6825b1a90856c797e08`, unmodified. The same files are a release asset of `k2-fsa/sherpa-onnx` (Apache-2.0), whose scripts made them.

  | File | SHA-256 | Bytes |
  |---|---|---|
  | `vocals.fp16.onnx` | `24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668` | 19,681,017 |
  | `accompaniment.fp16.onnx` | `d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0` | 19,681,024 |
  | `LICENSE.txt` (MIT, from `deezer/spleeter` at `6f2c8a2e`) | `b15e40c921ec6fe997e0d88ddab9c26fb915bebbbb9496530d3f98f317d4325a` | 1,075 |

- **They are Deezer's weights.** `2stems.tar.gz` of Spleeter v1.4.0 was downloaded; its SHA-256 (`f3a90b39…52bd692`) is the one Deezer publishes in `checksum.json`. Every one of the 19,649,422 numbers in the two ONNX files equals the checkpoint's, rounded to 16 bits. The only exceptions are 21 numbers smaller than 0.0000001, which the converter raises to that size. Eight tensors of the checkpoint are left out: two normalisation layers whose output Spleeter itself never uses.
- Each file is under Cloudflare's 25 MiB limit, so neither is cut. They are served under the start of their own hash and cached for a year (ADR 0066), listed as `SPLEETER` in `apps/web/src/config/models.ts`, and each is checked by size and SHA-256 in the worker before use.
- A visitor downloads 37.5 MiB once, and ONNX Runtime's 13.6 MiB if no other tool has loaded it. The page says so first. No R2, no CSP change, no new package.

### How a song is separated

- As in Spleeter: 44.1 kHz stereo, spectra of 4,096 samples every 1,024, the lowest 1,024 frequencies, 512 spectra at a time. The voice's share of each point is its energy over the energy of both networks' answers. Above 11 kHz, which the networks do not see, each spectrum takes its mean share: Spleeter's own `average` option. Its default would drop those frequencies from both files.
- **Our own difference:** Spleeter cuts a song into pieces that only touch. Here two pieces share 64 spectra (1.5 seconds) and the share fades from one to the other, so no join can be heard.
- The music is the song minus the voice, so the two WAV files add up to the song within the rounding of 16 bits.
- The song is worked on in pieces and each finished stretch leaves the worker's memory as a blob. The limits, our own choice: 100 MB and 10 minutes; 5 minutes on a phone or a device that reports 4 GB of memory or less.
- Measured in Chromium on the owner's laptop (Intel Core i3-6006U, 2016): a WAV of 9 minutes 30 seconds was separated in 228 seconds, 276 with both MP3 files, and the tab's process held at most 841 MB. Ten minutes of 16-bit stereo WAV at 44.1 kHz is 106 MB, just over the size limit; the same song as FLAC or MP3 fits.
- Both files are MP3 at 192 kbit/s by LAME (ADR 0064), WAV, or M4A where the browser encodes AAC. Another format is written from the finished WAV files, without a second separation.

### Shared code for sound

Tools share code through the SDK. The resampler and the WAV writer of Audio Noise Remover (ADR 0083) move unchanged to `@networksinsights/tool-sdk/sound`, and that tool exports them again, so its tests hold them as before.

### Limits of the tests, set before the first browser run (ADR 0070)

The spec makes a 13-second song from a known voice (the public domain speech fixture) and known music (plucked chords, a bass and a hi-hat). The same code in Node gave the middle column.

| Check | Node | Limit |
|---|---|---|
| Voice file against the true voice | 14.8 dB | at least 12 dB |
| Music file against the true music | 14.6 dB | at least 12 dB |
| The two WAV files added, against the song | not run | at most 2 steps of 16 bits |
| MP3 against the WAV, each half second | not run | within 1.5 dB |

All four limits held in the first complete run in Chromium and in Firefox on Windows. WebKit on Windows held the first three; it has no audio decoder there, so the MP3 comparison is left to CI's WebKit, on Linux.

With the music alone, the voice file was 91.5 dB under the song. Under 30 dB, our own choice, the page says that almost no voice was found.

This song is easier than a real recording. Deezer's paper gives 6.55 dB for the voice on the songs of MUSDB18, and newer models do better. The page says that traces of the voice can remain.

## Consequences

- `vocal-remover/index.html` joins the pages allowed to load ONNX Runtime (`scripts/lib/onnxruntime-pages.ts`).
- The repository grows by 37.5 MiB for good.
- No other separation model, and no split into drums or bass, without a new ADR.
- If Deezer ever says that the weights are not under the MIT licence, the tool is taken down.
- Not measured: phones, and how much of a real singer stays in a full recording.
