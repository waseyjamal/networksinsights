import type { Page } from "@playwright/test";

// What the specs of Online Timer and Alarm Clock share. A test cannot hear a sound, so this records
// what the page hands to the browser's audio system: how many seconds ahead each sound is due, and
// which were stopped. Call it before the page opens.

export interface Handed {
  /** Seconds from the moment it was handed over until it is due. */
  ahead: number;
  stopped: boolean;
}

export async function recordSounds(page: Page) {
  await page.addInitScript(() => {
    const handed: Handed[] = [];
    (window as unknown as { __handed: Handed[] }).__handed = handed;
    if (typeof AudioBufferSourceNode === "undefined") return;
    const byNode = new WeakMap<AudioScheduledSourceNode, Handed>();
    const { start } = AudioBufferSourceNode.prototype;
    const { stop } = AudioScheduledSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (when = 0, ...rest) {
      const one = { ahead: when - this.context.currentTime, stopped: false };
      handed.push(one);
      byNode.set(this, one);
      return start.call(this, when, ...rest);
    };
    AudioScheduledSourceNode.prototype.stop = function (when) {
      const one = byNode.get(this);
      // Without a moment it stops now; with one, that is only the planned end.
      if (one && when === undefined) one.stopped = true;
      return stop.call(this, when);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __handed: Handed[] }).__handed);
}

/** Whether this browser runs sound here. On CI's Linux, Firefox has no sound output and does not. */
export function soundRuns(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    if (typeof AudioContext === "undefined") return false;
    const context = new AudioContext();
    void context.resume().catch(() => {});
    for (let i = 0; i < 40 && context.state !== "running"; i += 1) {
      await new Promise((done) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => done(undefined);
        // Real time, whatever the test does to the page's timers.
        void fetch("/robots.txt", { cache: "no-store" }).finally(() =>
          channel.port2.postMessage(null),
        );
      });
    }
    const running = context.state === "running";
    void context.close();
    return running;
  });
}
