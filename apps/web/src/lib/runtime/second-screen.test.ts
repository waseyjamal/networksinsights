import { describe, expect, it } from "vitest";
import { type Channel, channelName, hostScreen, joinScreen } from "./second-screen";

/** Channels in one place, delivering at once to every other channel of the same name. */
function air() {
  const open = new Map<string, Set<Channel>>();
  return (name: string): Channel => {
    const group = open.get(name) ?? new Set<Channel>();
    open.set(name, group);
    const channel: Channel = {
      onmessage: null,
      postMessage(data: unknown) {
        for (const other of [...group]) {
          if (other !== channel)
            other.onmessage?.call(other as BroadcastChannel, { data } as MessageEvent);
        }
      },
      close: () => void group.delete(channel),
    };
    group.add(channel);
    return channel;
  };
}

const nothing = { key: () => {}, windows: () => {} };

describe("the second screen", () => {
  it("shows what the first window has, also when it opens later", () => {
    const open = air();
    const host = hostScreen<number>("a", nothing, open);
    host.show(7);
    const seen: number[] = [];
    joinScreen<number>("a", "s", (state) => seen.push(state), open);
    host.show(8);
    expect(seen).toEqual([7, 8]);
  });

  it("is found again by a first window that was reloaded, and counted until it closes", () => {
    const open = air();
    const seen: number[] = [];
    const screen = joinScreen<number>("a", "s", (state) => seen.push(state), open);
    const counts: number[] = [];
    const host = hostScreen<number>("a", { ...nothing, windows: (n) => counts.push(n) }, open);
    host.show(3);
    expect(seen).toEqual([3]);
    screen.leave();
    expect(counts).toEqual([1, 0]);
  });

  it("is forgotten when it stops answering, though it never said goodbye", () => {
    const open = air();
    const seen: number[] = [];
    joinScreen<number>("a", "s", (state) => seen.push(state), open);
    let gone: Channel | null = null;
    const own = (name: string) => {
      gone = open(name);
      return gone;
    };
    joinScreen<number>("a", "t", () => {}, own);
    const counts: number[] = [];
    const host = hostScreen<number>("a", { ...nothing, windows: (n) => counts.push(n) }, open);
    host.show(3);
    host.ask();
    expect(counts).toEqual([1, 2]);
    (gone as Channel | null)?.close();
    host.ask();
    host.ask();
    expect(counts).toEqual([1, 2, 1]);
    // A window that only answers is not sent everything again.
    expect(seen).toEqual([3]);
  });

  it("passes keys back", () => {
    const open = air();
    const keys: string[] = [];
    hostScreen<number>("a", { ...nothing, key: (key) => keys.push(key) }, open);
    joinScreen<number>("a", "s", () => {}, open).key("q");
    expect(keys).toEqual(["q"]);
  });

  it("never mixes two tools or two versions, and lives without the browser's channel", () => {
    expect(channelName("quiz-board", 1)).not.toBe(channelName("quiz-board", 2));
    const host = hostScreen<number>("a", nothing, () => null);
    expect(host.supported).toBe(false);
    host.show(1);
    host.close();
  });
});
