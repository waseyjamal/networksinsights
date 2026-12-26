import { safeFilename } from "@networksinsights/tool-sdk/download";
import {
  baseName,
  formatBytes,
  MAX_PICTURE_BYTES,
  PICTURE_ACCEPT,
} from "@networksinsights/tool-sdk/picture-input";
import {
  Alert,
  Button,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Input,
  openPicture,
  PictureError,
  pictureData,
  Select,
  StatGrid,
  saveFile,
  WorkerJobError,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import {
  checkSettings,
  DEFAULTS,
  lightThrough,
  MESSAGES,
  RANGES,
  type RangeKey,
  type Settings,
  SHAPE_IDS,
  SHAPES,
  type Shape,
  thicknessMap,
} from "./logic";
import type { Job, JobResult } from "./worker";

// The workspace of Photo to Lithophane STL: a photo, the measures of the panel, and a picture of the
// print with a light behind it. worker.ts makes the model when it is asked for.

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

/** More pixels than the finest print has points. */
const MOST_SIDE = 2000;
/** Points across the preview: enough to see it, few enough to redraw while a number is typed. */
const PREVIEW = 400;

interface Photo {
  name: string;
  pixels: ImageData;
}
type Texts = Record<RangeKey, string>;

const FIRST: Texts = {
  width: String(DEFAULTS.width),
  thin: String(DEFAULTS.thin),
  thick: String(DEFAULTS.thick),
  frame: String(DEFAULTS.frame),
  bend: String(DEFAULTS.bend),
  detail: String(DEFAULTS.detail),
  brightness: String(DEFAULTS.brightness),
  contrast: String(DEFAULTS.contrast),
};
const FIELDS: readonly { key: RangeKey; label: string; step: number }[] = [
  { key: "width", label: "Width (mm)", step: 1 },
  { key: "thin", label: "Thinnest part, for white (mm)", step: 0.1 },
  { key: "thick", label: "Thickest part, for black (mm)", step: 0.1 },
  { key: "frame", label: "Frame (mm)", step: 0.5 },
  { key: "bend", label: "Bend (degrees)", step: 5 },
  { key: "detail", label: "Distance between points (mm)", step: 0.05 },
  { key: "brightness", label: "Brightness (-50 to 50)", step: 5 },
  { key: "contrast", label: "Contrast (-50 to 50)", step: 5 },
];

const numberIn = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

export default function ToolUi() {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [shape, setShape] = useState<Shape>(DEFAULTS.shape);
  const [texts, setTexts] = useState<Texts>(FIRST);
  const [mirror, setMirror] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const turn = useRef(0);

  const settings: Settings = {
    shape,
    mirror,
    width: numberIn(texts.width),
    thin: numberIn(texts.thin),
    thick: numberIn(texts.thick),
    frame: numberIn(texts.frame),
    bend: numberIn(texts.bend),
    detail: numberIn(texts.detail),
    brightness: numberIn(texts.brightness),
    contrast: numberIn(texts.contrast),
  };
  const { problems, plan } = checkSettings(settings, photo?.pixels ?? { width: 4, height: 3 });
  const asked = JSON.stringify(settings);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const own = ++turn.current;
    setMessage("");
    try {
      const bitmap = await openPicture(file);
      const pixels = pictureData(bitmap, MOST_SIDE);
      bitmap.close();
      if (own !== turn.current) return;
      setPhoto({ name: file.name, pixels });
      setError("");
    } catch (caught) {
      if (own === turn.current)
        setError(
          caught instanceof PictureError ? `${file.name}: ${caught.message}` : MESSAGES.failed,
        );
    }
  };

  const ready = plan !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` holds every setting
  useEffect(() => {
    const target = canvas.current;
    if (!photo || !ready || !target) return;
    const timer = setTimeout(() => {
      const coarse = Math.max(settings.detail, settings.width / PREVIEW);
      const { plan: small, map } = thicknessMap(photo.pixels, { ...settings, detail: coarse });
      target.width = small.columns;
      target.height = small.rows;
      const pixels = lightThrough(map, settings.thin, settings.thick);
      target.getContext("2d")?.putImageData(new ImageData(pixels, small.columns, small.rows), 0, 0);
      target.setAttribute("data-drawn", asked);
    }, 120);
    return () => clearTimeout(timer);
  }, [photo, asked, ready]);

  const make = async () => {
    if (!photo || !plan) return;
    setBusy(true);
    setMessage("");
    try {
      const { data, width, height } = photo.pixels;
      const made = await client.run({ photo: { data, width, height }, settings });
      const name = safeFilename(`${baseName(photo.name)}-lithophane.stl`, { extension: "stl" });
      saveFile(made.bytes, name, { type: "model/stl" });
      setMessage(`Saved ${name}, ${formatBytes(made.bytes.length)}.`);
    } catch (caught) {
      setError(
        caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.failed,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dropzone
        id="lithophane-photo"
        accept={PICTURE_ACCEPT}
        multiple={false}
        title={photo ? "Choose another photo" : "Drop one photo here"}
        hint={`or click to choose. JPG, PNG or WebP, up to ${formatBytes(MAX_PICTURE_BYTES)}`}
        onFiles={(files) => void choose(files[0])}
      />
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <Select
          id="lithophane-shape"
          label="Shape"
          value={shape}
          onChange={(event) => setShape(event.target.value as Shape)}
        >
          {SHAPE_IDS.map((id) => (
            <option key={id} value={id}>
              {SHAPES[id]}
            </option>
          ))}
        </Select>
        {FIELDS.filter(({ key }) => key !== "bend" || shape === "curved").map(
          ({ key, label, step }) => (
            <Input
              key={key}
              id={`lithophane-${key}`}
              label={key === "width" && shape === "cylinder" ? "Way around (mm)" : label}
              type="number"
              inputMode="decimal"
              min={RANGES[key].min}
              max={RANGES[key].max}
              step={step}
              value={texts[key]}
              error={problems[key]}
              onChange={(event) => setTexts({ ...texts, [key]: event.target.value })}
            />
          ),
        )}
      </div>
      <Checkbox
        label="Mirror the photo, to look at it from the smooth side"
        checked={mirror}
        onChange={(event) => setMirror(event.target.checked)}
      />
      {photo && problems.whole && <Alert tone="warning">{problems.whole}</Alert>}
      {photo && plan && (
        <>
          <figure className="grid justify-items-center gap-2">
            <canvas
              ref={canvas}
              role="img"
              aria-label="The print with a light behind it"
              className="h-auto max-h-120 w-auto max-w-full rounded-lg border border-border"
            />
            <figcaption className="text-sm text-fg-muted">
              About how it looks with a light behind it
              {shape === "flat" ? "." : ", rolled out flat."}
            </figcaption>
          </figure>
          <StatGrid
            items={[
              {
                id: "size",
                label: "Size (mm)",
                value: `${plan.size.x.toFixed(1)} × ${plan.size.y.toFixed(1)} × ${plan.size.z.toFixed(1)}`,
              },
              { id: "triangles", label: "Triangles", value: plan.triangles.toLocaleString("en") },
              { id: "file", label: "File size", value: formatBytes(plan.bytes) },
            ]}
          />
        </>
      )}
      <div className="ni-workspace__actions">
        <Button
          variant="primary"
          loading={busy}
          disabled={!photo || !plan}
          onClick={() => void make()}
        >
          Save STL
        </Button>
      </div>
      <p className="text-sm" role="status">
        {message}
      </p>
    </>
  );
}
