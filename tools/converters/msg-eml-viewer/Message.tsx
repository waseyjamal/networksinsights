import { safeUrl } from "@ui";
import {
  type CSSProperties,
  createElement,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ShownFile, ViewNode } from "./logic";

// Draws the safe view of a message (view.ts) as React elements: its tree holds only elements and styles
// from a list, its text is text, and its pictures are the email's own attachments (ADR 0050, ADR 0094).

/** An address in memory for each picture the message shows; given back when the message changes. */
function usePictures(files: readonly ShownFile[], wanted: readonly number[]): Map<number, string> {
  const [urls, setUrls] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    const made = new Map<number, string>();
    for (const index of wanted) {
      const file = files[index];
      if (file)
        made.set(
          index,
          URL.createObjectURL(new Blob([file.bytes], file.type ? { type: file.type } : {})),
        );
    }
    setUrls(made);
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
    };
  }, [files, wanted]);
  return urls;
}

function picturesOf(nodes: readonly ViewNode[], found = new Set<number>()): Set<number> {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    if (node.picture !== undefined) found.add(node.picture);
    picturesOf(node.children, found);
  }
  return found;
}

function draw(node: ViewNode, key: number, urls: ReadonlyMap<number, string>): ReactNode {
  if (typeof node === "string") return node;
  const { tag } = node;
  // view.ts lets only known names and values through.
  const style = node.style as CSSProperties;
  if (tag === "br" || tag === "hr") return createElement(tag, { key, style });
  if (tag === "img") {
    const src = urls.get(node.picture ?? -1);
    return src ? <img key={key} src={src} alt={node.alt ?? ""} style={style} /> : null;
  }
  const children = node.children.map((child, index) => draw(child, index, urls));
  if (tag === "a") {
    const href = safeUrl(node.href ?? "");
    if (!href) return <span key={key}>{children}</span>;
    return (
      <a
        key={key}
        href={href}
        title={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        // The site's link colour is for the page's own ground; here a link takes the text's around it.
        className="text-inherit underline"
        style={style}
      >
        {children}
      </a>
    );
  }
  return createElement(
    tag,
    {
      key,
      style,
      ...(node.span === undefined ? {} : { colSpan: node.span }),
      ...(node.rows === undefined ? {} : { rowSpan: node.rows }),
    },
    ...children,
  );
}

export function Message({
  nodes,
  files,
}: {
  nodes: readonly ViewNode[];
  files: readonly ShownFile[];
}) {
  const wanted = useMemo(() => [...picturesOf(nodes)], [nodes]);
  const urls = usePictures(files, wanted);
  return <>{nodes.map((node, index) => draw(node, index, urls))}</>;
}
