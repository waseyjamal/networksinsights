import type { ReactNode } from "react";
import { cx } from "../attrs";

export interface ClockFaceProps {
  /** The id of the face, which can go full screen; the time is `<id>-time`. */
  id: string;
  /** What is being timed, above the digits. It names the face. */
  label: string;
  time: string;
  /** A line under the digits. */
  note?: string | undefined;
  /** "ringing" when the time is up. The words say it too, so it is never told by colour alone. */
  tone?: "plain" | "ringing" | undefined;
  className?: string | undefined;
  /** Controls under the digits, so they are there in full screen too. */
  children?: ReactNode;
}

/** Large digits with their controls: a countdown, a stopwatch or a clock. */
export function ClockFace({
  id,
  label,
  time,
  note,
  tone = "plain",
  className,
  children,
}: ClockFaceProps) {
  return (
    <section
      className={cx("ni-clock", className)}
      id={id}
      aria-labelledby={`${id}-label`}
      data-tone={tone}
    >
      <p className="ni-clock__label" id={`${id}-label`}>
        {label}
      </p>
      <p className="ni-clock__time" id={`${id}-time`}>
        {time}
      </p>
      <p className="ni-clock__note" id={`${id}-note`}>
        {note}
      </p>
      <div className="ni-clock__actions">{children}</div>
    </section>
  );
}
