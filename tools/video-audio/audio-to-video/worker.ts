import { TEXT_FONT, TEXT_FONT_URL, textFont } from "@networksinsights/tool-sdk/canvas-text";
import { createPeakMeter } from "@networksinsights/tool-sdk/silence";
import {
  AUDIO_CHANNELS,
  AUDIO_RATE,
  CONTAINERS,
  formatLength,
  plainConfig,
  planar,
  steadySound,
} from "@networksinsights/tool-sdk/video";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  ALL_FORMATS,
  type AudioCodec,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferSource,
  BufferTarget,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type VideoCodec,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from "mediabunny";
import {
  barsAt,
  coverPart,
  framesIn,
  type Heard,
  type Job,
  type JobResult,
  LIMITS,
  layoutScene,
  livelyMoment,
  loudest,
  MESSAGES,
  type Probe,
  type Scene,
  type Words,
  wordColour,
} from "./logic";
import { createSpectrum, FPS } from "./spectrum";

// The Web Worker of "Audio to Video with Waveform" (ADR 0051, ADR 0061, ADR 0091). The recording is
// listened to once, piece by piece, for the heights of the bars. Everything that stands still is
// drawn once; each picture is that plus its bars, and the browser encodes them next to the sound.
// Preview and video share the drawing. Sound is read from time 0 (WebKit stalled on AAC before it).

const fresh = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

type Context = OffscreenCanvasRenderingContext2D;
type Signal = Parameters<Parameters<typeof defineWorker<Job, JobResult>>[0]>[1]["signal"];

function canvasOf(width: number, height: number): [OffscreenCanvas, Context] {
  const canvas = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(width, height);
  const context = canvas?.getContext("2d", { alpha: false });
  if (!canvas || !context) throw new ToolError(MESSAGES.noCanvas);
  context.imageSmoothingQuality = "high";
  return [canvas, context];
}

let font: Promise<void> | null = null;
/** Registers the font with this worker, once. A failed download is tried again next time. */
function loadFont(): Promise<void> {
  font ??= (async () => {
    try {
      const response = await fetch(TEXT_FONT_URL);
      if (!response.ok) throw new Error(String(response.status));
      const face = new FontFace(TEXT_FONT, await response.arrayBuffer());
      await face.load();
      (self as unknown as { fonts: { add(face: FontFace): void } }).fonts.add(face);
    } catch {
      font = null;
      throw new ToolError(MESSAGES.noFont);
    }
  })();
  return font;
}

async function probe(file: Blob): Promise<Probe> {
  const input = fresh(file);
  try {
    if (!(await input.canRead())) throw new ToolError(MESSAGES.notAudio);
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new ToolError(MESSAGES.noAudio);
    const tags = await input.getMetadataTags().catch(() => null);
    const cover = tags?.images?.[0];
    return {
      durationSeconds: await track.computeDuration(),
      codec: track.codec,
      config: plainConfig(await track.getDecoderConfig().catch(() => null)),
      title: tags?.title?.slice(0, LIMITS.maxTitle) ?? "",
      artist: tags?.artist?.slice(0, LIMITS.maxTitle) ?? "",
      cover: cover ? new Blob([cover.data as BlobPart], { type: cover.mimeType }) : null,
    };
  } catch (caught) {
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.unreadable);
  } finally {
    input.dispose();
  }
}

/** The recording last listened to. */
let known: { id: number; heard: Promise<Heard> } | null = null;

function listen(id: number, file: Blob): Promise<Heard> {
  if (known?.id === id) return known.heard;
  const heard = (async () => {
    const input = fresh(file);
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new ToolError(MESSAGES.noAudio);
      const meter = createPeakMeter(AUDIO_RATE);
      const spectrum = createSpectrum();
      let frames = 0;
      for await (const [left, right] of steadySound(new AudioSampleSink(track).samples(0))) {
        meter.add([left, right]);
        spectrum.add(left, right);
        frames += left.length;
        if (frames > (LIMITS.maxSeconds + 1) * AUDIO_RATE)
          throw new ToolError(MESSAGES.tooLong(formatLength(frames / AUDIO_RATE)));
      }
      if (frames === 0) throw new ToolError(MESSAGES.noAudio);
      return { peaks: meter.peaks(), bands: spectrum.rows(), seconds: frames / AUDIO_RATE };
    } catch (caught) {
      known = null;
      if (caught instanceof ToolError) throw caught;
      throw new ToolError(MESSAGES.cannotDecode);
    } finally {
      input.dispose();
    }
  })();
  known = { id, heard };
  return heard;
}

