// The build of 7z-wasm the tool ships (ADR 0101). The package types only its main entry, and its ES
// module names 7zz.wasm in a way that makes Vite emit a second copy of the file served from /vendor/.
declare module "7z-wasm/7zz.umd.js" {
  export { default } from "7z-wasm";
}
