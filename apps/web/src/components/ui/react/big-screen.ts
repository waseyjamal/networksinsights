// The big screen and the second window (ADR 0104): `import { BigScreen } from "@ui/big-screen"`.
// Everything in index.ts is one file that every tool page downloads. These two parts are for the few
// tools that are read from across a room, so they have their own entry and only those pages load them.

export { BigScreen, type BigScreenProps } from "./BigScreen";
export { type SecondScreen, useSecondScreen } from "./second-screen-hook";
