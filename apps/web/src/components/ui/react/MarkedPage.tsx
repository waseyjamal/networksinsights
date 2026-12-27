import type { PageMark } from "../attrs";

export interface MarkedPageProps {
  /** Required. It is the `id` of the page. */
  id: string;
  label: string;
  /** The page picture; nothing shows an empty sheet. */
  src?: string | undefined;
  /** What the picture shows, for a screen reader. */
  alt: string;
  /** Width divided by height of the page as it is seen. */
  aspectRatio?: number | undefined;
  marks?: readonly PageMark[] | undefined;
}

/** A page picture with highlighted places: read only, so the marks are drawn and never focused. */
export function MarkedPage({
  id,
  label,
  src,
  alt,
  aspectRatio = 1 / Math.SQRT2,
  marks = [],
}: MarkedPageProps) {
  // Rounded to a hundredth of a percent, so a place is the same text on every render.
  const percent = (value: number) => `${Math.round(value * 10000) / 100}%`;
  return (
    <figure className="ni-markedpage">
      <figcaption className="ni-markedpage__label">{label}</figcaption>
      <div className="ni-markedpage__page" id={id} style={{ aspectRatio: String(aspectRatio) }}>
        {src && <img className="ni-markedpage__image" src={src} alt={alt} draggable={false} />}
        {marks.map((mark, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed ordered list
            key={index}
            className="ni-markedpage__mark"
            data-tone={mark.tone}
            data-active={mark.active ? "true" : undefined}
            aria-hidden="true"
            style={{
              left: percent(mark.x),
              top: percent(mark.y),
              width: percent(mark.width),
              height: percent(mark.height),
            }}
          />
        ))}
      </div>
    </figure>
  );
}
