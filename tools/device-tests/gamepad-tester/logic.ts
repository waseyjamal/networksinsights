// Pure logic of "Gamepad Tester": the names of the standard layout's buttons and sticks, the dead
// zone, the drift report, the update rate, the press counts, the controller's name and USB numbers
// read from its id, and the messages. No DOM, no network and no top-level statements
// (docs/tool-contract.md). ui.tsx reads controllers with the Gamepad API; the page may read them
// only because its manifest grants `gamepad` for this page alone (ADR 0085).

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  /** The dead zone drawn around each stick, from 0 to MAX_DEADZONE of the stick's reach. */
  deadzone: number;
}

export const DEFAULT_DEADZONE = 0.1;
export const MAX_DEADZONE = 0.5;

/**
 * The 17 buttons of the W3C "standard" layout, in its order, with the names printed on the two
 * most common controller families where they differ.
 */
export const STANDARD_BUTTONS = [
  "A / Cross",
  "B / Circle",
  "X / Square",
  "Y / Triangle",
  "LB / L1",
  "RB / R1",
  "LT / L2",
  "RT / R2",
  "View / Share",
  "Menu / Options",
  "Left stick press (L3)",
  "Right stick press (R3)",
  "D-pad up",
  "D-pad down",
  "D-pad left",
  "D-pad right",
  "Home / PS",
] as const;

/** The two sticks of the standard layout, and the axes that carry each. */
export const STICKS = [
  { id: "left", label: "Left stick", x: 0, y: 1, press: 10 },
  { id: "right", label: "Right stick", x: 2, y: 3, press: 11 },
] as const;

export type StickId = (typeof STICKS)[number]["id"];

/** The name of a button: the standard name, or `Button 18` past the standard 17 or off it. */
export function buttonName(index: number, standard: boolean): string {
  const name = standard ? STANDARD_BUTTONS[index] : null;
  return name ?? `Button ${index + 1}`;
}

/** The name of an axis: `Left stick X` on the standard layout, otherwise `Axis 3`. */
export function axisName(index: number, standard: boolean): string {
  if (standard) {
    const stick = STICKS.find((one) => one.x === index || one.y === index);
    if (stick) return `${stick.label} ${stick.x === index ? "X" : "Y"}`;
  }
  return `Axis ${index + 1}`;
}

/** How far a stick is from its centre, from 0 to about 1 (a corner can read a little over 1). */
export function magnitude(x: number, y: number): number {
  return Math.hypot(x, y);
}

/**
 * A stick's position after a radial dead zone, as games apply one: inside the zone it reads as
 * centred; outside, the rest of its travel is stretched back to the full range, in the same
 * direction.
 */
export function applyDeadzone(x: number, y: number, deadzone: number): { x: number; y: number } {
  const size = magnitude(x, y);
  const zone = Math.min(Math.max(deadzone, 0), 0.99);
  if (size <= zone || size === 0) return { x: 0, y: 0 };
  const scaled = Math.min(1, (size - zone) / (1 - zone));
  return { x: (x / size) * scaled, y: (y / size) * scaled };
}

/** `0.42` for an axis value, with its sign kept; `-0.00` is written `0.00`. */
export function axisText(value: number): string {
  const text = (Number.isFinite(value) ? value : 0).toFixed(2);
  return text === "-0.00" ? "0.00" : text;
}

/** `75%` for an analog value from 0 to 1. */
export function percentText(value: number): string {
  return `${Math.round(Math.min(Math.max(value, 0), 1) * 100)}%`;
}

/** The drift test lasts this long, with both sticks let go. */
export const DRIFT_TEST_MS = 3000;

/** A stick resting closer to its centre than this shows no sign of drift. */
export const DRIFT_NOTICE = 0.05;

export interface DriftReport {
  /** The furthest the stick was from its centre during the test. */
  worst: number;
  /** Where it rested on average. */
  meanX: number;
  meanY: number;
  /** The smallest dead zone, rounded up to a whole percent, that hides it. */
  deadzone: number;
  drifting: boolean;
}

