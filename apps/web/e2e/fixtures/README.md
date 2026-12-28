# E2E fixtures

Small binary files the browser under test cannot make itself. Every one was made for this
repository by the project, from drawings and text we wrote, except the ten archives (below), the four AI image fixtures and the three speech files: the last two kinds are made from a
public-domain photo and a public-domain recording, named below, because a portrait model needs a
real person and a speech model needs a real voice. All but the archives are dedicated to the public domain under CC0-1.0, like the code that made them.

| File | What it is | Used by |
|---|---|---|
| `landscape.heic` | 320 × 240 HEIC, four coloured quarters (red, green, blue, yellow from the top left), with EXIF that holds a GPS position and the camera make `NetworksInsights test` | `heic-to-jpg.spec.ts`, `tools/image/heic-to-jpg/logic.test.ts` |
| `rotated.heic` | The same pixels stored as 320 × 240, with an `irot` box that turns it 90° clockwise for display (EXIF orientation 6 when written), so it shows as 240 × 320 with blue at the top left | `heic-to-jpg.spec.ts`, `logic.test.ts` |
| `ocr-english.png` | "The quick brown fox jumps / over the lazy dog." in Noto Sans, 28 px, black on white | `ocr.spec.ts` |
| `ocr-hindi.png` | "भारत एक बड़ा देश है। / हिंदी भाषा सुंदर है।" in Noto Sans Devanagari, 28 px | `ocr.spec.ts` |
| `clip-h264-aac.mp4` | 2 s, 320 × 240, 24 fps test pattern, H.264, with a 440 Hz stereo tone in AAC, 48 kHz | `video-to-audio.spec.ts`, `video-compressor.spec.ts`, `video-to-gif.spec.ts`, `video-speed-changer.spec.ts`, `rotate-flip-video.spec.ts` |
| `clip-vp9-opus.webm` | The same 2 s pattern and tone as VP9 and Opus in WebM | the same five specs |
| `long-31s-h264-aac.mp4` | 31 s, 64 × 48, 4 fps test pattern, H.264, with a mono tone in AAC: one second longer than the 30 s GIF limit | `video-to-gif.spec.ts` |
| `long-31s-vp9-opus.webm` | The same 31 s clip as VP9 and Opus | `video-to-gif.spec.ts` |
| `target-h264-aac.mp4` | 8 s, 480 × 270, 24 fps test pattern at 1 Mbit/s, H.264, with a 330 Hz stereo tone in AAC: about 1 MB, so a 0.5 MB target can be tested | `video-compressor.spec.ts` |
| `tone-aac.m4a` | 1 s, 440 Hz stereo tone, AAC in M4A | `audio-converter.spec.ts` |
| `tone-opus.ogg` | 1 s, 440 Hz stereo tone, Opus in Ogg | `audio-converter.spec.ts` |
| `tone-lame.mp3` | 1 s, 440 Hz stereo tone, 48 kHz, 96 kbit/s MP3, made with FFmpeg's `sine` source and LAME (2026-12-29) | `audio-converter.spec.ts`, `audio-cutter.spec.ts`, `audio-silence-remover.spec.ts` |
| `upscale-face.png` | 224 × 96 crop of the face in NASA's portrait of Ellen Ochoa (below), scaled with Lanczos | `image-upscaler.spec.ts` |
| `upscale-face-4x.png` | 896 × 384, the original PyTorch Real-ESRGAN model run on `upscale-face.png` in one piece | `image-upscaler.spec.ts` |
| `portrait.png` | The whole portrait scaled to 512 × 640, the size the MODNet model sees | `background-remover.spec.ts` |
| `portrait-matte.png` | 512 × 640 greyscale, MODNet's matte for `portrait.png` from onnxruntime 1.23.0 | `background-remover.spec.ts` |
| `speech-13s.wav` | 13 s of English speech, the opening sentence of the Gettysburg Address, 24 kHz mono 16-bit PCM | `speech-to-text.spec.ts`, `subtitle-generator.spec.ts` |
| `speech-70s.wav` | 70 s of the same reading from the same point, 16 kHz mono 16-bit PCM: three 30-second windows | `speech-to-text.spec.ts`, `subtitle-generator.spec.ts` |
| `timeline-10s-h264-aac.mp4` | 10 s, 320 × 180, 30 fps: the upper half is dark with a white bar that grows from the left and tells the time (32 pixels a second), the lower half is red, green and blue from left to right; a 440 Hz tone sounds from 1 to 3, 4.5 to 6.5 and 6.8 to 8 s. H.264 and stereo AAC | `burn-subtitles-into-video.spec.ts`, `resize-video.spec.ts`, `auto-jump-cut.spec.ts` |
| `timeline-10s-vp9-opus.webm` | The same clip as VP9 and Opus in WebM | the same three specs |
| `speech-13s-vp9-opus.webm` | `speech-13s.wav` as the sound of a 13 s, 64 × 48, 4 fps test pattern: VP9 and mono Opus at 48 kHz in WebM, 63 KB | `subtitle-generator.spec.ts` |

