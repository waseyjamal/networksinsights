// The link between a tool's page and its second window, for a projector (ADR 0104). Both are pages of
// this site in one browser: a BroadcastChannel carries what to show from the first to the second, and
// the keys pressed in the second back to the first. Nothing leaves the browser and nothing is kept.
//
// The version is part of the channel's name, so a window that was opened before the site changed
// never hands the other one a shape it does not know.

type Message<T> =
  | { kind: "state"; state: T }
  /** A second window that has opened, or that answers "who". */
  | { kind: "hello"; id: string }
  | { kind: "bye"; id: string }
  | { kind: "who" }
  | { kind: "key"; key: string };

export type Channel = Pick<BroadcastChannel, "postMessage" | "close" | "onmessage">;

const browser = (name: string): Channel | null =>
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(name);

export const channelName = (tool: string, version: number) => `ni-screen-${tool}-${version}`;

/** The first window: it sends what to show, also to a window that opens later. */
export function hostScreen<T>(
  name: string,
  on: { key: (key: string) => void; windows: (count: number) => void },
  open: (name: string) => Channel | null = browser,
) {
  const channel = open(name);
  const windows = new Set<string>();
  /** The windows that answered since the last "who". */
  let here = new Set<string>();
  let last: { state: T } | null = null;
  const post = (message: Message<T>) => channel?.postMessage(message);
  if (channel) {
    channel.onmessage = ({ data }: { data: Message<T> }) => {
      if (data.kind === "key") on.key(data.key);
      else if (data.kind === "hello") {
        here.add(data.id);
        if (windows.has(data.id)) return;
        windows.add(data.id);
        on.windows(windows.size);
        if (last) post({ kind: "state", state: last.state });
      } else if (data.kind === "bye") {
        here.delete(data.id);
        if (windows.delete(data.id)) on.windows(windows.size);
      }
    };
    post({ kind: "who" });
  }
  return {
    supported: channel !== null,
    show(state: T) {
      last = { state };
      post({ kind: "state", state });
    },
    /**
     * Forgets the windows that have not answered since the last time, and asks again. A window that is
     * closed does not get to say goodbye in every browser: Safari's engine drops its last message.
     */
    ask() {
      const before = windows.size;
      for (const id of windows) if (!here.has(id)) windows.delete(id);
      if (windows.size !== before) on.windows(windows.size);
      here = new Set();
      post({ kind: "who" });
    },
    close: () => channel?.close(),
  };
}

/** The second window: it shows what it is sent. */
export function joinScreen<T>(
  name: string,
  id: string,
  onState: (state: T) => void,
  open: (name: string) => Channel | null = browser,
) {
  const channel = open(name);
  const post = (message: Message<T>) => channel?.postMessage(message);
  if (channel) {
    channel.onmessage = ({ data }: { data: Message<T> }) => {
      if (data.kind === "state") onState(data.state);
      else if (data.kind === "who") post({ kind: "hello", id });
    };
    post({ kind: "hello", id });
  }
  return {
    key: (key: string) => post({ kind: "key", key }),
    leave() {
      post({ kind: "bye", id });
      channel?.close();
    },
  };
}