/** Draws all that stands still, and gives what draws the bars of a moment over it. */
async function prepare(scene: Scene): Promise<(seconds: number) => OffscreenCanvas> {
  const { look, size } = scene;
  const heard = await listen(scene.id, scene.audio);
  await loadFont();
  const [still, context] = canvasOf(size.width, size.height);
  const [canvas, moving] = canvasOf(size.width, size.height);
  let image: ImageBitmap | null = null;
  try {
    image = scene.image && (await createImageBitmap(scene.image));
  } catch {
    throw new ToolError(MESSAGES.badImage);
  }
  const layout = layoutScene(size, look, image !== null, (text, pixels) => {
    context.font = textFont(pixels);
    return context.measureText(text).width;
  });
  context.fillStyle = look.background;
  context.fillRect(0, 0, size.width, size.height);
  if (image) {
    const to = layout.card ?? { x: 0, y: 0, ...size };
    const from = coverPart(image, to);
    context.drawImage(
      image,
      from.x,
      from.y,
      from.width,
      from.height,
      to.x,
      to.y,
      to.width,
      to.height,
    );
    image.close();
    if (!layout.card) {
      // Dark enough for white words on any photo.
      context.fillStyle = "rgba(0, 0, 0, 0.5)";
      context.fillRect(0, 0, size.width, size.height);
    }
  }
  context.fillStyle = wordColour(look.background, image !== null && !layout.card);
  context.textAlign = "center";
  const write = (words: Words | null) => {
    if (!words) return;
    context.font = textFont(words.size);
    for (const [index, line] of words.lines.entries())
      context.fillText(line, size.width / 2, words.y + index * words.lineHeight);
  };
  write(layout.title);
  write(layout.artist);

  const most = loudest(heard.peaks);
  return (seconds) => {
    moving.globalAlpha = 1;
    moving.drawImage(still, 0, 0);
    moving.fillStyle = look.colour;
    const bars = barsAt(heard, most, look.wave, layout.wave, seconds);
    for (const faint of [false, true]) {
      moving.globalAlpha = faint ? 0.4 : 1;
      moving.beginPath();
      for (const bar of bars)
        if (bar.faint === faint)
          moving.roundRect(bar.x, bar.y, bar.width, bar.height, bar.width / 2);
      moving.fill();
    }
    return canvas;
  };
}

async function writePictures(
  draw: (seconds: number) => OffscreenCanvas,
  seconds: number,
  target: VideoSampleSource,
  signal: Signal,
  report: (done: number) => void,
) {
  const count = framesIn(seconds);
  for (let index = 0; index < count; index++) {
    signal.throwIfAborted();
    const timestamp = index / FPS;
    const sample = new VideoSample(draw(timestamp), {
      timestamp,
      duration: Math.min(1 / FPS, Math.max(0.001, seconds - timestamp)),
    });
    await target.add(sample);
    sample.close();
    report(index / count);
  }
  target.close();
}

async function writeSound(input: Input, target: AudioSampleSource, signal: Signal) {
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new ToolError(MESSAGES.noAudio);
  let written = 0;
  for await (const [left, right] of steadySound(new AudioSampleSink(track).samples(0))) {
    signal.throwIfAborted();
    const sample = new AudioSample({
      data: planar(left, right),
      format: "f32-planar",
      numberOfChannels: AUDIO_CHANNELS,
      sampleRate: AUDIO_RATE,
      timestamp: written / AUDIO_RATE,
    });
    await target.add(sample);
    sample.close();
    written += left.length;
  }
  target.close();
}

defineWorker<Job, JobResult>(
  async (job, { progress, signal }) => {
    if (job.kind === "probe") return { kind: "probe", probe: await probe(job.file) };
    if (job.kind === "make") progress({ done: 0, total: 1000, stage: "Listening" });
    const draw = await prepare(job);
    const heard = await listen(job.id, job.audio);
    const { seconds } = heard;
    if (job.kind === "frame") {
      const at = livelyMoment(heard, job.share);
      return { kind: "frame", image: draw(at).transferToImageBitmap(), seconds: at };
    }

    signal.throwIfAborted();
    const { offer } = job;
    if (!offer.audio) throw new ToolError(MESSAGES.cannotEncode);
    const output = new Output({
      format:
        offer.container === "mp4"
          ? new Mp4OutputFormat({ fastStart: "in-memory" })
          : new WebMOutputFormat(),
      target: new BufferTarget(),
    });
    const pictures = new VideoSampleSource({
      codec: offer.video as VideoCodec,
      quality: QUALITY_HIGH,
    });
    const sound = new AudioSampleSource({
      codec: offer.audio.codec as AudioCodec,
      quality: QUALITY_HIGH,
    });
    output.addVideoTrack(pictures, { frameRate: FPS });
    output.addAudioTrack(sound);
    const input = fresh(job.audio);
    try {
      await output.start();
      await Promise.all([
        writePictures(draw, seconds, pictures, signal, (done) =>
          progress({
            done: Math.min(999, Math.round(done * 1000)),
            total: 1000,
            stage: "Drawing the video",
          }),
        ),
        writeSound(input, sound, signal),
      ]);
      await output.finalize();
    } catch (caught) {
      await output.cancel().catch(() => {});
      if (signal.aborted || caught instanceof ToolError) throw caught;
      throw new ToolError(MESSAGES.failed);
    } finally {
      input.dispose();
    }

    const buffer = output.target.buffer;
    if (!buffer) throw new ToolError(MESSAGES.failed);
    // Read the new file back, so the page says what is really in it.
    const written = new Input({ source: new BufferSource(buffer), formats: ALL_FORMATS });
    try {
      const track = await written.getPrimaryVideoTrack();
      if (!track) throw new ToolError(MESSAGES.failed);
      progress({ done: 1000, total: 1000, stage: "Done" });
      return {
        kind: "make",
        blob: new Blob([buffer], { type: CONTAINERS[offer.container].mime }),
        durationSeconds: await written.computeDuration(),
        width: track.displayWidth,
        height: track.displayHeight,
      };
    } finally {
      written.dispose();
    }
  },
  { transfer: (result) => (result.kind === "frame" ? [result.image] : []) },
);
