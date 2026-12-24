import {
  CONTAINERS,
  type Container,
  formatBytes,
  formatLength,
  type Offer,
  offersFor,
  videoName,
} from "@networksinsights/tool-sdk/video";
import {
  Alert,
  Button,
  browserEncoders,
  Checkbox,
  createWorkerClient,
  Dropzone,
  decodesSound,
  FileResult,
  FileResultList,
  Input,
  Progress,
  Select,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkAudio,
  checkImage,
  checkWords,
  type Job,
  type JobResult,
  LIMITS,
  type Look,
  MESSAGES,
  MOMENTS,
  type PicturePlace,
  type Probe,
  previewSize,
  type Quality,
  SHAPE_IDS,
  SHAPES,
  type Shape,
  sizeFor,
  type Wave,
} from "./logic";

// The workspace of Audio to Video with Waveform. worker.ts reads the recording and draws; the page
// asks the browser what it can write at the chosen size and offers only that. The preview is one
// moment of the video, drawn by the very code that draws the rest. Mediabunny loads with the
// worker (ADR 0061).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const WAVE_LABELS: Record<Wave, string> = {
  bars: "Bouncing bars",
  wave: "Moving waveform",
  fill: "Whole waveform that fills up",
};
const PICTURE_LABELS: Record<PicturePlace, string> = {
  card: "As a square above the title",
  behind: "Behind everything, darkened",
};

interface Source {
  id: number;
  file: File;
  probe: Probe;
}

interface Result {
  blob: Blob;
  name: string;
  meta: string;
  container: Container;
}

const failure = (caught: unknown, fallback: string) =>
  caught instanceof WorkerJobError && caught.expected ? caught.message : fallback;

