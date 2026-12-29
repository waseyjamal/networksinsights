import { CAMERA_MESSAGES, cameraProblem } from "@networksinsights/tool-sdk/camera";
import { PICTURE_ACCEPT } from "@networksinsights/tool-sdk/picture-input";
import {
  Alert,
  Button,
  Dropzone,
  openPicture,
  PictureError,
  pictureData,
  Select,
  useScreenOn,
} from "@ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Pixels, READ_SIDE, type ReadSheet, type Spot } from "./logic";

// Sheets from the camera or from photos. The camera starts only when Start camera is pressed; each
// picture goes to the worker and is forgotten, and nothing leaves the page. A sheet counts when two
// pictures of it read the same, which the worker decides (live.ts).

/** Reads a picture: where a sheet was seen, and the sheet when it counts. */
export type ReadPicture = (
  image: Pixels,
  from: "photo" | "camera",
  fresh: boolean,
) => Promise<{ corners: Spot[] | null; sheet: ReadSheet | null }>;

export interface CaptureProps {
  id: string;
  read: ReadPicture;
  /** Takes a sheet, and says what became of it. */
  onSheet: (sheet: ReadSheet) => string;
  /** The camera waits while the teacher is asked something. */
  waits?: boolean;
  /** Only the first photo is used. */
  single?: boolean;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function Capture({ id, read, onSheet, waits = false, single = false }: CaptureProps) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  /** Counts up with every start and stop, so that an old loop ends. */
  const run = useRef(0);
  const [phase, setPhase] = useState<"idle" | "starting" | "live">("idle");
  const [problem, setProblem] = useState("");
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [seen, setSeen] = useState<{ corners: Spot[]; width: number; height: number } | null>(null);
  const [said, setSaid] = useState("");
  const [photos, setPhotos] = useState<{ done: number; all: number; failed: string[] } | null>(
    null,
  );
  useScreenOn(phase === "live");

  const latest = useRef({ onSheet, waits });
  latest.current = { onSheet, waits };

