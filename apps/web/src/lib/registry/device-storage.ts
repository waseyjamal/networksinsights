// The device-storage rule for tool code (ADR 0086): a tool keeps something in the visitor's browser
// only through openDeviceStore() from @ui, only when its manifest declares `keeps`, and only under
// its own id. Tool code never names the browser's storage APIs itself, so nothing can be kept that
// the privacy page does not list.
//
// Like safe-rendering.ts it reads the syntax, not the types, so a comment or a string that mentions
// localStorage is never reported.

import ts from "typescript";

/** Browser APIs that keep data between visits, as identifiers or properties. */
const STORAGE_NAMES = new Set([
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "caches",
  "cookieStore",
  "getDirectory",
]);

export interface DeviceStorageUse {
  /** Problems as sentences with a line number; empty when the file is clean. */
  problems: string[];
  /** True when the file calls openDeviceStore() correctly. */
  opensStore: boolean;
}

/**
 * Checks one tool source. `toolId` is the folder's id; `keeps` says whether the manifest declares
 * what the tool keeps.
 */
export function checkDeviceStorage(
  source: string,
  fileName: string,
  toolId: string,
  keeps: boolean,
): DeviceStorageUse {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.ESNext, true, kind);
  const problems: string[] = [];
  let opensStore = false;
  const report = (node: ts.Node, what: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    problems.push(`line ${line + 1}: ${what}`);
  };

  const visit = (node: ts.Node) => {
    // localStorage, window.localStorage, self.indexedDB, navigator.storage.getDirectory()
    if (ts.isIdentifier(node) && STORAGE_NAMES.has(node.text)) {
      const parent = node.parent;
      const isDeclarationName =
        parent !== undefined &&
        (ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) &&
        parent.name === node;
      if (!isDeclarationName) {
        report(node, `uses ${node.text}; keep data only through openDeviceStore() from @ui`);
      }
    }
    // document.cookie
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "cookie" &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "document"
    ) {
      report(node, "uses document.cookie; the site sets no cookies");
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "openDeviceStore"
    ) {
      const [first] = node.arguments;
      if (!keeps) {
        report(node, "calls openDeviceStore() but the manifest declares no keeps");
      } else if (first === undefined || !ts.isStringLiteral(first) || first.text !== toolId) {
        report(node, `must call openDeviceStore("${toolId}"), with this tool's own id as a string`);
      } else {
        opensStore = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { problems, opensStore };
}

export const DEVICE_STORAGE_FILES = ["ui.tsx", "logic.ts", "worker.ts"] as const;
