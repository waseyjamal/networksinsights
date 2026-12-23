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

/**
 * Whether this browser runs sound here. On CI's Linux, Firefox has no sound output and does not. It
 * waits on the test's own clock, since the page's may be stopped, and long enough for a busy machine.
 */
export async function soundRuns(page: Page): Promise<boolean> {
  const probe = await page.evaluateHandle(() => {
    if (typeof AudioContext === "undefined") return null;
    const context = new AudioContext();
    void context.resume().catch(() => {});
    return context;
  });
  const running = () => probe.evaluate((context) => context?.state === "running");
  const until = Date.now() + 5000;
  while (!(await running()) && Date.now() < until) {
    await new Promise((done) => setTimeout(done, 100));
  }
  const result = await running();
  await probe.evaluate((context) => void context?.close());
  return result;
}
