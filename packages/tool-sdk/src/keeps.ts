// What a tool keeps in the visitor's browser between visits (ADR 0086).
//
// The site stores one item of its own, the theme. A tool may keep more only when its manifest says
// what, in `keeps`, and then only under the one key derived here from its id: the tool cannot pick
// a key, so it cannot read another tool's data or the theme. The privacy page, the tool's Quick
// facts and the check:tools gate all read the same field, so nobody writes the sentence by hand.
//
// This file imports nothing, so the page, the runtime helper and the scripts can all use it.

/** Every tool key starts with this; nothing else on the site does. */
export const DEVICE_STORE_PREFIX = "ni-tool-";

/** The words after "your": lowercase, plural or mass nouns such as "notes" or "saved wheels". */
export const KEEPS_WHAT = /^your [a-z][a-z' -]{1,38}[a-z]$/;

/** What a tool keeps on the visitor's device. */
export interface ToolKeeps {
  /** What is kept, as the privacy page names it: "your notes". */
  what: string;
}

/** The one local-storage key a tool may use: `ni-tool-<id>`. */
export function deviceStoreKey(id: string): string {
  return `${DEVICE_STORE_PREFIX}${id}`;
}

/** "Your notes, in this browser only, until you delete them": the Quick fact's value. */
export function keptSentence(keeps: ToolKeeps): string {
  // "your notes" are deleted, "your family tree" is.
  const it = keeps.what.endsWith("s") ? "them" : "it";
  return `${keeps.what.charAt(0).toUpperCase()}${keeps.what.slice(1)}, in this browser only, until you delete ${it}`;
}
