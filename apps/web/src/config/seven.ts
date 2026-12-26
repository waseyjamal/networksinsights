// Where 7-Zip's WebAssembly is served on this site (ADR 0101). The route
// `pages/vendor/7z-wasm/[...path].ts` copies it, unmodified and as its own file, from the installed
// 7z-wasm, so a visitor can see it is the published build and replace it.

/** Matches `7z-wasm` in tools/package.json. A test keeps the two in step. */
export const SEVEN_VERSION = "1.2.0";

export const SEVEN_BASE = `/vendor/7z-wasm/${SEVEN_VERSION}/`;

/** Package path to published name. Both licences go with the binary, as `.txt`. */
export const SEVEN_FILES = {
  "7zz.wasm": "7zz.wasm",
  "License.txt": "License.txt",
  "unRarLicense.txt": "unRarLicense.txt",
} as const;
