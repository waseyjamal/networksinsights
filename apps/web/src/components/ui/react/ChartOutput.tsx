import {
  CHART_PAPERS,
  type ChartPaper,
  type ChartTurn,
  fitToPaper,
  SMALLEST_READABLE,
} from "@networksinsights/tool-sdk/chart";
import { useRef, useState } from "react";
import { saveFile } from "../../../lib/runtime/save-file";
import { type RunOptions, WorkerJobError } from "../../../lib/runtime/worker-client";
import { Alert } from "./Alert";
import { Button } from "./Button";
import { Progress } from "./Progress";
import { Select } from "./Select";

// Saving a chart (ADR 0096): the paper it is fitted on, a word when its letters would be too small to
// read there, and the buttons that make the files. `useChartFiles` runs one job at a time.

export interface ChartFile {
  data: Blob | Uint8Array<ArrayBuffer>;
  /** The whole name, ending included. */
  name: string;
  /** What to say once it is saved. */
  words: string;
}

export interface ChartFiles {
  /** The label of the file being made, or "". */
  busy: string;
  progress: { value: number; label: string } | null;
  message: { tone: "success" | "danger"; text: string } | null;
  save: (label: string, make: (options: RunOptions) => Promise<ChartFile>) => void;
  cancel: () => void;
}

const FAILED = "The file could not be made. Try again.";

export function useChartFiles(): ChartFiles {
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState<ChartFiles["progress"]>(null);
  const [message, setMessage] = useState<ChartFiles["message"]>(null);
  const controller = useRef<AbortController | null>(null);

  const run = async (label: string, make: (options: RunOptions) => Promise<ChartFile>) => {
    if (controller.current) return;
    const stop = new AbortController();
    controller.current = stop;
    setBusy(label);
    setMessage(null);
    try {
      const file = await make({
        signal: stop.signal,
        onProgress: ({ done, total }) =>
          setProgress(
            total > 1
              ? { value: (done / total) * 100, label: `page ${done + 1} of ${total}` }
              : null,
          ),
      });
      saveFile(file.data, file.name);
      setMessage({ tone: "success", text: file.words });
    } catch (caught) {
      if (!stop.signal.aborted)
        setMessage({
          tone: "danger",
          text: caught instanceof WorkerJobError && caught.expected ? caught.message : FAILED,
        });
    } finally {
      controller.current = null;
      setBusy("");
      setProgress(null);
    }
  };
  return {
    busy,
    progress,
    message,
    save: (label, make) => void run(label, make),
    cancel: () => controller.current?.abort(),
  };
}

export interface PaperFieldsProps {
  /** The controls add to it: -paper, -turn, -small. */
  id: string;
  paper: ChartPaper;
  turn: ChartTurn;
  onPaper: (paper: ChartPaper) => void;
  onTurn: (turn: ChartTurn) => void;
  /** The chart as it was last drawn: its size, and its smallest letters, in points. */
  chart?: { width: number; height: number; smallest: number | null } | null | undefined;
}

export function PaperFields({ id, paper, turn, onPaper, onTurn, chart }: PaperFieldsProps) {
  const scale = chart ? fitToPaper({ ...chart, marks: [] }, paper, turn).scale : 1;
  const smallest = chart?.smallest ? Math.round(chart.smallest * scale * 10) / 10 : null;
  return (
    <div className="grid gap-3">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id={`${id}-paper`}
          label="Paper of the PDF"
          value={paper}
          onChange={(event) => onPaper(event.target.value as ChartPaper)}
        >
          {Object.entries(CHART_PAPERS).map(([key, { name }]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </Select>
        <Select
          id={`${id}-turn`}
          label="Turned"
          value={turn}
          onChange={(event) => onTurn(event.target.value as ChartTurn)}
        >
          <option value="auto">Whichever way is larger</option>
          <option value="landscape">Landscape</option>
          <option value="portrait">Portrait</option>
        </Select>
      </div>
      {smallest !== null && smallest < SMALLEST_READABLE && (
        <Alert tone="warning" id={`${id}-small`}>
          {`On ${CHART_PAPERS[paper].name} the smallest letters would be ${smallest} points, too small to read easily. Choose a larger paper. Without a large printer, save the PDF and split it over many sheets with our Poster Printer.`}
        </Alert>
      )}
    </div>
  );
}

export interface ChartButtonsProps {
  id: string;
  files: ChartFiles;
  disabled?: boolean | undefined;
  /** The files to offer; the first is the main one. */
  offers: readonly { label: string; make: (options: RunOptions) => Promise<ChartFile> }[];
}

export function ChartButtons({ id, files, disabled, offers }: ChartButtonsProps) {
  const { busy, progress, message } = files;
  return (
    <>
      <div className="ni-workspace__actions">
        {offers.map(({ label, make }, index) => (
          <Button
            key={label}
            variant={index === 0 ? "primary" : "secondary"}
            loading={busy === label}
            disabled={disabled === true || (busy !== "" && busy !== label)}
            onClick={() => files.save(label, make)}
          >
            {label}
          </Button>
        ))}
        {busy !== "" && (
          <Button variant="ghost" onClick={files.cancel}>
            Cancel
          </Button>
        )}
      </div>
      {progress && <Progress label={`Making the file: ${progress.label}`} value={progress.value} />}
      {message && (
        <Alert tone={message.tone} id={`${id}-message`}>
          {message.text}
        </Alert>
      )}
    </>
  );
}
