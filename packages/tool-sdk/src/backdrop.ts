// A picture set on a background (ADR 0099): padding, round corners, a shadow and a window frame around
// it. Screenshot Beautifier and Code to Image share it. `layOut` says where everything goes and
// `paintBackdrop` draws it on a canvas the caller hands in, so this file names no browser API.

export const GRADIENTS = {
  dusk: { label: "Dusk", angle: 135, stops: ["#4f46e5", "#db2777"] },
  ocean: { label: "Ocean", angle: 135, stops: ["#0ea5e9", "#1e3a8a"] },
  forest: { label: "Forest", angle: 135, stops: ["#34d399", "#065f46"] },
  sunrise: { label: "Sunrise", angle: 120, stops: ["#fde68a", "#fb7185", "#7c3aed"] },
  ember: { label: "Ember", angle: 135, stops: ["#f97316", "#7f1d1d"] },
  berry: { label: "Berry", angle: 160, stops: ["#f0abfc", "#6d28d9"] },
  sand: { label: "Sand", angle: 135, stops: ["#fef3c7", "#d6a77a"] },
  mist: { label: "Mist", angle: 135, stops: ["#f1f5f9", "#94a3b8"] },
  night: { label: "Night", angle: 135, stops: ["#334155", "#020617"] },
} as const;
export type GradientId = keyof typeof GRADIENTS;

export const WINDOWS = {
  none: "No window",
  dots: "Window with coloured dots",
  plain: "Window with grey dots",
  buttons: "Window with buttons on the right",
  browser: "Browser with an address",
} as const;
export type WindowId = keyof typeof WINDOWS;

export const SHADOWS = {
  none: { label: "No shadow", blur: 0, down: 0, alpha: 0 },
  soft: { label: "Soft", blur: 5, down: 2, alpha: 0.35 },
  strong: { label: "Strong", blur: 9, down: 4, alpha: 0.55 },
} as const;
export type ShadowId = keyof typeof SHADOWS;

/** The shape of the whole picture; null follows what is inside. */
export const RATIOS = {
  fit: { label: "Follow the picture", ratio: null },
  square: { label: "Square, 1:1", ratio: 1 },
  portrait: { label: "Portrait post, 4:5", ratio: 4 / 5 },
  story: { label: "Story, 9:16", ratio: 9 / 16 },
  slide: { label: "Slide or video, 16:9", ratio: 16 / 9 },
  classic: { label: "Classic slide, 4:3", ratio: 4 / 3 },
  link: { label: "Link preview, 1.91:1", ratio: 1.91 },
} as const;
export type RatioId = keyof typeof RATIOS;

export type Fill =
  | { kind: "gradient"; stops: readonly string[]; angle: number }
  | { kind: "color"; color: string }
  | { kind: "none" };

export interface Backdrop {
  fill: Fill;
  /** In units (see `layOut`): 8 is a comfortable edge. */
  padding: number;
  /** The radius of the corners, in units. */
  corners: number;
  shadow: ShadowId;
  window: WindowId;
  /** A dark bar on the window, instead of a light one. */
  dark: boolean;
  /** What the bar says: a title, or the address in a browser. */
  title: string;
  ratio: RatioId;
}

export const MAX_TITLE = 120;

/** The edge around the window and the roundness of its corners, in units. */
export const PADDINGS = {
  none: { label: "None", units: 0 },
  small: { label: "Small", units: 4 },
  medium: { label: "Medium", units: 8 },
  large: { label: "Large", units: 14 },
} as const;
export type PaddingId = keyof typeof PADDINGS;
export const CORNERS = {
  square: { label: "Square", units: 0 },
  slight: { label: "Slightly round", units: 1 },
  round: { label: "Round", units: 2.4 },
} as const;
export type CornerId = keyof typeof CORNERS;

/** What a visitor chooses. "picture" takes the colours of the picture itself. */
export interface BackdropChoice {
  background: GradientId | "picture" | "color" | "none";
  /** Used when the background is "color". */
  color: string;
  padding: PaddingId;
  corners: CornerId;
  shadow: ShadowId;
  window: WindowId;
  dark: boolean;
  title: string;
  ratio: RatioId;
}

export const FIRST_CHOICE: BackdropChoice = {
  background: "dusk",
  color: "#e2e8f0",
  padding: "medium",
  corners: "round",
  shadow: "soft",
  window: "dots",
  dark: false,
  title: "",
  ratio: "fit",
};

/** The backdrop for a choice; `own` holds the colours found in the picture. */
export function backdropFor(choice: BackdropChoice, own: readonly string[] = []): Backdrop {
  const { background } = choice;
  let fill: Fill = { kind: "none" };
  if (background === "color") fill = { kind: "color", color: hexColor(choice.color) ?? "#ffffff" };
  else if (background === "picture")
    fill = { kind: "gradient", angle: 135, stops: own.length > 0 ? own : GRADIENTS.mist.stops };
  else if (background !== "none") fill = { kind: "gradient", ...GRADIENTS[background] };
  return {
    fill,
    padding: PADDINGS[choice.padding].units,
    corners: CORNERS[choice.corners].units,
    shadow: choice.shadow,
    window: choice.window,
    dark: choice.dark,
    title: choice.title.slice(0, MAX_TITLE),
    ratio: choice.ratio,
  };
}

