// Pure logic of "Screenshot Beautifier" (ADR 0099): the kinds of file it saves and how large the
// result gets, with no DOM, no network and no top-level statements (docs/tool-contract.md). The frame
// and the background come from `@networksinsights/tool-sdk/backdrop`; ui.tsx draws them on a canvas.

import {
  type BackdropChoice,
  backdropFor,
  type Layout,
  layOut,
  safeScale,
} from "@networksinsights/tool-sdk/backdrop";
import { safeFilename } from "@networksinsights/tool-sdk/download";
import { baseName } from "@networksinsights/tool-sdk/picture-input";

export const FORMATS = {
  png: { mime: "image/png", label: "PNG, exact" },
  jpg: { mime: "image/jpeg", label: "JPG, smaller file" },
  webp: { mime: "image/webp", label: "WebP, smaller file" },
} as const;
export type Format = keyof typeof FORMATS;
export const FORMAT_IDS = Object.keys(FORMATS) as [Format, ...Format[]];

/** JPG and WebP are saved at this quality: our own choice, high because letters show every loss. */
export const QUALITY = 0.92;

export const MESSAGES = {
  failed: "The picture could not be saved. Try PNG.",
  noWebp: "This browser cannot write WebP, so the picture was saved as PNG.",
  copied: "Picture copied. Paste it where you need it.",
  notCopied: "This browser did not allow copying a picture. Save it instead.",
  noPicture: "There is no picture in what you pasted.",
} as const;

export interface Plan {
  layout: Layout;
  /** Below 1 when the result would be larger than every browser can save. */
  scale: number;
  width: number;
  height: number;
}

/** The size of the result for a screenshot: its own pixels, with the edge around it. */
export function planFor(picture: { width: number; height: number }, choice: BackdropChoice): Plan {
  const layout = layOut(picture, backdropFor(choice));
  const scale = safeScale(layout.width, layout.height, 1);
  return {
    layout,
    scale,
    width: Math.max(1, Math.floor(layout.width * scale)),
    height: Math.max(1, Math.floor(layout.height * scale)),
  };
}

/** "Screenshot 12.png" becomes "Screenshot 12-framed.png". */
export const outputName = (name: string, format: Format) =>
  safeFilename(`${baseName(name)}-framed.${format}`, { extension: format, fallback: "screenshot" });
