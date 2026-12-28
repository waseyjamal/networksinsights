import {
  type BackdropChoice,
  backdropFor,
  FIRST_CHOICE,
  paintBackdrop,
  pictureStops,
} from "@networksinsights/tool-sdk/backdrop";
import { smallerNote } from "@networksinsights/tool-sdk/picture-facts";
import {
  formatBytes,
  MAX_PICTURE_BYTES,
  PICTURE_ACCEPT,
} from "@networksinsights/tool-sdk/picture-input";
import {
  Alert,
  BackdropFields,
  Button,
  Dropzone,
  openPicture,
  PictureError,
  pictureData,
  Select,
  saveFile,
} from "@ui";
import { useEffect, useRef, useState } from "react";
import { FORMAT_IDS, FORMATS, type Format, MESSAGES, outputName, planFor, QUALITY } from "./logic";

// The workspace of Screenshot Beautifier: one screenshot, dropped, chosen or pasted, drawn on its
// background on a canvas that is also what gets saved. Nothing leaves the page.

interface Shot {
  name: string;
  bitmap: ImageBitmap;
  /** Two colours of the picture, for its own background. */
  own: string[];
  /** What to say when the browser opened the photo smaller than its file (ADR 0103). */
  note: string | null;
}

const toBlob = (canvas: HTMLCanvasElement, format: Format) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("no picture"))),
      FORMATS[format].mime,
      QUALITY,
    ),
  );

export default function ToolUi() {
  const [shot, setShot] = useState<Shot | null>(null);
  const [choice, setChoice] = useState<BackdropChoice>(FIRST_CHOICE);
  const [format, setFormat] = useState<Format>("png");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const open = useRef<ImageBitmap | null>(null);
  const turn = useRef(0);

  const choose = async (file: File | undefined, pasted = false) => {
    if (!file) return;
    turn.current++;
    const own = turn.current;
    setMessage("");
    try {
      const bitmap = await openPicture(file);
      const note = await smallerNote(file, bitmap);
      // A file chosen meanwhile wins over one that took longer to open.
      if (own !== turn.current) return bitmap.close();
      open.current?.close();
      open.current = bitmap;
      setError("");
      setShot({
        name: pasted ? "screenshot.png" : file.name,
        bitmap,
        own: pictureStops(pictureData(bitmap, 48).data),
        note,
      });
    } catch (caught) {
      if (own !== turn.current) return;
      setError(
        caught instanceof PictureError ? `${file.name}: ${caught.message}` : MESSAGES.failed,
      );
    }
  };
  const latest = useRef(choose);
  latest.current = choose;

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      const picture = files.find((file) => file.type.startsWith("image/"));
      if (picture) {
        event.preventDefault();
        void latest.current(picture, true);
      } else if (files.length > 0) setMessage(MESSAGES.noPicture);
    };
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("paste", paste);
      open.current?.close();
      open.current = null;
    };
  }, []);

  const plan = shot && planFor(shot.bitmap, choice);

  useEffect(() => {
    const target = canvas.current;
    if (!shot || !target) return;
    // Once for each frame, however fast the choices change.
    const frame = requestAnimationFrame(() => {
      const { layout, scale, width, height } = planFor(shot.bitmap, choice);
      target.width = width;
      target.height = height;
      const context = target.getContext("2d");
      if (!context) return;
      if (format === "jpg") {
        // A JPG has no see-through parts.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
      }
      context.scale(scale, scale);
      context.imageSmoothingQuality = "high";
      paintBackdrop(
        context,
        layout,
        backdropFor(choice, shot.own),
        { scale, family: "system-ui, sans-serif", behind: null },
        ({ x, y, width: wide, height: high }) => context.drawImage(shot.bitmap, x, y, wide, high),
      );
      target.setAttribute("data-drawn", JSON.stringify([shot.name, choice, format]));
    });
    return () => cancelAnimationFrame(frame);
  }, [shot, choice, format]);

  const save = async () => {
    if (!shot || !canvas.current) return;
    try {
      const blob = await toBlob(canvas.current, format);
      // A browser that cannot write the kind asked for gives a PNG.
      const written = blob.type === FORMATS[format].mime ? format : "png";
      const { filename } = saveFile(blob, outputName(shot.name, written), { type: blob.type });
      setMessage(
        written === format
          ? `Saved ${filename}, ${formatBytes(blob.size)}.`
          : `${MESSAGES.noWebp} ${formatBytes(blob.size)}.`,
      );
    } catch {
      setMessage(MESSAGES.failed);
    }
  };
  const copy = async () => {
    const target = canvas.current;
    if (!target) return;
    try {
      // Safari wants the promise itself, made while the click is handled.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": toBlob(target, "png") })]);
      setMessage(MESSAGES.copied);
    } catch {
      setMessage(MESSAGES.notCopied);
    }
  };

  return (
    <>
      <Dropzone
        id="screenshot-file"
        accept={PICTURE_ACCEPT}
        multiple={false}
        title="Drop a screenshot here, or paste it"
        hint={`or click to choose. JPG, PNG or WebP, up to ${formatBytes(MAX_PICTURE_BYTES)}`}
        onFiles={(files) => void choose(files[0])}
      />
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      {shot && plan && (
        <>
          <canvas
            ref={canvas}
            role="img"
            aria-label={`${shot.name} on its background`}
            className="h-auto max-h-160 w-auto max-w-full justify-self-center rounded-lg border border-border"
          />
          <p className="text-sm">
            {plan.width} × {plan.height} pixels
            {plan.scale < 1 && ", made smaller so that every browser can save it"}
          </p>
          {shot.note && (
            <Alert tone="info" title="Smaller than your photo">
              {shot.note}
            </Alert>
          )}
        </>
      )}
      <BackdropFields id="screenshot" value={choice} onChange={setChoice} fromPicture />
      {shot && (
        <div className="flex flex-wrap items-end gap-3">
          <Select
            id="screenshot-format"
            label="Save as"
            value={format}
            onChange={(event) => setFormat(event.target.value as Format)}
          >
            {FORMAT_IDS.map((id) => (
              <option key={id} value={id}>
                {FORMATS[id].label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => void save()}>
            Save picture
          </Button>
          <Button onClick={() => void copy()}>Copy picture</Button>
        </div>
      )}
      <p className="text-sm" role="status">
        {message}
      </p>
    </>
  );
}
