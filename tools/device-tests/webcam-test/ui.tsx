import { Alert, Button, Select, StatGrid, Switch, saveFile } from "@ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  addSample,
  aspectRatio,
  bestMode,
  cameraName,
  constraintsFor,
  type FrameSample,
  facingText,
  fpsText,
  framesPerSecond,
  MESSAGES,
  megapixels,
  mirrorsAtFirst,
  type Problem,
  problemOf,
  RESOLUTIONS,
  type Resolution,
  resolutionText,
  snapshotName,
  statedFps,
} from "./logic";

// The workspace of Webcam Test. Nothing happens until the visitor presses Start camera; then the
// browser asks them. The picture is shown in a <video> on this page and never leaves it: nothing is
// recorded or sent, and a snapshot exists only when they save one. The frame rate is measured from
// the frames the browser really presented (requestVideoFrameCallback), not taken from the camera's
// claim. The camera stops on Stop, on leaving the page, and when the workspace closes.

type Phase = "idle" | "starting" | "live" | "error";

interface Camera {
  id: string;
  label: string;
}

interface Facts {
  name: string;
  width: number;
  height: number;
  stated: string;
  best: string;
  facing: string;
}

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: { presentedFrames: number }) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const EMPTY: Facts = { name: "", width: 0, height: 0, stated: "", best: "", facing: "" };

