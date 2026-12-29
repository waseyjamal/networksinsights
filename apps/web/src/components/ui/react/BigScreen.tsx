import { type ReactNode, useEffect, useRef } from "react";
import { cx } from "../attrs";

// A stage that is read from across a room (ADR 0104). In the page it is a box like any other. Filled,
// it is a modal dialog: the browser puts it above everything, keeps Tab inside it and makes the page
// behind it inert. Full screen is asked for as well, where a page may have it (not on an iPhone).

export interface BigScreenProps {
  /** The id of the stage. The button that fills it has the id `<id>-toggle`. */
  id: string;
  label: string;
  /** Whether the stage fills the window. */
  filled: boolean;
  /** The visitor left with Esc or the browser's own way out of full screen. */
  onLeave?: (() => void) | undefined;
  /** False for a window that is nothing but the stage: it cannot be left, and asks for nothing. */
  fullScreen?: boolean | undefined;
  className?: string | undefined;
  children: ReactNode;
}

export function BigScreen({
  id,
  label,
  filled,
  onLeave,
  fullScreen = true,
  className,
  children,
}: BigScreenProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  useEffect(() => {
    if (!filled) return;
    dialog.current?.showModal();
    if (!fullScreen) return;
    let entered = false;
    const changed = () => {
      if (document.fullscreenElement === stage.current) entered = true;
      else if (entered) leave.current?.();
    };
    document.addEventListener("fullscreenchange", changed);
    // Refused or missing: the stage still fills the window.
    stage.current?.requestFullscreen?.().catch(() => {});
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      // The stage is back in the page after this render; so is the button that filled it.
      requestAnimationFrame(() => document.getElementById(`${id}-toggle`)?.focus());
    };
  }, [filled, fullScreen, id]);

  const body = (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form, and this is a stage
    <div
      ref={stage}
      id={id}
      role="group"
      aria-label={label}
      className={cx("ni-bigscreen", className)}
      data-filled={filled}
    >
      {children}
    </div>
  );
  if (!filled) return body;
  return (
    <dialog
      ref={dialog}
      className="ni-bigscreen__window"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        if (fullScreen) onLeave?.();
      }}
    >
      {body}
    </dialog>
  );
}
