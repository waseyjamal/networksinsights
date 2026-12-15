// Pure logic of Keyboard Tester: the full-size keyboard the page draws, keyed by the physical
// `KeyboardEvent.code` of each key (named after its place on a US keyboard, whatever the layout),
// and the record of a test: which keys were pressed, which are held now, the most held at once,
// and the latest events.

/** One key of the drawing: its code, its US legend and its place in key units (x and w in quarters). */
export interface Key {
  code: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How many events the log keeps. */
export const LOG_SIZE = 20;

const row = (y: number, start: number, keys: readonly (readonly [string, string, number?])[]) => {
  const out: Key[] = [];
  let x = start;
  for (const [code, label, w = 1] of keys) {
    if (code !== "") out.push({ code, label, x, y, w, h: 1 });
    x += w;
  }
  return out;
};

const letters = (codes: string) => [...codes].map((letter) => [`Key${letter}`, letter] as const);

/** The keys of a full-size ANSI keyboard, with the main block, the navigation keys and the numpad. */
export function layout(): Key[] {
  const keys: Key[] = [
    ...row(0, 0, [
      ["Escape", "Esc"],
      ["", "", 1],
      ["F1", "F1"],
      ["F2", "F2"],
      ["F3", "F3"],
      ["F4", "F4"],
      ["", "", 0.5],
      ["F5", "F5"],
      ["F6", "F6"],
      ["F7", "F7"],
      ["F8", "F8"],
      ["", "", 0.5],
      ["F9", "F9"],
      ["F10", "F10"],
      ["F11", "F11"],
      ["F12", "F12"],
    ]),
    ...row(1.25, 0, [
      ["Backquote", "`"],
      ...[..."1234567890"].map((digit) => [`Digit${digit}`, digit] as const),
      ["Minus", "-"],
      ["Equal", "="],
      ["Backspace", "Backspace", 2],
    ]),
    ...row(2.25, 0, [
      ["Tab", "Tab", 1.5],
      ...letters("QWERTYUIOP"),
      ["BracketLeft", "["],
      ["BracketRight", "]"],
      ["Backslash", "\\", 1.5],
    ]),
    ...row(3.25, 0, [
      ["CapsLock", "Caps Lock", 1.75],
      ...letters("ASDFGHJKL"),
      ["Semicolon", ";"],
      ["Quote", "'"],
      ["Enter", "Enter", 2.25],
    ]),
    ...row(4.25, 0, [
      ["ShiftLeft", "Shift", 2.25],
      ...letters("ZXCVBNM"),
      ["Comma", ","],
      ["Period", "."],
      ["Slash", "/"],
      ["ShiftRight", "Shift", 2.75],
    ]),
    ...row(5.25, 0, [
      ["ControlLeft", "Ctrl", 1.25],
      ["MetaLeft", "Win", 1.25],
      ["AltLeft", "Alt", 1.25],
      ["Space", "Space", 6.25],
      ["AltRight", "Alt", 1.25],
      ["MetaRight", "Win", 1.25],
      ["ContextMenu", "Menu", 1.25],
      ["ControlRight", "Ctrl", 1.25],
    ]),
    ...row(0, 15.25, [
      ["PrintScreen", "PrtSc"],
      ["ScrollLock", "ScrLk"],
      ["Pause", "Pause"],
    ]),
    ...row(1.25, 15.25, [
      ["Insert", "Ins"],
      ["Home", "Home"],
      ["PageUp", "PgUp"],
    ]),
    ...row(2.25, 15.25, [
      ["Delete", "Del"],
      ["End", "End"],
      ["PageDown", "PgDn"],
    ]),
    ...row(4.25, 16.25, [["ArrowUp", "↑"]]),
    ...row(5.25, 15.25, [
      ["ArrowLeft", "←"],
      ["ArrowDown", "↓"],
      ["ArrowRight", "→"],
    ]),
    ...row(1.25, 18.5, [
      ["NumLock", "Num"],
      ["NumpadDivide", "/"],
      ["NumpadMultiply", "*"],
      ["NumpadSubtract", "-"],
    ]),
    ...row(2.25, 18.5, [
      ["Numpad7", "7"],
      ["Numpad8", "8"],
      ["Numpad9", "9"],
    ]),
    ...row(3.25, 18.5, [
      ["Numpad4", "4"],
      ["Numpad5", "5"],
      ["Numpad6", "6"],
    ]),
    ...row(4.25, 18.5, [
      ["Numpad1", "1"],
      ["Numpad2", "2"],
      ["Numpad3", "3"],
    ]),
    ...row(5.25, 18.5, [
      ["Numpad0", "0", 2],
      ["NumpadDecimal", "."],
    ]),
    { code: "NumpadAdd", label: "+", x: 21.5, y: 2.25, w: 1, h: 2 },
    { code: "NumpadEnter", label: "Enter", x: 21.5, y: 4.25, w: 1, h: 2 },
  ];
  return keys;
}

/** The width and height of the drawing, in key units. */
export const SIZE = { width: 22.5, height: 6.25 } as const;

/** The keys a laptop or a compact keyboard usually lacks: the numpad. */
export function isNumpad(code: string): boolean {
  return code.startsWith("Numpad") || code === "NumLock";
}

export const LOCATIONS = ["Standard", "Left", "Right", "Numpad"] as const;

/** The name of `KeyboardEvent.location`. */
export function locationName(location: number): string {
  return LOCATIONS[location] ?? `Location ${location}`;
}

export interface Press {
  code: string;
  key: string;
  location: number;
  repeat: boolean;
}

export interface LogEntry extends Press {
  type: "down" | "up";
  at: number;
}

export interface TestState {
  /** Every code pressed since the test started. */
  tested: readonly string[];
  /** The codes held down now. */
  held: readonly string[];
  /** The most keys held down at the same time. */
  maxHeld: number;
  last: Press | null;
  log: readonly LogEntry[];
  /** Codes pressed that the drawing has no key for, such as media keys. */
  others: readonly string[];
}

export const EMPTY: TestState = {
  tested: [],
  held: [],
  maxHeld: 0,
  last: null,
  log: [],
  others: [],
};

const DRAWN = new Set(layout().map((key) => key.code));

/** The state after a key goes down. A repeat (the key held long enough to repeat) counts once. */
export function press(state: TestState, event: Press, at: number): TestState {
  const code = event.code || `Unidentified (${event.key})`;
  const held = state.held.includes(code) ? state.held : [...state.held, code];
  return {
    tested: state.tested.includes(code) ? state.tested : [...state.tested, code],
    held,
    maxHeld: Math.max(state.maxHeld, held.length),
    last: { ...event, code },
    log: [{ ...event, code, type: "down" as const, at }, ...state.log].slice(0, LOG_SIZE),
    others: DRAWN.has(code) || state.others.includes(code) ? state.others : [...state.others, code],
  };
}

/**
 * The state after a key comes up. A key seen only coming up still counts as tested: on Windows,
 * browsers get no key-down for Print Screen.
 */
export function release(state: TestState, event: Press, at: number): TestState {
  const code = event.code || `Unidentified (${event.key})`;
  const seen = state.tested.includes(code);
  return {
    ...state,
    tested: seen ? state.tested : [...state.tested, code],
    others:
      seen || DRAWN.has(code) || state.others.includes(code)
        ? state.others
        : [...state.others, code],
    held: state.held.filter((entry) => entry !== code),
    log: [{ ...event, code, type: "up" as const, at }, ...state.log].slice(0, LOG_SIZE),
  };
}

/** The state when the page loses focus: the browser sends no key-up then, so nothing is held. */
export function releaseAll(state: TestState): TestState {
  return state.held.length === 0 ? state : { ...state, held: [] };
}

/** How many of the drawn keys were tested, counting the numpad only when `withNumpad`. */
export function progress(state: TestState, withNumpad: boolean): { tested: number; total: number } {
  const keys = layout().filter((key) => withNumpad || !isNumpad(key.code));
  const tested = keys.filter((key) => state.tested.includes(key.code)).length;
  return { tested, total: keys.length };
}

/** The keys the browser may not let a page see, because the system or the browser keeps them. */
export const RESERVED_NOTE =
  "Some keys and combinations never reach a web page: Windows + L, Ctrl + Alt + Delete, Alt + Tab, the Fn key, and on some systems Print Screen and the media keys. A key that does not light up may be one of these, not a broken key.";
