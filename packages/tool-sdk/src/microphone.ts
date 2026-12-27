// What the tools that listen to a microphone on their page share (ADR 0085, ADR 0101): the words for
// every way a microphone can fail, and how long to wait for the browser's sound to start. Pure. A
// tool's page may ask for the microphone only because its manifest grants it for that page alone.

export const MICROPHONE_MESSAGES = {
  notSupported:
    "This browser cannot use a microphone from a web page. Try a current version of Chrome, Edge, Firefox or Safari.",
  denied:
    "The microphone was not allowed. Allow it for this site from the microphone or lock icon in your browser's address bar, then press Start microphone again. If you allowed it, check that your system lets the browser use the microphone.",
  notFound:
    "No microphone was found. Check that one is connected and switched on, and that your system lets the browser use it.",
  busy: "The microphone is in use or could not be started. Close the other apps and tabs that may be using it, such as a video call, then try again.",
  failed: "The microphone could not be started. Try again, or choose another microphone.",
  ended:
    "The microphone stopped sending sound. It may have been unplugged, switched off or taken by another app.",
} as const;

export type MicrophoneProblem = keyof typeof MICROPHONE_MESSAGES;

/** The message for an error thrown by getUserMedia, from its DOMException name. */
export function microphoneProblem(name: string): MicrophoneProblem {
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

/**
 * How long the page waits for the browser to start running sound (its AudioContext) before it says
 * that it cannot measure. Measured on Linux without a sound output: Firefox keeps the context
 * suspended for good, and even a plain oscillator then reads as silence.
 */
export const SOUND_START_MS = 2000;