/**
 * Two colours for a background that suits a picture: its two strongest hues, or greys when it has
 * none. `data` is a small copy of the picture, RGBA.
 */
export function pictureStops(data: ArrayLike<number>): string[] {
  const hues = Array.from({ length: 12 }, () => ({ weight: 0, x: 0, y: 0 }));
  for (let at = 0; at + 3 < data.length; at += 4) {
    const [r, g, b] = [(data[at] ?? 0) / 255, (data[at + 1] ?? 0) / 255, (data[at + 2] ?? 0) / 255];
    const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
    const strength = (most - least) * ((data[at + 3] ?? 0) / 255);
    if (strength < 0.12) continue;
    const range = most - least;
    const part =
      most === r ? (g - b) / range : most === g ? (b - r) / range + 2 : (r - g) / range + 4;
    const hue = ((part * 60 + 360) % 360) * (Math.PI / 180);
    const bin = hues[Math.floor((hue / (Math.PI * 2)) * 12) % 12];
    if (!bin) continue;
    bin.weight += strength;
    bin.x += Math.cos(hue) * strength;
    bin.y += Math.sin(hue) * strength;
  }
  const strong = hues
    .filter(({ weight }) => weight > 0)
    .sort((one, two) => two.weight - one.weight);
  const degrees = strong
    .slice(0, 2)
    .map(({ x, y }) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
  const [first, second = ((first ?? 0) + 40) % 360] = degrees;
  if (first === undefined) return ["#cbd5e1", "#64748b"];
  return [hslHex(first, 0.65, 0.62), hslHex(second, 0.6, 0.36)];
}

function hslHex(hue: number, saturation: number, lightness: number): string {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (from: number) => {
    const place = (from + hue / 30) % 12;
    const value = lightness - reach * Math.max(-1, Math.min(place - 3, 9 - place, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** The largest picture made: Safari on an iPhone stops at 16.7 million pixels. */
export const MOST_PIXELS = 16_000_000;
export const MOST_SIDE = 8192;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Layout {
  width: number;
  height: number;
  unit: number;
  /** The window or, without one, the picture itself. */
  card: Rect & { radius: number };
  /** The height of the window's bar; 0 without one. */
  bar: number;
  content: Rect;
}

/** One hundredth of the side of a square as large as the picture: edges look alike at any size. */
export const unitOf = (width: number, height: number) => Math.sqrt(width * height) / 100;

export function layOut(
  content: { width: number; height: number },
  backdrop: Backdrop,
  unit: number = unitOf(content.width, content.height),
): Layout {
  const bar = backdrop.window === "none" ? 0 : Math.round(unit * 3.6);
  const edge = Math.round(backdrop.padding * unit);
  const high = content.height + bar;
  let width = content.width + 2 * edge;
  let height = high + 2 * edge;
  const { ratio } = RATIOS[backdrop.ratio];
  if (ratio !== null) {
    if (width / height < ratio) width = Math.round(height * ratio);
    else height = Math.round(width / ratio);
  }
  const x = Math.round((width - content.width) / 2);
  const y = Math.round((height - high) / 2);
  const radius = Math.min(backdrop.corners * unit, content.width / 2, high / 2);
  return {
    width,
    height,
    unit,
    card: { x, y, width: content.width, height: high, radius },
    bar,
    content: { x, y: y + bar, width: content.width, height: content.height },
  };
}

/** The scale that keeps a picture inside what every browser can save; never above `wanted`. */
export function safeScale(width: number, height: number, wanted: number): number {
  return Math.min(
    wanted,
    MOST_SIDE / Math.max(width, height),
    Math.sqrt(MOST_PIXELS / (width * height)),
  );
}

interface GradientLike {
  addColorStop(offset: number, color: string): void;
}
/** A canvas context, as far as this file draws with it. */
export interface PaintContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  clip(): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  measureText(text: string): { width: number };
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): GradientLike;
}

/** The ends of a gradient's line across a box, for an angle as CSS counts it. */
export function gradientLine(width: number, height: number, angle: number) {
  const radians = (angle * Math.PI) / 180;
  const [sin, cos] = [Math.sin(radians), Math.cos(radians)];
  const half = (Math.abs(width * sin) + Math.abs(height * cos)) / 2;
  const [x, y] = [width / 2, height / 2];
  return { x0: x - sin * half, y0: y + cos * half, x1: x + sin * half, y1: y - cos * half };
}

function roundedPath(context: PaintContext, box: Rect, radius: number) {
  const { x, y, width, height } = box;
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

/** A text cut to a width, with an ellipsis where it was cut. */
export function cutText(text: string, width: number, measure: (text: string) => number): string {
  if (measure(text) <= width) return text;
  const letters = [...text];
  let [low, high] = [0, letters.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(`${letters.slice(0, middle).join("").trimEnd()}…`) <= width) low = middle;
    else high = middle - 1;
  }
  return low === 0 ? "" : `${letters.slice(0, low).join("").trimEnd()}…`;
}

const BAR = {
  light: { bar: "#e5e7eb", field: "#ffffff", ink: "#374151", dots: "#9ca3af" },
  dark: { bar: "#1f2937", field: "#374151", ink: "#e5e7eb", dots: "#6b7280" },
} as const;
const DOTS = ["#ef4444", "#f59e0b", "#22c55e"] as const;

function paintBar(context: PaintContext, layout: Layout, backdrop: Backdrop, family: string) {
  const { card, bar, unit } = layout;
  const look = BAR[backdrop.dark ? "dark" : "light"];
  const middle = card.y + bar / 2;
  context.fillStyle = look.bar;
  context.fillRect(card.x, card.y, card.width, bar);
  const step = unit * 1.9;
  let left = card.x + unit * 1.6;
  let right = card.x + card.width - unit * 1.6;
  if (backdrop.window === "buttons") {
    context.strokeStyle = look.ink;
    context.lineWidth = Math.max(1, unit * 0.16);
    const half = unit * 0.5;
    const place = (index: number) => right - half - index * unit * 2.6;
    const [close, large, small] = [place(0), place(1), place(2)];
    context.beginPath();
    context.moveTo(close - half, middle - half);
    context.lineTo(close + half, middle + half);
    context.moveTo(close + half, middle - half);
    context.lineTo(close - half, middle + half);
    context.moveTo(small - half, middle);
    context.lineTo(small + half, middle);
    context.stroke();
    context.strokeRect(large - half, middle - half, half * 2, half * 2);
    right = small - half - unit;
  } else {
    for (const [index, color] of DOTS.entries()) {
      context.fillStyle = backdrop.window === "plain" ? look.dots : color;
      context.beginPath();
      context.arc(left + unit * 0.6 + index * step, middle, unit * 0.6, 0, Math.PI * 2);
      context.fill();
    }
    left += step * 3;
  }
  const title = backdrop.title.trim();
  context.font = `${unit * 1.5}px ${family}`;
  context.textBaseline = "middle";
  const measure = (text: string) => context.measureText(text).width;
  if (backdrop.window === "browser") {
    const field = { x: left, y: middle - bar * 0.32, width: right - left, height: bar * 0.64 };
    if (field.width <= unit * 2) return;
    context.fillStyle = look.field;
    roundedPath(context, field, field.height / 2);
    context.fill();
    context.fillStyle = look.ink;
    context.textAlign = "left";
    const shown = cutText(title, field.width - unit * 2, measure);
    if (shown) context.fillText(shown, field.x + unit, middle);
    return;
  }
  // In the middle of the window, as far as the buttons leave room on both sides.
  const centre = card.x + card.width / 2;
  const room = 2 * Math.min(centre - left, right - centre) - unit;
  const shown = room > 0 ? cutText(title, room, measure) : "";
  if (!shown) return;
  context.fillStyle = look.ink;
  context.textAlign = "center";
  context.fillText(shown, centre, middle);
}

/**
 * Draws the background, the shadow and the window, then has `paintContent` draw what belongs inside,
 * cut to the round corners. `scale` is the scale already set on the context: shadows ignore it.
 */
export function paintBackdrop(
  context: PaintContext,
  layout: Layout,
  backdrop: Backdrop,
  options: { scale: number; family: string; behind: string | null },
  paintContent: (box: Rect) => void,
) {
  const { width, height, card, unit } = layout;
  const { fill } = backdrop;
  if (fill.kind === "gradient") {
    const line = gradientLine(width, height, fill.angle);
    const gradient = context.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
    for (const [index, color] of fill.stops.entries())
      gradient.addColorStop(fill.stops.length === 1 ? 0 : index / (fill.stops.length - 1), color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  } else if (fill.kind === "color") {
    context.fillStyle = fill.color;
    context.fillRect(0, 0, width, height);
  }
  const shadow = SHADOWS[backdrop.shadow];
  if (shadow.alpha > 0) {
    context.save();
    context.shadowColor = `rgba(0, 0, 0, ${shadow.alpha})`;
    context.shadowBlur = shadow.blur * unit * options.scale;
    context.shadowOffsetY = shadow.down * unit * options.scale;
    // What casts the shadow is covered by the window; a see-through picture shows it as its ground.
    context.fillStyle = options.behind ?? "#ffffff";
    roundedPath(context, card, card.radius);
    context.fill();
    context.restore();
  }
  context.save();
  roundedPath(context, card, card.radius);
  context.clip();
  if (options.behind) {
    context.fillStyle = options.behind;
    context.fillRect(card.x, card.y, card.width, card.height);
  }
  if (layout.bar > 0) paintBar(context, layout, backdrop, options.family);
  paintContent(layout.content);
  context.restore();
}

/** #rgb or #rrggbb as #rrggbb, or null. */
export function hexColor(text: string): string | null {
  const digits = text.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(digits)) return `#${digits}`;
  return /^[0-9a-f]{3}$/.test(digits) ? `#${[...digits].map((d) => d + d).join("")}` : null;
}