export default function ToolUi() {
  const video = useRef<FrameVideo>(null);
  const stream = useRef<MediaStream | null>(null);
  const samples = useRef<FrameSample[]>([]);
  const frameHandle = useRef(0);
  const timer = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [resolution, setResolution] = useState<Resolution>("best");
  const [back, setBack] = useState(false);
  // The visitor's own choice, which another camera starts anew.
  const [mirrorChoice, setMirrorChoice] = useState<boolean | null>(null);
  const mirror = mirrorChoice ?? !back;
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [facts, setFacts] = useState<Facts>(EMPTY);
  const [fps, setFps] = useState<number | null>(null);
  const [measured, setMeasured] = useState(true);
  const [saved, setSaved] = useState("");

  const release = useCallback(() => {
    const element = video.current;
    if (frameHandle.current && element?.cancelVideoFrameCallback) {
      element.cancelVideoFrameCallback(frameHandle.current);
    }
    frameHandle.current = 0;
    window.clearInterval(timer.current);
    for (const track of stream.current?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    stream.current = null;
    if (element) element.srcObject = null;
    samples.current = [];
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [release]);

  const fail = (reason: Problem) => {
    release();
    setProblem(reason);
    setPhase("error");
  };

  const listCameras = async (track: MediaStreamTrack) => {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const found = devices
      .filter((device) => device.kind === "videoinput")
      .map((device, index) => ({ id: device.deviceId, label: cameraName(device.label, index) }));
    setCameras(found);
    const id = track.getSettings().deviceId ?? "";
    setCameraId(id);
    return found.find((camera) => camera.id === id)?.label ?? cameraName(track.label, 0);
  };

  const watch = (element: FrameVideo, track: MediaStreamTrack, name: string) => {
    const capabilities = (
      track as MediaStreamTrack & {
        getCapabilities?: () => {
          width?: { max?: number };
          height?: { max?: number };
          frameRate?: { max?: number };
        };
      }
    ).getCapabilities?.();
    const best = bestMode({
      width: capabilities?.width?.max ?? null,
      height: capabilities?.height?.max ?? null,
      frameRate: capabilities?.frameRate?.max ?? null,
    });
    const canMeasure = typeof element.requestVideoFrameCallback === "function";
    setMeasured(canMeasure);
    if (canMeasure) {
      const onFrame = (now: number, metadata: { presentedFrames: number }) => {
        samples.current = addSample(samples.current, {
          time: now,
          frames: metadata.presentedFrames,
        });
        frameHandle.current = element.requestVideoFrameCallback?.(onFrame) ?? 0;
      };
      frameHandle.current = element.requestVideoFrameCallback?.(onFrame) ?? 0;
    }
    const read = () => {
      const settings = track.getSettings();
      setFacts({
        name,
        width: element.videoWidth,
        height: element.videoHeight,
        stated: statedFps(settings.frameRate ?? null),
        best,
        facing: facingText(settings.facingMode ?? ""),
      });
      setFps(canMeasure ? framesPerSecond(samples.current) : null);
    };
    read();
    timer.current = window.setInterval(read, 500);
  };

  const start = async (deviceId: string, size: Resolution) => {
    release();
    setProblem(null);
    setSaved("");
    setFacts(EMPTY);
    setFps(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      fail("notSupported");
      return;
    }
    setPhase("starting");
    let opened: MediaStream;
    try {
      opened = await navigator.mediaDevices.getUserMedia(constraintsFor(size, deviceId));
    } catch (caught) {
      fail(problemOf(caught instanceof DOMException ? caught.name : ""));
      return;
    }
    const element = video.current;
    const track = opened.getVideoTracks()[0];
    if (!element || !track) {
      for (const one of opened.getTracks()) one.stop();
      fail("failed");
      return;
    }
    stream.current = opened;
    setBack(!mirrorsAtFirst(track.getSettings().facingMode));
    track.onended = () => fail("ended");
    element.srcObject = opened;
    try {
      await element.play();
    } catch {
      // Autoplay of a muted, inline video is allowed; a refusal here still leaves the picture.
    }
    const name = await listCameras(track).catch(() => cameraName(track.label, 0));
    watch(element, track, name);
    setPhase("live");
  };

  const stop = () => {
    release();
    setPhase("idle");
    setFacts(EMPTY);
    setFps(null);
  };

  const snapshot = () => {
    const element = video.current;
    if (!element || element.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (mirror) {
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
    }
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const { filename } = saveFile(blob, snapshotName(new Date()), { type: "image/png" });
      setSaved(`Saved ${filename}, ${canvas.width} × ${canvas.height} pixels.`);
    }, "image/png");
  };

  const live = phase === "live";
  const stats = [
    { id: "camera", label: "Camera", value: facts.name || "…" },
    { id: "resolution", label: "Resolution", value: resolutionText(facts.width, facts.height) },
    {
      id: "aspect",
      label: "Aspect ratio",
      value: aspectRatio(facts.width, facts.height) || "…",
    },
    {
      id: "megapixels",
      label: "Megapixels",
      value: facts.width ? megapixels(facts.width, facts.height) : "…",
    },
    measured
      ? { id: "fps", label: "Frame rate, measured", value: fpsText(fps) }
      : {
          id: "fps",
          label: "Frame rate, as the camera says",
          value: facts.stated || "Not reported",
        },
    ...(measured && facts.stated
      ? [{ id: "stated", label: "Frame rate, as the camera says", value: facts.stated }]
      : []),
    ...(facts.best ? [{ id: "best", label: "Largest mode it offers", value: facts.best }] : []),
    ...(facts.facing ? [{ id: "facing", label: "Facing", value: facts.facing }] : []),
  ];

  return (
    <div id="webcam-test-workspace" data-state={phase} className="grid gap-4">
      {phase === "idle" && (
        <Alert tone="info" title="Nothing is recorded or sent">
          Your browser asks before the camera turns on. The picture stays on this page, and the
          camera turns off when you press Stop camera or leave the page.
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          id="webcam-test-resolution"
          label="Picture size to ask for"
          hint="The camera delivers the nearest size it can."
          value={resolution}
          onChange={(event) => {
            const size = event.target.value as Resolution;
            setResolution(size);
            if (live) void start(cameraId, size);
          }}
        >
          {Object.entries(RESOLUTIONS).map(([value, option]) => (
            <option key={value} value={value}>
              {option.label}
            </option>
          ))}
        </Select>
        {cameras.length > 1 && (
          <Select
            id="webcam-test-camera"
            label="Camera"
            value={cameraId}
            onChange={(event) => {
              setMirrorChoice(null);
              void start(event.target.value, resolution);
            }}
          >
            {cameras.map((camera) => (
              <option key={camera.id} value={camera.id}>
                {camera.label}
              </option>
            ))}
          </Select>
        )}
      </div>

      <Switch
        id="webcam-test-mirror"
        label="Mirror the picture, as in a video call"
        checked={mirror}
        onChange={(event) => setMirrorChoice(event.target.checked)}
      />

      <div className="ni-workspace__actions">
        {live || phase === "starting" ? (
          <>
            <Button id="webcam-test-stop" onClick={stop}>
              Stop camera
            </Button>
            <Button id="webcam-test-snapshot" variant="primary" disabled={!live} onClick={snapshot}>
              Save a snapshot
            </Button>
          </>
        ) : (
          <Button
            id="webcam-test-start"
            variant="primary"
            onClick={() => void start(cameraId, resolution)}
          >
            {phase === "error" ? "Try again" : "Start camera"}
          </Button>
        )}
      </div>

      {phase === "starting" && (
        <p className="text-sm text-fg-muted" role="status">
          Waiting for the camera. If your browser asks, choose Allow.
        </p>
      )}

      {problem && (
        <Alert tone="warning" title="The camera is not on" id="webcam-test-problem">
          {MESSAGES[problem]}
        </Alert>
      )}

      <video
        ref={video}
        id="webcam-test-video"
        aria-label="Live picture from your camera"
        muted
        playsInline
        hidden={!live}
        className={`w-full rounded-md border border-border bg-black${mirror ? " -scale-x-100" : ""}`}
        style={{ maxHeight: "28rem" }}
      />

      {live && (
        <>
          <div id="webcam-test-facts">
            <StatGrid items={stats} />
          </div>
          {!measured && (
            <p className="text-sm text-fg-muted">
              This browser cannot count the frames it shows, so the frame rate is the camera's own
              figure.
            </p>
          )}
        </>
      )}

      {saved && (
        <p className="text-sm text-fg-muted" id="webcam-test-saved" role="status">
          {saved}
        </p>
      )}
    </div>
  );
}