## How they were made (2026-10-04)

HEIC: Pillow 12.3.0 with pillow-heif 1.8.0 (libheif 1.23.4, x265), in a throwaway virtual
environment outside the repository. Nothing of it is a dependency of this project.

```python
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()

def quadrants(w, h):
    im = Image.new("RGB", (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            if y < h // 2:
                px[x, y] = (220, 30, 30) if x < w // 2 else (30, 160, 40)
            else:
                px[x, y] = (30, 60, 220) if x < w // 2 else (240, 220, 40)
    return im

def gps_exif(orientation=None):
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (28.0, 36.0, 50.0), 3: "E", 4: (77.0, 12.0, 30.0)}
    exif[0x010F] = "NetworksInsights test"
    if orientation:
        exif[0x0112] = orientation
    return exif

quadrants(320, 240).save("landscape.heic", quality=80, exif=gps_exif().tobytes())
quadrants(320, 240).save("rotated.heic", quality=80, exif=gps_exif(6).tobytes())
```

OCR images: screenshots by Playwright's Chromium of the text above, set in Noto Sans and Noto Sans
Devanagari (SIL Open Font License 1.1, from github.com/notofonts), on a white background at a device
scale factor of 1. The fonts are not in the repository.

Video and audio (2026-10-04): FFmpeg's own test sources (`testsrc2`, a moving pattern it draws,
and `sine`), encoded on the owner's machine with FFmpeg N-124300. Only permissive encoders were
used: OpenH264 (BSD-2-Clause) for H.264, libvpx (BSD-3-Clause) for VP9, libopus (BSD-3-Clause) for
Opus and FFmpeg's native AAC encoder. FFmpeg is not a dependency of this project. The WAV files the
audio tests convert are written at run time by `sineWav` in `media.ts`.

```bash
V="testsrc2=size=320x240:rate=24:duration=2"; A="sine=frequency=440:sample_rate=48000:duration=2"
ffmpeg -f lavfi -i "$V" -f lavfi -i "$A" -ac 2 -c:v libopenh264 -b:v 300k -pix_fmt yuv420p -c:a aac -b:a 96k -map_metadata -1 -fflags +bitexact -movflags +faststart clip-h264-aac.mp4
ffmpeg -f lavfi -i "$V" -f lavfi -i "$A" -ac 2 -c:v libvpx-vp9 -b:v 300k -deadline good -pix_fmt yuv420p -c:a libopus -b:a 96k -map_metadata -1 -fflags +bitexact clip-vp9-opus.webm
L="testsrc2=size=64x48:rate=4:duration=31"; LA="sine=frequency=440:sample_rate=48000:duration=31"
ffmpeg -f lavfi -i "$L" -f lavfi -i "$LA" -ac 1 -c:v libopenh264 -b:v 20k -pix_fmt yuv420p -c:a aac -b:a 24k -map_metadata -1 -fflags +bitexact -movflags +faststart long-31s-h264-aac.mp4
ffmpeg -f lavfi -i "$L" -f lavfi -i "$LA" -ac 1 -c:v libvpx-vp9 -b:v 20k -pix_fmt yuv420p -c:a libopus -b:a 24k -map_metadata -1 -fflags +bitexact long-31s-vp9-opus.webm
ffmpeg -f lavfi -i "testsrc2=size=480x270:rate=24:duration=8" -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=8" -ac 2 -c:v libopenh264 -b:v 1000k -pix_fmt yuv420p -c:a aac -b:a 64k -map_metadata -1 -fflags +bitexact -movflags +faststart target-h264-aac.mp4
A1="sine=frequency=440:sample_rate=48000:duration=1"
ffmpeg -f lavfi -i "$A1" -ac 2 -c:a aac -b:a 64k -map_metadata -1 -fflags +bitexact -movflags +faststart tone-aac.m4a
ffmpeg -f lavfi -i "$A1" -ac 2 -c:a libopus -b:a 64k -map_metadata -1 -fflags +bitexact tone-opus.ogg
```

The two timeline clips (2026-12-24), with the same encoders:

