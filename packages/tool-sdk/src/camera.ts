// What the tools that use the camera share (ADR 0079, ADR 0104): the words for every way a camera can
// fail, from the name of the browser's error. Webcam Test and Test Paper Checker use it. Pure.

export const CAMERA_MESSAGES = {
  notSupported:
    "This browser cannot use a camera from a web page. Try a current version of Chrome, Edge, Firefox or Safari.",
  denied:
    "The camera was not allowed. Allow it for this site from the camera or lock icon in your browser's address bar, then press Start camera again. If you allowed it, check that your system lets the browser use the camera.",
  notFound:
    "No camera was found. Check that one is connected and switched on, and that your system lets the browser use it.",
  busy: "The camera is in use or could not be started. Close the other apps and tabs that may be using it, such as a video call or the camera app, then try again.",
  failed: "The camera could not be started. Try again, or choose another camera.",
  ended:
    "The camera stopped sending pictures. It may have been unplugged, switched off or taken by another app.",
} as const;

export type CameraProblem = keyof typeof CAMERA_MESSAGES;

/** The message for an error thrown by getUserMedia, from its DOMException name. */
export function cameraProblem(name: string): CameraProblem {
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "notFound";
    case "NotReadableError":
    case "AbortError":
      return "busy";
    default:
      return "failed";
  }
}