export default function ToolUi() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [fileError, setFileError] = useState("");
  const [image, setImage] = useState<{ blob: Blob; name: string } | null>(null);
  const [imageError, setImageError] = useState("");
  const [useImage, setUseImage] = useState(true);
  const [look, setLook] = useState<Look>({
    wave: "bars",
    title: "",
    artist: "",
    picture: "card",
    colour: "#f59e0b",
    background: "#14142b",
  });
  const [shape, setShape] = useState<Shape>("wide");
  const [quality, setQuality] = useState<Quality>("full");
  const [offers, setOffers] = useState<{ key: string; list: Offer[] } | null>(null);
  const [container, setContainer] = useState<Container>("mp4");
  const [moment, setMoment] = useState(1);
  const [shownAt, setShownAt] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const job = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const latest = useRef(0);

  useEffect(() => () => job.current?.abort(), []);

  const { width, height } = sizeFor(shape, quality);
  const key = `${width} ${height}`;
  // What the browser can write depends on the size, so it is asked again for each one.
  useEffect(() => {
    let current = true;
    const [w = 0, h = 0] = key.split(" ").map(Number);
    if (!source) return;
    void browserEncoders(w, h).then((encoders) => {
      if (!current) return;
      const codecs = { decodesVideo: true, decodesAudio: true, ...encoders };
      setOffers({ key, list: offersFor(codecs, "unknown", false) });
    });
    return () => {
      current = false;
    };
  }, [source, key]);

  const known = offers?.key === key ? offers.list : null;
  const offer = known?.find((one) => one.container === container) ?? known?.[0];
  const wordsError = checkWords(look.title, look.artist);
  const shownImage = useImage ? (image?.blob ?? null) : null;
  const working = progress !== null;

  useEffect(() => {
    if (!source || working || wordsError) return;
    const turn = ++latest.current;
    const size = previewSize({ width, height });
    // A short wait, so a title is not drawn once for every letter typed.
    const timer = setTimeout(async () => {
      try {
        const answer = await client.run({
          kind: "frame",
          share: MOMENTS[moment] ?? 0.5,
          id: source.id,
          audio: source.file,
          image: shownImage,
          look,
          size,
        });
        if (answer.kind !== "frame") return;
        const element = canvas.current;
        if (turn === latest.current && element) {
          element.width = size.width;
          element.height = size.height;
          element.getContext("2d")?.drawImage(answer.image, 0, 0);
          element.setAttribute(
            "data-drawn",
            JSON.stringify([width, height, shownImage !== null, look]),
          );
          setPreviewError("");
          setShownAt(answer.seconds);
        }
        answer.image.close();
      } catch (caught) {
        if (turn === latest.current) setPreviewError(failure(caught, "No preview could be made."));
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [source, working, wordsError, width, height, shownImage, look, moment]);

  const changed = () => {
    setResult(null);
    setError("");
  };
  const change = (part: Partial<Look>) => {
    changed();
    setLook((now) => ({ ...now, ...part }));
  };

  const openAudio = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    job.current?.abort();
    changed();
    setProgress(null);
    setSource(null);
    setShownAt(null);
    setPreviewError("");
    const refused = checkAudio(file);
    if (refused) {
      setFileError(`${file.name}: ${refused}`);
      return;
    }
    setFileError("");
    const id = nextId.current++;
    try {
      const answer = await client.run({ kind: "probe", file });
      if (answer.kind !== "probe" || id !== nextId.current - 1) return;
      const { probe } = answer;
      if (probe.durationSeconds > LIMITS.maxSeconds) {
        setFileError(
          `${file.name}: ${MESSAGES.tooLong(formatLength(Math.ceil(probe.durationSeconds)))}`,
        );
        return;
      }
      if (!(await decodesSound(probe.codec, probe.config))) {
        setFileError(`${file.name}: ${MESSAGES.cannotDecode}`);
        return;
      }
      setSource({ id, file, probe });
      // The file's own title, artist and cover, where the visitor has not chosen their own.
      setLook((now) => ({
        ...now,
        title:
          now.title || probe.title || file.name.replace(/\.[^.]+$/, "").slice(0, LIMITS.maxTitle),
        artist: now.artist || probe.artist,
      }));
      if (probe.cover && !image) setImage({ blob: probe.cover, name: "Cover from the recording" });
    } catch (caught) {
      setFileError(`${file.name}: ${failure(caught, MESSAGES.unreadable)}`);
    }
  };

  const openImage = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    changed();
    const refused = checkImage(file);
    if (refused) {
      setImageError(`${file.name}: ${refused}`);
      return;
    }
    try {
      (await createImageBitmap(file)).close();
    } catch {
      setImageError(`${file.name}: ${MESSAGES.badImage}`);
      return;
    }
    setImageError("");
    setUseImage(true);
    setImage({ blob: file, name: file.name });
  };

  const ready = source !== null && offer && !wordsError;
  const make = async () => {
    if (!ready || !source || !offer) return;
    changed();
    const controller = new AbortController();
    job.current = controller;
    setProgress({ value: 0, stage: "Starting" });
    try {
      const answer = await client.run(
        {
          kind: "make",
          id: source.id,
          audio: source.file,
          image: shownImage,
          look,
          size: { width, height },
          offer,
        },
        {
          signal: controller.signal,
          onProgress: ({ done, total, stage }) =>
            setProgress({ value: Math.round((done / total) * 100), stage: stage ?? "Working" }),
        },
      );
      if (answer.kind !== "make") return;
      setResult({
        blob: answer.blob,
        name: videoName(source.file.name, "video", offer.container),
        meta: `${answer.width} × ${answer.height}, ${formatLength(answer.durationSeconds)}, ${formatBytes(answer.blob.size)}`,
        container: offer.container,
      });
    } catch (caught) {
      if (!controller.signal.aborted) setError(failure(caught, MESSAGES.failed));
    } finally {
      if (job.current === controller) setProgress(null);
    }
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Dropzone
          id="audio-to-video-file"
          accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.weba"
          multiple={false}
          title="1. Drop a recording here"
          hint={`MP3, WAV, M4A, OGG or FLAC, up to ${formatBytes(LIMITS.maxInputBytes)} and ${LIMITS.maxSeconds / 60} minutes`}
          onFiles={(files) => void openAudio(files)}
        />
        <Dropzone
          id="audio-to-video-image"
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp"
          multiple={false}
          title="2. Add a picture, if you like"
          hint={`JPG, PNG or WebP, up to ${formatBytes(LIMITS.maxImageBytes)}`}
          onFiles={(files) => void openImage(files)}
        />
      </div>
      {fileError && (
        <Alert tone="warning" title="This recording was not opened">
          {fileError}
        </Alert>
      )}
      {imageError && (
        <Alert tone="warning" title="This picture was not opened">
          {imageError}
        </Alert>
      )}
      {source && (
        <p className="text-sm text-fg-muted" id="audio-to-video-facts">
          {`${source.file.name}: ${formatLength(source.probe.durationSeconds)}, ${formatBytes(source.file.size)}`}
        </p>
      )}
      {image && (
        <Checkbox
          id="audio-to-video-use-image"
          label={`Show the picture: ${image.name}`}
          checked={useImage}
          onChange={(event) => {
            changed();
            setUseImage(event.target.checked);
          }}
        />
      )}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Input
          id="audio-to-video-name"
          label="Title"
          hint="Leave it empty for none"
          autoComplete="off"
          maxLength={LIMITS.maxTitle}
          value={look.title}
          error={wordsError ?? undefined}
          onChange={(event) => change({ title: event.target.value })}
        />
        <Input
          id="audio-to-video-artist"
          label="Second line"
          hint="An artist, a show or a date"
          autoComplete="off"
          maxLength={LIMITS.maxTitle}
          value={look.artist}
          onChange={(event) => change({ artist: event.target.value })}
        />
        <Select
          id="audio-to-video-wave"
          label="Waveform"
          value={look.wave}
          onChange={(event) => change({ wave: event.target.value as Wave })}
        >
          {(Object.keys(WAVE_LABELS) as Wave[]).map((one) => (
            <option key={one} value={one}>
              {WAVE_LABELS[one]}
            </option>
          ))}
        </Select>
        {shownImage && (
          <Select
            id="audio-to-video-picture"
            label="Where the picture goes"
            value={look.picture}
            onChange={(event) => change({ picture: event.target.value as PicturePlace })}
          >
            {(Object.keys(PICTURE_LABELS) as PicturePlace[]).map((one) => (
              <option key={one} value={one}>
                {PICTURE_LABELS[one]}
              </option>
            ))}
          </Select>
        )}
        <Select
          id="audio-to-video-shape"
          label="Shape"
          value={shape}
          onChange={(event) => {
            changed();
            setShape(event.target.value as Shape);
          }}
        >
          {SHAPE_IDS.map((one) => (
            <option key={one} value={one}>
              {SHAPES[one].label}
            </option>
          ))}
        </Select>
        <Select
          id="audio-to-video-quality"
          label="Resolution"
          value={quality}
          onChange={(event) => {
            changed();
            setQuality(event.target.value as Quality);
          }}
        >
          <option value="full">1080p</option>
          <option value="light">720p: quicker, and a smaller file</option>
        </Select>
        <Input
          id="audio-to-video-colour"
          type="color"
          label="Waveform colour"
          className="h-12 w-full cursor-pointer"
          value={look.colour}
          onChange={(event) => change({ colour: event.target.value })}
        />
        <Input
          id="audio-to-video-background"
          type="color"
          label="Background colour"
          className="h-12 w-full cursor-pointer"
          value={look.background}
          onChange={(event) => change({ background: event.target.value })}
        />
        {known && known.length > 0 && offer && (
          <Select
            id="audio-to-video-container"
            label="New file"
            value={offer.container}
            onChange={(event) => {
              changed();
              setContainer(event.target.value as Container);
            }}
          >
            {known.map((one) => (
              <option key={one.container} value={one.container}>
                {CONTAINERS[one.container].extension.toUpperCase()}
              </option>
            ))}
          </Select>
        )}
      </div>

      {source && known?.length === 0 && (
        <Alert tone="warning" title="No video can be made here">
          <span id="audio-to-video-problem">{MESSAGES.cannotEncode}</span>
        </Alert>
      )}
      {source && (
        <figure className="grid justify-items-center gap-2">
          <canvas
            ref={canvas}
            id="audio-to-video-preview"
            className="max-h-96 w-auto max-w-full rounded-xl border border-border"
            aria-label="One moment of the video that will be made"
          />
          <figcaption className="flex flex-wrap items-center justify-center gap-3 text-sm text-fg-muted">
            {shownAt !== null && <span>{`The video at ${formatLength(shownAt)}`}</span>}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMoment((moment + 1) % MOMENTS.length)}
            >
              Another moment
            </Button>
          </figcaption>
        </figure>
      )}
      {previewError && <p className="text-sm text-danger-text">{previewError}</p>}

      <div className="ni-workspace__actions">
        <Button variant="primary" loading={working} disabled={!ready} onClick={() => void make()}>
          Make the video
        </Button>
        {working && (
          <Button
            variant="ghost"
            onClick={() => {
              job.current?.abort();
              setProgress(null);
            }}
          >
            Cancel
          </Button>
        )}
      </div>
      {progress && (
        <div className="grid gap-2">
          <Progress value={progress.value} label="Making the video" />
          <p className="text-sm text-fg-muted">{progress.stage}</p>
        </div>
      )}
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}

      {result && (
        <FileResultList label="Video from your recording">
          <FileResult
            name={result.name}
            meta={result.meta}
            state="done"
            icon="video-audio"
            actions={
              <Button
                size="sm"
                aria-label={`Download ${result.name}`}
                onClick={() =>
                  saveFile(result.blob, result.name, { type: CONTAINERS[result.container].mime })
                }
              >
                Download
              </Button>
            }
          />
        </FileResultList>
      )}
    </>
  );
}
