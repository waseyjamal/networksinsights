import { formatBytes } from "@networksinsights/tool-sdk/picture-input";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  createWorkerClient,
  Dropzone,
  Progress,
  Select,
  saveFile,
  type WorkerClient,
  WorkerJobError,
} from "@ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Job, JobResult } from "./jobs";
import {
  copiesOf,
  groupPhotos,
  isPhoto,
  LEVELS,
  type Level,
  LIMITS,
  listFile,
  listName,
  MESSAGES,
  type Photo,
  sameSizes,
} from "./logic";
import {
  type FolderHandle,
  type Found,
  filesBelow,
  HOME,
  type Left,
  type Move,
  moveCopies,
  undoMoves,
} from "./move";

// The workspace of Duplicate Photo Finder: a folder or single photos, looked at by a few workers at
// once, then the groups to go through. In Chrome and Edge the copies can be moved into a folder of
// their own (move.ts); elsewhere the page saves a list of them.

type Client = WorkerClient<Job, JobResult>;
const clients: Client[] = [];
const clientAt = (index: number): Client => {
  clients[index] ??= createWorkerClient<Job, JobResult>(
    () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  );
  return clients[index];
};

/** Half the processors, so the device stays usable; each worker holds one whole photo in memory. */
const workersFor = (count: number) =>
  Math.max(1, Math.min(4, count, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

/** Groups shown at first, and added by "Show more". */
const PAGE = 20;
const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.heif,.hif";

interface Source {
  file: File;
  path: string;
  folder: FolderHandle | null;
}
interface Looked {
  photos: Photo[];
  /** By the id of a photo. */
  sources: ReadonlyMap<number, Source>;
  pictures: ReadonlyMap<number, string>;
  skipped: Left[];
  /** The folder the browser lets the page change, if any. */
  root: FolderHandle | null;
  name: string;
}
type Picker = (options: { id: string; mode: "read" }) => Promise<FolderHandle>;

const photos = (count: number) =>
  `${count.toLocaleString("en")} ${count === 1 ? "photo" : "photos"}`;

function LeftList({ title, left }: { title: string; left: readonly Left[] }) {
  if (left.length === 0) return null;
  return (
    <Alert tone="warning" title={title}>
      <ul className="grid gap-1">
        {left.slice(0, 20).map(({ path, why }) => (
          <li key={path} className="break-all">
            {path}: {why}
          </li>
        ))}
        {left.length > 20 && <li>and {left.length - 20} more</li>}
      </ul>
    </Alert>
  );
}

export default function ToolUi() {
  const [looked, setLooked] = useState<Looked | null>(null);
  const [level, setLevel] = useState<Level>("normal");
  const [choices, setChoices] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [shown, setShown] = useState(PAGE);
  const [work, setWork] = useState<{ done: number; total: number; label: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [moves, setMoves] = useState<Move[]>([]);
  const [left, setLeft] = useState<Left[]>([]);
  const stop = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);

  const forget = () => {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
  };
  useEffect(
    () => () => {
      stop.current?.abort();
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current = [];
    },
    [],
  );

  const groups = useMemo(() => (looked ? groupPhotos(looked.photos, level) : []), [looked, level]);
  const copies = useMemo(() => copiesOf(groups, choices), [groups, choices]);
  const byId = useMemo(
    () => new Map(looked?.photos.map((photo) => [photo.id, photo]) ?? []),
    [looked],
  );
  const freed = [...copies].reduce((sum, id) => sum + (byId.get(id)?.size ?? 0), 0);

  const look = async (
    all: readonly Source[],
    count: number,
    root: FolderHandle | null,
    name: string,
  ) => {
    if (all.length === 0) {
      setError(MESSAGES.notPhotos);
      return;
    }
    stop.current?.abort();
    const control = new AbortController();
    stop.current = control;
    forget();
    setLooked(null);
    setChoices(new Map());
    setShown(PAGE);
    setMoves([]);
    setLeft([]);
    setError("");
    setMessage("");
    setNote(count > LIMITS.maxFiles ? MESSAGES.tooMany(count) : "");
    setWork({ done: 0, total: all.length, label: "Comparing" });
    const twins = sameSizes(all.map(({ file }) => file));
    const found: Photo[] = [];
    const skipped: Left[] = [];
    const pictures = new Map<number, string>();
    let next = 0;
    let done = 0;
    const run = async (client: Client) => {
      while (next < all.length && !control.signal.aborted) {
        const id = next++;
        const source = all[id];
        if (!source) break;
        const { file, path } = source;
        try {
          if (file.size > LIMITS.maxInputBytes) skipped.push({ path, why: MESSAGES.tooLarge });
          else {
            const result = await client.run(
              { file, digest: twins[id] ?? false },
              { signal: control.signal },
            );
            const url = URL.createObjectURL(result.picture);
            urls.current.push(url);
            pictures.set(id, url);
            found.push({
              id,
              name: file.name,
              path,
              size: file.size,
              modified: file.lastModified,
              print: result.print,
              digest: result.digest,
            });
          }
        } catch (caught) {
          if (control.signal.aborted) return;
          skipped.push({
            path,
            why:
              caught instanceof WorkerJobError && caught.expected
                ? caught.message
                : MESSAGES.unreadable,
          });
        }
        done++;
        if (!control.signal.aborted) setWork({ done, total: all.length, label: "Comparing" });
      }
    };
    await Promise.all(Array.from({ length: workersFor(all.length) }, (_, at) => run(clientAt(at))));
    if (control.signal.aborted) return;
    setWork(null);
    setLooked({
      photos: found,
      sources: new Map(all.map((source, id) => [id, source])),
      pictures,
      skipped,
      root,
      name,
    });
  };

  const cancel = () => {
    stop.current?.abort();
    stop.current = null;
    forget();
    setWork(null);
    setMessage("Stopped.");
  };

  const lookAtFiles = (files: readonly File[], name: string) => {
    const wanted = files.filter(isPhoto);
    void look(
      wanted
        .slice(0, LIMITS.maxFiles)
        .map((file) => ({ file, path: file.webkitRelativePath || file.name, folder: null })),
      wanted.length,
      null,
      name,
    );
  };

  const openFolder = async () => {
    setError("");
    const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
    if (!picker) {
      // Firefox and Safari hand over the files of a folder, to read only.
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.webkitdirectory = true;
      input.addEventListener("change", () => {
        const files = [...(input.files ?? [])];
        lookAtFiles(files, files[0]?.webkitRelativePath.split("/")[0] ?? "");
      });
      input.click();
      return;
    }
    let root: FolderHandle;
    try {
      root = await picker.call(window, { id: "photos", mode: "read" });
    } catch {
      // The visitor closed the window of the browser.
      return;
    }
    setWork({ done: 0, total: 0, label: "Reading the folder" });
    try {
      const { found, count } = await filesBelow(root, isPhoto, LIMITS.maxFiles);
      setWork(null);
      await look(found, count, root, root.name);
    } catch {
      setWork(null);
      setError(MESSAGES.failed);
    }
  };

  const move = async () => {
    if (!looked?.root) return;
    const { root } = looked;
    const going = [...copies].flatMap((id): Found[] => {
      const source = looked.sources.get(id);
      return source?.folder ? [{ ...source, folder: source.folder }] : [];
    });
    setMessage("");
    setLeft([]);
    try {
      if (
        root.requestPermission &&
        (await root.requestPermission({ mode: "readwrite" })) !== "granted"
      ) {
        setMessage("The browser may not change this folder, so nothing was moved.");
        return;
      }
      const step = (done: number) => setWork({ done, total: going.length, label: "Moving" });
      const result = await moveCopies(root, going, step);
      const gone = new Set(result.moved.map(({ path }) => path));
      setLooked({ ...looked, photos: looked.photos.filter(({ path }) => !gone.has(path)) });
      setMoves(result.moved);
      setLeft(result.left);
      setMessage(`Moved ${photos(result.moved.length)} to ${root.name}/${HOME}.`);
    } catch {
      setError(MESSAGES.failed);
    } finally {
      setWork(null);
    }
  };

  const undo = async () => {
    if (!looked) return;
    const step = (done: number) => setWork({ done, total: moves.length, label: "Moving back" });
    const { back, left: stuck } = await undoMoves(moves, step);
    setWork(null);
    const sources = new Map(looked.sources);
    const ids = new Map([...sources].map(([id, { path }]) => [path, id]));
    const returned: Photo[] = [];
    // The browser makes a new file of each, so its date is read again.
    const old = new Map(everSeen.current.map((photo) => [photo.id, photo]));
    for (const { path, now } of back) {
      const id = ids.get(path);
      const photo = id === undefined ? undefined : old.get(id);
      if (id === undefined || !photo) continue;
      sources.set(id, now);
      returned.push({
        ...photo,
        path: now.path,
        name: now.file.name,
        modified: now.file.lastModified,
      });
    }
    setLooked({ ...looked, sources, photos: [...looked.photos, ...returned] });
    setMoves([]);
    setLeft(stuck);
    setMessage(`Put ${photos(back.length)} back.`);
  };

  // Every photo of this search, so that undo can bring back the ones that were moved.
  const everSeen = useRef<Photo[]>([]);
  useEffect(() => {
    if (!looked) {
      everSeen.current = [];
      return;
    }
    const known = new Map(everSeen.current.map((photo) => [photo.id, photo]));
    for (const photo of looked.photos) known.set(photo.id, photo);
    everSeen.current = [...known.values()];
  }, [looked]);

  const choose = (id: number, going: boolean) => {
    const next = new Map(choices);
    next.set(id, going);
    setChoices(next);
  };

  return (
    <>
      <div className="ni-workspace__actions">
        <Button variant="primary" disabled={work !== null} onClick={() => void openFolder()}>
          Choose a folder
        </Button>
      </div>
      <Dropzone
        id="duplicate-photos"
        accept={ACCEPT}
        disabled={work !== null}
        title="Or drop the photos here"
        hint={`or click to choose them. JPG, PNG, WebP or HEIC, up to ${LIMITS.maxFiles.toLocaleString("en")} at once`}
        onFiles={(files) => lookAtFiles(files, "")}
      />
      <Select
        id="duplicate-level"
        label="How alike"
        value={level}
        onChange={(event) => {
          setLevel(event.target.value as Level);
          setChoices(new Map());
          setShown(PAGE);
        }}
      >
        {(Object.keys(LEVELS) as Level[]).map((id) => (
          <option key={id} value={id}>
            {LEVELS[id].label}
          </option>
        ))}
      </Select>
      {error && (
        <p className="text-sm text-danger-text" role="alert">
          {error}
        </p>
      )}
      {note && <Alert tone="warning">{note}</Alert>}
      {work && (
        <div className="grid gap-3">
          <p className="text-sm">
            {work.label}
            {work.total > 0 &&
              `: ${work.done.toLocaleString("en")} of ${work.total.toLocaleString("en")}`}
          </p>
          <Progress
            label={work.label}
            {...(work.total > 0 ? { value: (work.done / work.total) * 100 } : {})}
          />
          {work.label === "Comparing" && (
            <div>
              <Button size="sm" onClick={cancel}>
                Stop
              </Button>
            </div>
          )}
        </div>
      )}
      <p className="text-sm" role="status">
        {message}
      </p>
      {moves.length > 0 && !work && (
        <div>
          <Button size="sm" onClick={() => void undo()}>
            Undo the move
          </Button>
        </div>
      )}
      <LeftList title="Left where they are" left={left} />
      {looked && !work && (
        <>
          <p id="duplicate-summary">
            {groups.length === 0
              ? `Looked at ${photos(looked.photos.length)}: no two are alike.`
              : `Looked at ${photos(looked.photos.length)}: ${groups.length.toLocaleString("en")} ${
                  groups.length === 1 ? "group" : "groups"
                } of alike ones. ${photos(copies.size)} can go, ${formatBytes(freed)} in all.`}
          </p>
          <LeftList title="Not compared" left={looked.skipped} />
          {groups.length > 0 && (
            <>
              <div className="ni-workspace__actions">
                {looked.root && (
                  <Button
                    variant="primary"
                    disabled={copies.size === 0}
                    onClick={() => void move()}
                  >
                    Move {photos(copies.size)} to a “{HOME}” folder
                  </Button>
                )}
                <Button
                  onClick={() =>
                    saveFile(listFile(groups, byId, copies), listName(looked.name), {
                      extension: "csv",
                    })
                  }
                >
                  Save the list (CSV)
                </Button>
              </div>
              <div className="grid gap-4">
                {groups.slice(0, shown).map(({ members }, index) => (
                  <Card key={members[0]?.id} padding="sm">
                    <p className="mb-3 font-semibold">
                      Group {index + 1}: {photos(members.length)}
                    </p>
                    <ul
                      className="grid grid-cols-2 gap-4 sm:grid-cols-3"
                      aria-label={`Group ${index + 1}`}
                    >
                      {members.map(({ id, exact }, at) => {
                        const photo = byId.get(id);
                        if (!photo) return null;
                        const going = copies.has(id);
                        const last =
                          !going && members.filter((one) => !copies.has(one.id)).length === 1;
                        return (
                          <li key={id} className="grid content-start gap-2 text-sm">
                            <img
                              src={looked.pictures.get(id)}
                              alt=""
                              loading="lazy"
                              className="h-40 w-full rounded-lg border border-border object-contain"
                            />
                            <span className="font-semibold break-all">{photo.path}</span>
                            <span className="text-fg-muted">
                              {photo.print.width} × {photo.print.height} pixels,{" "}
                              {formatBytes(photo.size)}
                              {at > 0 && (exact ? ", the same file" : ", looks alike")}
                            </span>
                            <Checkbox
                              label="Can go"
                              aria-label={`Can go: ${photo.path}`}
                              checked={going}
                              disabled={last}
                              onChange={(event) => choose(id, event.target.checked)}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                ))}
              </div>
              {groups.length > shown && (
                <div>
                  <Button onClick={() => setShown(shown + PAGE)}>
                    Show {Math.min(PAGE, groups.length - shown)} more groups
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
