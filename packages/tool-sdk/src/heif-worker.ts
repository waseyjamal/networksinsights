// Decoding HEIC and HEIF photos with libheif (ADR 0060, ADR 0099), for the worker.ts of a tool, which
// hands in `libheif-js/libheif-wasm/libheif.js`. The .wasm file is fetched unmodified from this site
// on the first photo. The photo comes back upright: libheif applies its rotation and mirroring.

import { LIBHEIF_ASSETS } from "./heif";

// Web APIs a worker has; the SDK compiles against plain ES, so they are described here.
declare const self: { location: { origin: string } };
declare const console: { log: (...data: unknown[]) => void };
declare const URL: new (path: string, base: string) => { href: string };

interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  has_alpha_channel(): boolean;
  display(
    target: { data: Uint8ClampedArray; width: number; height: number },
    done: (result: unknown) => void,
  ): void;
  handle: number;
}

interface Libheif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[]; decoder: number | null };
  heif_image_handle_release(handle: number): void;
  heif_context_free(context: number): void;
}

export interface HeifPixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  alpha: boolean;
}

/**
 * A function that gives the pixels of a photo's primary image, or undefined when libheif cannot decode
 * them. `check` sees the size first and throws when it is too large.
 */
export function heifDecoder(createLibheif: unknown) {
  let loading: Promise<Libheif> | undefined;

  const libheif = (): Promise<Libheif> => {
    loading ??= new Promise<Libheif>((resolve, reject) => {
      // Emscripten fills in the object it is given and calls onRuntimeInitialized, which can happen
      // before the factory returns: resolve with that object, not with the return value.
      const options: { [key: string]: unknown; onRuntimeInitialized?: () => void } = {
        locateFile: (name: string) =>
          new URL(`${LIBHEIF_ASSETS}${name}`, self.location.origin).href,
        onAbort: () => reject(new Error("libheif did not start")),
        print: () => {},
        printErr: () => {},
      };
      options.onRuntimeInitialized = () => resolve(options as unknown as Libheif);
      (createLibheif as (options: object) => unknown)(options);
    }).catch((caught) => {
      loading = undefined;
      throw caught;
    });
    return loading;
  };

  return async (
    bytes: Uint8Array,
    check: (width: number, height: number) => void,
  ): Promise<HeifPixels | undefined> => {
    let heif: Libheif;
    try {
      heif = await libheif();
    } catch {
      return;
    }
    const decoder = new heif.HeifDecoder();
    // libheif logs its own failures with console.log; the visitor sees our message instead.
    const log = console.log;
    console.log = () => {};
    try {
      const images = decoder.decode(bytes);
      try {
        const image = images.find((candidate) => candidate.is_primary()) ?? images[0];
        if (!image) return;
        const width = image.get_width();
        const height = image.get_height();
        check(width, height);
        const target = { data: new Uint8ClampedArray(width * height * 4), width, height };
        const shown = await new Promise<unknown>((resolve) => image.display(target, resolve));
        if (!shown) return;
        return { ...target, alpha: image.has_alpha_channel() };
      } finally {
        for (const image of images) heif.heif_image_handle_release(image.handle);
      }
    } finally {
      console.log = log;
      if (decoder.decoder) heif.heif_context_free(decoder.decoder);
      decoder.decoder = null;
    }
  };
}