/** What a resting stick did over the test, from its positions. Null without any reading. */
export function driftReport(
  positions: ReadonlyArray<readonly [number, number]>,
): DriftReport | null {
  if (positions.length === 0) return null;
  let worst = 0;
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of positions) {
    worst = Math.max(worst, magnitude(x, y));
    sumX += x;
    sumY += y;
  }
  // Rounded to 1/10 000 first, so 0.07 read as 0.07000000001 needs 7%, not 8%.
  const deadzone = Math.ceil(Math.round(worst * 10_000) / 100) / 100;
  return {
    worst,
    meanX: sumX / positions.length,
    meanY: sumY / positions.length,
    deadzone,
    drifting: worst >= DRIFT_NOTICE,
  };
}

/** The verdict on one stick, in words. */
export function driftText(report: DriftReport): string {
  const off = percentText(report.worst);
  if (!report.drifting) {
    return `No sign of drift: it stayed within ${off} of the centre.`;
  }
  return `Drift: with nothing touching it, it reached ${off} from the centre. A dead zone of at least ${percentText(report.deadzone)} hides it.`;
}

/** Update times are kept for this long to measure the rate. */
export const RATE_WINDOW_MS = 1000;

/**
 * Adds the controller's timestamp when it changed, and drops those older than the window. The
 * browser changes the timestamp only when the controller sends new data, so the count of changes
 * per second is its update rate while it moves.
 */
export function addStamp(stamps: readonly number[], stamp: number): number[] {
  if (stamps.at(-1) === stamp) return [...stamps];
  return [...stamps, stamp].filter((one) => stamp - one <= RATE_WINDOW_MS);
}

/** Updates per second over the window, or null until it spans a quarter of a second. */
export function updateRate(stamps: readonly number[]): number | null {
  const first = stamps[0];
  const last = stamps.at(-1);
  if (typeof first !== "number" || typeof last !== "number" || last - first < 250) return null;
  return ((stamps.length - 1) * 1000) / (last - first);
}

/** `250`, or `…` until a moving stick lets it be measured. */
export function rateText(rate: number | null): string {
  return rate === null ? "…" : String(Math.round(rate));
}

/** Each button's press count, raised for every button that went from up to down. */
export function countPresses(
  counts: readonly number[],
  before: readonly boolean[],
  now: readonly boolean[],
): number[] {
  return now.map((down, index) => (counts[index] ?? 0) + (down && !before[index] ? 1 : 0));
}

export interface ControllerName {
  name: string;
  vendor: string;
  product: string;
}

/**
 * The controller's name and its USB vendor and product numbers, from the id the browser gives.
 * Chromium writes `Name (STANDARD GAMEPAD Vendor: 054c Product: 09cc)`, Firefox `54c-9cc-Name`;
 * anything else is shown as it is.
 */
export function parseId(id: string): ControllerName {
  const trimmed = id.trim();
  const chromium =
    /^(.*?)\s*\((?:[^()]*?\s)?Vendor: ([0-9a-f]{1,4}) Product: ([0-9a-f]{1,4})\)$/i.exec(trimmed);
  if (chromium) {
    return {
      name: chromium[1]?.trim() || "Game controller",
      vendor: (chromium[2] ?? "").toLowerCase().padStart(4, "0"),
      product: (chromium[3] ?? "").toLowerCase().padStart(4, "0"),
    };
  }
  const firefox = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-(.+)$/i.exec(trimmed);
  if (firefox) {
    return {
      name: firefox[3]?.trim() || "Game controller",
      vendor: (firefox[1] ?? "").toLowerCase().padStart(4, "0"),
      product: (firefox[2] ?? "").toLowerCase().padStart(4, "0"),
    };
  }
  const plain = trimmed.replace(/\s*\((?:XInput )?STANDARD GAMEPAD\)$/i, "").trim();
  return { name: plain || "Game controller", vendor: "", product: "" };
}

/** `Standard layout` or a plain word for the browser's own mapping. */
export function layoutText(mapping: string): string {
  if (mapping === "standard") return "Standard layout";
  if (mapping === "xr-standard") return "VR controller layout";
  return "The controller's own layout (not mapped by the browser)";
}

export const MESSAGES = {
  notSupported:
    "This browser cannot read game controllers. Try a current version of Chrome, Edge, Firefox or Safari.",
  blocked:
    "This page was not allowed to read game controllers. Open it directly in a browser tab rather than inside another site.",
  rumbleFailed:
    "The controller did not rumble. It may have no motors, or the browser cannot reach them.",
} as const;
