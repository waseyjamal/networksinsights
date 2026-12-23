import { describe, expect, it, vi } from "vitest";
import { createRinger, type Ring } from "./ringer";

/** An audio system whose clock the test moves, and which records what was started and stopped. */
function fakeAudio(initial: AudioContextState = "suspended") {
  const sources: { start?: number; stops: number[]; gain: { value: number } }[] = [];
  const context = {
    state: initial as string,
    currentTime: 0,
    sampleRate: 8000,
    destination: {},
    onstatechange: null as null | (() => void),
    resume: vi.fn(async () => {
      context.state = "running";
      context.onstatechange?.();
    }),
    suspend: vi.fn(async () => {
      context.state = "suspended";
      context.onstatechange?.();
    }),
    close: vi.fn(async () => {}),
    createBuffer: vi.fn(() => ({ copyToChannel: () => {} })),
    createGain: () => {
      const gain = { value: 1 };
      const last = sources.at(-1);
      if (last) last.gain = gain;
      return { gain, connect: () => {}, disconnect: () => {} };
    },
    createBufferSource: () => {
      const record: (typeof sources)[number] = { stops: [], gain: { value: 1 } };
      sources.push(record);
      return {
        connect: (node: unknown) => node,
        disconnect: () => {},
        start: (at: number) => {
          record.start = at;
        },
        stop: (at?: number) => record.stops.push(at ?? context.currentTime),
      };
    },
  };
  return { context, sources };
}

function setup(initial?: AudioContextState) {
  const audio = fakeAudio(initial);
  const clock = { now: 1_000_000 };
  const states: string[] = [];
  const ringer = createRinger((state) => states.push(state), {
    context: () => audio.context as unknown as AudioContext,
    now: () => clock.now,
  });
  /** Both clocks move together, as they do while the computer is awake. */
  const pass = (ms: number) => {
    clock.now += ms;
    audio.context.currentTime += ms / 1000;
  };
  return { ...audio, clock, states, ringer, pass };
}

/** Lets the promises of the audio system settle. */
const settled = () => new Promise((done) => setTimeout(done));

const ring = (over: Partial<Ring> = {}): Ring => ({
  key: "a",
  at: 1_060_000,
  ms: 30_000,
  sound: "bell",
  gain: 1,
  ...over,
});

describe("createRinger (ADR 0088)", () => {
  it("starts nothing until a click unlocks it, then schedules the ring ahead", async () => {
    const { ringer, sources, states } = setup();
    ringer.set([ring()]);
    expect(sources).toHaveLength(0);
    expect(ringer.state()).toBe("locked");
    ringer.unlock();
    await settled();
    expect(ringer.state()).toBe("running");
    expect(states.at(-1)).toBe("running");
    expect(sources).toHaveLength(1);
    expect(sources[0]?.start).toBeCloseTo(60);
    expect(sources[0]?.stops[0]).toBeCloseTo(90);
  });

  it("keeps a ring that is on time, and moves it after the computer slept", async () => {
    const { ringer, sources, clock, pass } = setup();
    ringer.unlock();
    await settled();
    ringer.set([ring()]);
    pass(10_000);
    ringer.set([ring()]);
    expect(sources).toHaveLength(1);
    // Asleep for 20 seconds: the real clock moved, the audio clock did not.
    clock.now += 20_000;
    ringer.set([ring()]);
    expect(sources).toHaveLength(2);
    expect(sources[0]?.stops).toHaveLength(2);
    expect(sources[1]?.start).toBeCloseTo(10 + 30);
  });

  it("leaves a ring alone once it has begun, whatever the clocks do", async () => {
    const { ringer, sources, clock, pass } = setup();
    ringer.unlock();
    await settled();
    ringer.set([ring()]);
    pass(61_000);
    clock.now += 2000;
    ringer.set([ring()]);
    expect(sources).toHaveLength(1);
  });

  it("joins a ring already going on for what is left of it, and ignores one that is over", async () => {
    const { ringer, sources, clock } = setup();
    ringer.unlock();
    await settled();
    clock.now = 1_070_000;
    ringer.set([ring(), ring({ key: "over", at: 1_000_000, ms: 5000 })]);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.start).toBe(0);
    expect(sources[0]?.stops[0]).toBeCloseTo(20);
  });

  it("stops a ring that is no longer wanted, and changes sound and volume", async () => {
    const { ringer, sources } = setup();
    ringer.unlock();
    await settled();
    ringer.set([ring()]);
    ringer.set([ring({ gain: 0.2 })]);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.gain.value).toBe(0.2);
    ringer.set([ring({ sound: "chime" })]);
    expect(sources).toHaveLength(2);
    ringer.set([]);
    expect(sources[1]?.stops).toHaveLength(2);
  });

  it("lets the audio system rest when there is nothing to ring", async () => {
    const { ringer, context } = setup();
    ringer.unlock();
    await settled();
    expect(context.state).toBe("suspended");
    ringer.set([ring()]);
    expect(context.state).toBe("running");
    ringer.set([]);
    expect(context.state).toBe("suspended");
  });

  it("says when the browser has no audio, and closes cleanly", async () => {
    const states: string[] = [];
    const none = createRinger((state) => states.push(state), {
      context: () => undefined,
      now: () => 0,
    });
    none.unlock();
    none.set([ring()]);
    expect(states).toEqual(["unsupported"]);

    const { ringer, sources, context } = setup();
    ringer.unlock();
    await settled();
    ringer.set([ring()]);
    ringer.close();
    expect(sources[0]?.stops).toHaveLength(2);
    expect(context.close).toHaveBeenCalled();
  });
});