  const release = useCallback(() => {
    run.current += 1;
    for (const track of stream.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  useEffect(() => {
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [release]);

  const stop = () => {
    release();
    setPhase("idle");
    setSeen(null);
  };
  const fail = (message: string) => {
    stop();
    setProblem(message);
  };

  const watch = async (element: HTMLVideoElement, mine: number) => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    let fresh = true;
    while (run.current === mine && context) {
      const { videoWidth, videoHeight } = element;
      if (latest.current.waits || videoWidth === 0 || document.hidden) {
        await pause(200);
        continue;
      }
      const scale = Math.min(1, READ_SIDE.camera / Math.max(videoWidth, videoHeight));
      const width = Math.round(videoWidth * scale);
      const height = Math.round(videoHeight * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.drawImage(element, 0, 0, width, height);
      try {
        const image = context.getImageData(0, 0, width, height) as Pixels;
        const { corners, sheet } = await read(image, "camera", fresh);
        fresh = false;
        if (run.current !== mine) return;
        setSeen(corners && { corners, width, height });
        if (sheet) setSaid(latest.current.onSheet(sheet));
      } catch {
        if (run.current === mine) fail("The picture could not be read. Start the camera again.");
        return;
      }
      await pause(40);
    }
  };

  const start = async (deviceId: string) => {
    release();
    const mine = run.current;
    setProblem("");
    setSaid("");
    if (!navigator.mediaDevices?.getUserMedia) {
      fail(CAMERA_MESSAGES.notSupported);
      return;
    }
    setPhase("starting");
    let opened: MediaStream;
    try {
      opened = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          ...(deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: "environment" } }),
        },
      });
    } catch (caught) {
      fail(CAMERA_MESSAGES[cameraProblem(caught instanceof DOMException ? caught.name : "")]);
      return;
    }
    const element = video.current;
    const track = opened.getVideoTracks()[0];
    if (!element || !track || run.current !== mine) {
      for (const one of opened.getTracks()) one.stop();
      return;
    }
    stream.current = opened;
    track.onended = () => fail(CAMERA_MESSAGES.ended);
    element.srcObject = opened;
    await element.play().catch(() => {
      // A muted, inline video may play; a refusal still leaves the picture.
    });
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (run.current !== mine) return;
    setCameras(
      devices
        .filter((device) => device.kind === "videoinput" && device.deviceId !== "")
        .map((device, index) => ({
          id: device.deviceId,
          label: device.label || `Camera ${index + 1}`,
        })),
    );
    setCameraId(track.getSettings().deviceId ?? "");
    setPhase("live");
    void watch(element, mine);
  };

  const openPhotos = async (files: File[]) => {
    stop();
    setProblem("");
    setSaid("");
    const mine = run.current;
    const list = single ? files.slice(0, 1) : files;
    const failed: string[] = [];
    for (const [index, file] of list.entries()) {
      setPhotos({ done: index, all: list.length, failed: [...failed] });
      try {
        const bitmap = await openPicture(file);
        const image = pictureData(bitmap, READ_SIDE.photo) as Pixels;
        bitmap.close();
        const { sheet } = await read(image, "photo", true);
        if (run.current !== mine) return;
        if (sheet) setSaid(latest.current.onSheet(sheet));
        else
          failed.push(`${file.name}: no whole answer sheet was found. All four corners must show.`);
      } catch (caught) {
        if (run.current !== mine) return;
        failed.push(
          `${file.name}: ${caught instanceof PictureError ? caught.message : "it could not be read."}`,
        );
      }
    }
    setPhotos({ done: list.length, all: list.length, failed });
  };
  const working = photos !== null && photos.done < photos.all;

  return (
    <div className="grid gap-4" id={id}>
      <div className="flex flex-wrap items-end gap-3">
        {phase === "idle" ? (
          <Button
            variant="primary"
            disabled={working}
            onClick={() => {
              setPhotos(null);
              void start(cameraId);
            }}
          >
            Start camera
          </Button>
        ) : (
          <Button onClick={stop}>Stop camera</Button>
        )}
        {phase === "live" && cameras.length > 1 && (
          <Select
            id={`${id}-camera`}
            label="Camera"
            value={cameraId}
            onChange={(event) => void start(event.target.value)}
          >
            {cameras.map((camera) => (
              <option key={camera.id} value={camera.id}>
                {camera.label}
              </option>
            ))}
          </Select>
        )}
      </div>
      {problem !== "" && <Alert tone="danger">{problem}</Alert>}
      <div
        className="relative mx-auto w-full max-w-md overflow-hidden rounded-lg bg-surface-raised"
        hidden={phase === "idle"}
      >
        <video
          ref={video}
          muted
          playsInline
          className="block max-h-[70vh] w-full object-contain"
          aria-label="What the camera sees"
        />
        {seen && phase === "live" && (
          <svg
            viewBox={`0 0 ${seen.width} ${seen.height}`}
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
            data-found="true"
          >
            <polygon
              points={seen.corners.map(({ x, y }) => `${x},${y}`).join(" ")}
              fill="none"
              stroke="#22c55e"
              strokeWidth={seen.width / 90}
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
      {phase === "live" && (
        <p className="text-sm text-fg-muted">
          {waits
            ? "The camera waits for your answer."
            : seen
              ? "Sheet found. Hold still."
              : "Hold the phone above the sheet so that all four black corners show."}
        </p>
      )}
      <p className="min-h-6 font-medium" role="status" id={`${id}-said`}>
        {working ? `Reading photo ${photos.done + 1} of ${photos.all}` : said}
      </p>
      <Dropzone
        id={`${id}-photos`}
        multiple={!single}
        accept={PICTURE_ACCEPT}
        disabled={working}
        title={single ? "Or choose a photo of the sheet" : "Or choose photos of the sheets"}
        hint="JPG, PNG or WebP, one sheet in each photo"
        onFiles={(files) => void openPhotos(files)}
      />
      {photos && photos.failed.length > 0 && (
        <Alert tone="warning" id={`${id}-failed`}>
          {photos.failed.map((line) => (
            <span className="block break-words" key={line}>
              {line}
            </span>
          ))}
        </Alert>
      )}
    </div>
  );
}
