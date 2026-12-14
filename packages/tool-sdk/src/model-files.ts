// The files of an AI model served from this site (ADR 0066, ADR 0068, ADR 0084): each one checked by
// its size and SHA-256 before use, and a model over 25 MiB served as byte-exact parts that are
// joined and checked again. Shared by the tools that run a model, through Whisper's module and
// on their own. Pure: it imports nothing and touches no DOM, network or Node API, so a tool's
// logic.ts may re-export it; each worker.ts fetches the files.

export interface ModelFile {
  url: string;
  sha256: string;
  bytes: number;
}

/** Lowercase hex of a digest. */
export function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** True when a file has the stated size and SHA-256 (hex, any case). */
export function matches(file: { sha256: string; bytes: number }, length: number, hex: string) {
  return length === file.bytes && hex.toLowerCase() === file.sha256;
}

/** Where a file of `total` bytes is cut into `count` parts: the first parts take the extra byte. */
export function splitPoints(total: number, count: number): number[] {
  const points: number[] = [];
  let at = 0;
  for (let i = 0; i < count - 1; i++) {
    at += Math.ceil((total - at) / (count - i));
    points.push(at);
  }
  return points;
}

/** The parts, joined in order into one new buffer. */
export function joinParts(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The sum of the files' sizes: what a download of them fetches. */
export const totalBytes = (files: readonly { bytes: number }[]) =>
  files.reduce((sum, file) => sum + file.bytes, 0);