```bash
G="if(lt(Y,90),if(lt(X,32*T),235,20)"
V="color=c=black:s=320x180:r=30:d=10,format=rgb24,geq=r='$G,if(lt(X,107),220,0))':g='$G,if(between(X,107,212),200,0))':b='$G,if(gt(X,212),220,0))'"
A="aevalsrc='0.4*sin(2*PI*440*t)*(between(t,1,3)+between(t,4.5,6.5)+between(t,6.8,8))':s=48000:d=10"
ffmpeg -f lavfi -i "$V" -f lavfi -i "$A" -c:v libopenh264 -b:v 300k -pix_fmt yuv420p -c:a aac -b:a 64k -ac 2 -map_metadata -1 -movflags +faststart -fflags +bitexact timeline-10s-h264-aac.mp4
ffmpeg -f lavfi -i "$V" -f lavfi -i "$A" -c:v libvpx-vp9 -pix_fmt yuv420p -crf 24 -b:v 0 -g 60 -row-mt 1 -cpu-used 5 -c:a libopus -b:a 48k -ac 2 -map_metadata -1 -fflags +bitexact timeline-10s-vp9-opus.webm
```

PDFs for the OCR tests are written at run time by `support/test-pdf.ts`, and files over a size
limit are made at run time by each spec; none is kept here.

## The AI image fixtures (2026-10-06)

Source: "Ellen Ochoa.jpg", NASA's official astronaut portrait of Ellen Ochoa, 3256 × 4072,
https://commons.wikimedia.org/wiki/File:Ellen_Ochoa.jpg. Public domain: a work of the US federal
government (NASA). `scripts/models/make-fixtures.py` makes all four files from it and prints the
numbers ADR 0066 bases the test tolerances on.

## The speech fixtures (2026-10-07)

Source: LibriVox's recording of Abraham Lincoln's Gettysburg Address,
https://archive.org/details/gettysburg_address4_librivox, file `lincoln_gettysburg_address_64kb.mp3`
(SHA-256 `ff307fc2579e31e1ccae7304455a525922e11a87aaa14ac688764ab347eb5a72`). Public domain: every
LibriVox recording is dedicated to the public domain (the item's licence is
http://creativecommons.org/licenses/publicdomain/), and the text is an 1863 speech. Both clips start
at 21.0 s, after LibriVox's spoken introduction, so they hold only the speech and no name of a
reader. Cut with FFmpeg N-124300 (not a dependency of this project):

```bash
ffmpeg -ss 21.0 -t 13.0 -i lincoln_gettysburg_address_64kb.mp3 -ac 1 -ar 24000 -c:a pcm_s16le -map_metadata -1 -fflags +bitexact speech-13s.wav
ffmpeg -ss 21.0 -t 70.0 -i lincoln_gettysburg_address_64kb.mp3 -ac 1 -ar 16000 -c:a pcm_s16le -map_metadata -1 -fflags +bitexact speech-70s.wav
```

The video clip (2026-12-12) puts the short clip under FFmpeg's `testsrc2` pattern, with the same
permissive encoders as the other videos, libvpx (BSD-3-Clause) and libopus (BSD-3-Clause):

```bash
ffmpeg -f lavfi -i "testsrc2=size=64x48:rate=4:duration=13" -i speech-13s.wav -map 0:v -map 1:a -c:v libvpx-vp9 -b:v 20k -pix_fmt yuv420p -c:a libopus -b:a 32k -ac 1 -ar 48000 -shortest -map_metadata -1 -fflags +bitexact speech-13s-vp9-opus.webm
```

The short clip is 24 kHz so the browser test also runs the tool's resampler. The words the spec
expects are ones Whisper tiny (ADR 0068) gave for each 30-second window of these files.

## The archives (2026-12-26)

The files in `archives/` are test files of libarchive (https://github.com/libarchive/libarchive, folder
`libarchive/test`, decoded from their `.uu` form and renamed), because only WinRAR can write a RAR file.
libarchive is distributed under the BSD 2-Clause License, "Copyright (c) 2003-2018" its author(s); its
`COPYING` file holds the full text. `rar-7z-extractor.spec.ts` and that tool's `logic.test.ts` use them.

| File | Name in libarchive, after `test_read_format_` | What it is |
|---|---|---|
| `rar5-files.rar` | `rar5_multiple_files.rar` | RAR5, four files of 4,096 bytes |
| `rar5-link.rar` | `rar5_symlink.rar` | RAR5 with symbolic links |
| `rar5-locked-names.rar` | `rar5_encrypted_filenames.rar` | RAR5 with locked names, password `password` |
| `rar5-two-passwords.rar` | `rar5_encrypted.rar` | RAR5, `d.txt` locked with `password2`, others with `password` or not at all |
| `split.part1.rar` to `split.part4.rar` | `rar_multivolume.part0001.rar` to `part0004.rar` | One RAR4 archive in four parts |
| `locked-names.7z` | `7zip_encryption_header.7z` | 7Z with locked names, password `12345678` |
| `zstandard.7z` | `7zip_solid_zstd.7z` | 7Z packed with Zstandard, which 7-Zip does not open |
