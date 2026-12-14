# 0084. MI-GAN for Object Remover, served in two parts

Status: Accepted
Date: 2026-12-14

## Context

The tool batch the owner approved on 2026-12-12 ends with Object Remover: the visitor marks
something in a photo and a model fills the spot from what is around it (inpainting). ADR 0066 runs
image models with ONNX Runtime Web on the device and says a model over 25 MiB needs its own ADR.
ADR 0068 served Whisper's decoder, which is over Cloudflare's 25 MiB limit for one file, as two
byte-exact parts. The owner asked for the model to be measured first; it was, on 2026-12-14, with
onnxruntime-web 1.30.0 (the version the site ships) under Node 24, plain wasm, one thread, on the
owner's laptop (Intel Core i3-6006U, two cores, 2016). The owner then approved the plan.

## Decision

### The model: MI-GAN's ONNX pipeline, from its authors, unmodified

- MI-GAN (Sargsyan, Navasardyan, Xu and Shi, ICCV 2023) by Picsart AI Research, MIT licence
  (`Picsart-AI-Research/MI-GAN` on GitHub; the licence of the repository and of the model card
  both say MIT). The file is `migan_pipeline_v2.onnx` from `andraniksargsyan/migan` on Hugging Face
  (the first author's account, linked from the GitHub README as the pre-converted pipeline),
  revision `406830d0fa60666da0071c342ad2fbc8f30c5c64`. Its `LICENSE` at that revision is the MIT
  text with "Copyright (c) 2024 Picsart AI Research (PAIR)"; it is `models/migan/LICENSE.txt`, and
  the notice is in `credits.ts`.
- Hugging Face's scans of that file at that revision: ProtectAI, ClamAV and VirusTotal (0 of 73)
  all safe. ONNX holds a graph and weights, no code.
- The pipeline takes the picture and the mask as 8-bit values (`image` [1, 3, h, w], `mask`
  [1, 1, h, w], 255 kept, 0 filled) at any size, crops around the mask, scales the crop to 512,
  fills it and scales it back. So the page sends the picture at its own size (at most 4,096 pixels
  a side) and needs no scaling code of its own.
- Files (SHA-256, bytes):

  | File | SHA-256 | Bytes |
  |---|---|---|
  | `migan_pipeline_v2.onnx` (not in the repository) | `6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b` | 28,079,181 |
  | `migan_pipeline_v2.onnx.part1` (bytes 0 to 14,039,590) | `fb23aee3b8ebff8c3167b26ee56483a139e572a88f0d274e919407af66cb9c65` | 14,039,591 |
  | `migan_pipeline_v2.onnx.part2` (the rest) | `06bb595c739c4102d031838bb85726486658c1e7072cba9bcef1ccdbf832ce7c` | 14,039,590 |
  | `LICENSE.txt` (MIT, from the same revision) | `13348eaaebc0b07b0faf3a92db04e0858737713a917d064b599c87cac05b571f` | 1,082 |

- `migan.onnx` in the same repository (29,546,882 bytes) is the bare generator; it would need the
  cropping and scaling written by hand, so it is not used. No smaller copy was used either: an
  8-bit or 16-bit conversion would be our own derived model, with its own quality to prove.

### Served as two parts, like Whisper's decoder

The model is 26.8 MiB, over the 25 MiB limit for one file, so it is served in two byte-exact
halves, each at `/models/migan/<first 16 hex of its own hash>/`, cached for a year (ADR 0066). The
worker fetches both, checks each one's size and SHA-256, joins them, checks the whole file's
SHA-256, and only then starts the model; a mismatch anywhere keeps nothing. `MIGAN` in
`apps/web/src/config/models.ts` lists the files; `SPLIT_MODELS` serves them with Whisper's;
`vendor.test.ts` checks every hash and size, the joined hash, and that the tool states the same.
The checks that Whisper's tools and this one share (`toHex`, `matches`, `splitPoints`, `joinParts`)
move from `@networksinsights/tool-sdk/whisper` to `@networksinsights/tool-sdk/model-files`, which
the Whisper module re-exports, so its tools do not change. No R2 and no CSP change.

A visitor downloads the model once, 26.8 MiB, plus ONNX Runtime's wasm if no other AI tool has
loaded it yet (13.6 MiB); the page says so before the first removal.

### Only what the visitor marked changes

The pipeline also redraws a margin around the hole: on a 800 × 600 test with a 100 × 100 hole,
103,811 values outside the hole changed. So `logic.ts` widens the marks by 4 pixels (a square
around each marked pixel, so a stroke that stops short of an edge still covers it), sends that
mask, and then copies the model's colours only inside it; every other pixel, and every alpha value,
is the visitor's own. At most 90% of the picture may be marked: with all of it marked the model
has nothing to fill from (mean error 55 levels on a test gradient).

### Speed and the limits

One removal took 5 to 10 seconds at 512 × 512, 800 × 600, 1920 × 1080 and 4096 × 4096 alike (the
model works on a 512 crop), and 16 seconds with a hole of 3,000 × 2,000 in a 4096 × 3072 picture.
Loading the model took 1.7 seconds. Files up to 20 MB; a picture with a side over 4,096 pixels is
scaled down to it first and the page says so; a picture over 100 megapixels is not decoded. Undo
keeps up to ten earlier pictures, fewer for a large one, within 256 MB.

How well it fills, measured on test pictures with the hole's true contents known: a smooth colour
gradient came back within 1.4 to 1.7 levels of 255 on average (8.2 with a larger, red hole); vertical
stripes 4 pixels wide and a 16-pixel checkerboard came back at 94 and 86 levels on average, that
is, the pattern was not continued. The page says it works best on plain backgrounds.

### The E2E limits, set before the first run (ADR 0070)

The spec draws a 640 × 480 gradient with a dark 60 × 60 square, marks it with a box typed in
pixels (2 pixels to spare), and runs the real model in each browser. The same picture and mask
through the same model under Node gave a mean of 1.50 levels from the true gradient and at most
7 inside the widened box. The limits:

| Check | Limit | Node | Chromium, Firefox, WebKit |
|---|---|---|---|
| Values outside the widened box that differ from the picture sent | 0 | 0 | 0 in each |
| Mean difference from the true gradient inside the widened box | at most 3 levels | 1.50 | 1.50 in each |
| Largest difference inside the widened box | at most 24 levels | 7 | 7 in each |
| Brush test: mean difference on the stroke's centre line (the square is 10, 10, 10) | at most 24 levels | not run | passed in each |
| Brush test: values more than 40 pixels from the stroke that differ | 0 | not run | 0 in each |
| After a second removal and Undo, the picture is the first result | byte-identical pixels | not run | identical in each |

No limit changed after the first run. The first WebKit run failed the brush test with a centre-line
mean of 114.9 levels: the shared `PageCanvas` lost the last points of a fast stroke (its pointer-up
handler read stale state), so the square was not fully marked and the model continued its dark
colour. The fix is in `PageCanvas`, not in the limit: the stroke is kept in a ref and the pointer-up
point is added, which also helps Blur & Censor Image, Edit PDF and Redact PDF.

### Not chosen

- LaMa (Apache-2.0) fills large areas better, but its ONNX export (`Carve/LaMa-ONNX`) is
  207,479,252 bytes, too large to download for one photo.
- A server-side model: the site keeps files on the device (`docs/architecture.md`).

## Consequences

- No other inpainting model, and no model over 25 MiB in one file, without a new ADR.
- `object-remover/index.html` joins the pages allowed to load ONNX Runtime
  (`scripts/lib/onnxruntime-pages.ts`).
- Upgrading the model means a new revision, new hashes, new paths and this ADR superseded.
