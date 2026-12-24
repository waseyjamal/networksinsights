// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import { measurerFor } from "@networksinsights/tool-sdk/pdf-fonts";
import { fontsForText } from "@networksinsights/tool-sdk/pdf-marks";
import { drawPage, needsPassword, pdfjsOptions } from "@networksinsights/tool-sdk/pdfjs-worker";
import { embedFonts, pdfPainter } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import * as lib from "pdf-lib";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import {
  checkItems,
  checkPages,
  fieldRect,
  type Item,
  type Job,
  type JobResult,
  MESSAGES,
  optionsOf,
  PAPERS,
  type PageGeometry,
  type Paper,
  previewSize,
  printedMarks,
  seenMatrix,
  seenSize,
  tabOrder,
  toPdfBox,
  typedSize,
} from "./logic";

// The Web Worker of "Fillable PDF Form Creator" (ADR 0094). PDF.js draws the pages for the visitor to
// place fields on; pdf-lib writes the fields and prints the labels, with the Noto fonts this site serves;
// PDF.js then reads the finished form again, and it is given back only when every field is there.

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

const { PDFDict, PDFDocument, PDFHexString, PDFName } = lib;

async function load(bytes: ArrayBuffer): Promise<lib.PDFDocument> {
  let document: lib.PDFDocument;
  try {
    document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new ToolError(MESSAGES.unreadable);
  }
  if (document.isEncrypted) throw new ToolError(MESSAGES.encrypted);
  return document;
}

/** The PDF being worked on, kept open so each page is drawn without reading it again. */
let current: { task: PDFDocumentLoadingTask; document: PDFDocumentProxy } | null = null;

const openWithPdfjs = (bytes: Uint8Array) =>
  getDocument(pdfjsOptions(bytes) as Parameters<typeof getDocument>[0]);

/** The names the PDF's own fields have, and whether one of them is signed. */
function formOf(document: lib.PDFDocument): { names: string[]; signed: boolean } {
  const form = document.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (!form) return { names: [], signed: false };
  if (form.has(PDFName.of("XFA"))) throw new ToolError(MESSAGES.xfa);
  const fields = document.getForm().acroForm.getAllFields();
  return {
    // The part before a dot is a field too, so no new field may take its name.
    names: [
      ...new Set(
        fields.flatMap(([field]) => {
          const full = field.getFullyQualifiedName() ?? "";
          return [full, full.split(".")[0] ?? ""];
        }),
      ),
    ].filter((name) => name !== ""),
    signed: fields.some(
      ([field]) =>
        field.dict.lookup(PDFName.of("FT")) === PDFName.of("Sig") &&
        field.dict.has(PDFName.of("V")),
    ),
  };
}

async function open(file: Blob): Promise<JobResult> {
  await current?.task.destroy();
  current = null;
  const bytes = await file.arrayBuffer();
  const document = await load(bytes.slice(0));
  let pages: number;
  let found: ReturnType<typeof formOf>;
  try {
    pages = document.getPageCount();
    found = formOf(document);
  } catch (caught) {
    throw caught instanceof ToolError ? caught : new ToolError(MESSAGES.unreadable);
  }
  const problem = checkPages(pages);
  if (problem) throw new ToolError(problem);
  const task = openWithPdfjs(new Uint8Array(bytes));
  try {
    current = { task, document: await task.promise };
  } catch (caught) {
    await task.destroy();
    throw new ToolError(needsPassword(caught) ? MESSAGES.encrypted : MESSAGES.unreadable);
  }
  return { kind: "open", pages, ...found };
}

/** One blank page more: at the end of the PDF and as large as its last page, or a new PDF. */
async function blank(file: Blob | null, paper: Paper): Promise<Blob> {
  const document = file ? await load(await file.arrayBuffer()) : await PDFDocument.create();
  const count = document.getPageCount();
  const size = count > 0 ? seenSize(geometry(document.getPage(count - 1))) : PAPERS[paper];
  document.addPage([size.width, size.height]);
  return pdfBlob(await document.save());
}

const pdfBlob = (bytes: Uint8Array) =>
  new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

async function render(number: number): Promise<JobResult> {
  if (!current) throw new ToolError(MESSAGES.renderFailed);
  if (typeof OffscreenCanvas === "undefined") throw new ToolError(MESSAGES.noCanvas);
  const page = await current.document.getPage(number);
  try {
    const { width, height } = page.getViewport({ scale: 1 });
    const size = previewSize(width, height);
    const canvas = new OffscreenCanvas(size.width, size.height);
    await drawPage(page, canvas as unknown as Parameters<typeof drawPage>[1]);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    canvas.width = 0;
    canvas.height = 0;
    return { kind: "render", view: { page: number, blob, width, height } };
  } catch {
    throw new ToolError(MESSAGES.renderFailed);
  } finally {
    page.cleanup();
  }
}

function geometry(page: lib.PDFPage): PageGeometry {
  return { ...page.getCropBox(), rotation: page.getRotation().angle };
}

/** Writes one field, or one circle of a question, on its page. */
function addField(
  document: lib.PDFDocument,
  form: lib.PDFForm,
  groups: Map<string, lib.PDFRadioGroup>,
  item: Item,
): void {
  const page = document.getPage(item.page - 1);
  const where = geometry(page);
  const box = toPdfBox(item.box, where);
  const name = item.name.trim();
  const border = item.outline ? 1 : 0;
  // pdf-lib adds half the border on each side of the size it is given; the outline then ends where the
  // field does.
  const inset = { x: item.box.x, y: item.box.y, width: item.box.width, height: item.box.height };
  const seen = seenSize(where);
  if (border) {
    inset.x += border / 2 / seen.width;
    inset.y += border / 2 / seen.height;
    inset.width -= border / seen.width;
    inset.height -= border / seen.height;
  }
  const placed = toPdfBox(inset, where);
  const look = {
    x: placed.x,
    y: placed.y,
    width: Math.max(1, placed.width),
    height: Math.max(1, placed.height),
    rotate: lib.degrees(placed.rotate),
    borderWidth: border,
    // Named even when there is none: pdf-lib fills in white and black where a name is absent.
    backgroundColor: item.outline ? lib.rgb(1, 1, 1) : undefined,
    borderColor: item.outline ? lib.rgb(0, 0, 0) : undefined,
    textColor: lib.rgb(0, 0, 0),
  } as lib.PDFPageDrawRectangleOptions & Parameters<lib.PDFTextField["addToPage"]>[1];
  // The name again as the hint readers show and screen readers say.
  const describe = (dict: lib.PDFDict) => dict.set(PDFName.of("TU"), PDFHexString.fromText(name));

  switch (item.kind) {
    case "text": {
      const field = form.createTextField(name);
      if (item.required) field.enableRequired();
      if (item.multiline) field.enableMultiline();
      if (item.maxLength > 0) field.setMaxLength(item.maxLength);
      field.addToPage(page, look);
      field.setFontSize(typedSize(box.height, item.multiline));
      describe(field.acroField.dict);
      break;
    }
    case "check": {
      const field = form.createCheckBox(name);
      if (item.required) field.enableRequired();
      field.addToPage(page, look);
      describe(field.acroField.dict);
      break;
    }
    case "choice": {
      let field = groups.get(name);
      if (!field) {
        field = form.createRadioGroup(name);
        groups.set(name, field);
        describe(field.acroField.dict);
      }
      if (item.required) field.enableRequired();
      field.addOptionToPage(item.value.trim(), page, look);
      break;
    }
    case "list": {
      const field = form.createDropdown(name);
      if (item.required) field.enableRequired();
      field.setOptions(optionsOf(item));
      field.addToPage(page, look);
      field.setFontSize(typedSize(box.height, false));
      describe(field.acroField.dict);
      break;
    }
    case "sign": {
      // pdf-lib cannot make one: a field with no value, which a PDF reader offers to sign.
      const rect = fieldRect(item.box, where);
      const { context } = document;
      const dict = context.obj({
        Type: "Annot",
        Subtype: "Widget",
        FT: "Sig",
        F: 4,
        Ff: item.required ? 2 : 0,
        T: PDFHexString.fromText(name),
        Rect: [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height],
        P: page.ref,
      });
      describe(dict);
      const ref = context.register(dict);
      page.node.addAnnot(ref);
      form.acroForm.addField(ref);
      break;
    }
    case "label":
      break;
  }
}

/** Prints the labels and the signature lines over the pages they are on. */
async function print(document: lib.PDFDocument, items: readonly Item[]): Promise<void> {
  const printed = items.filter((item) => item.kind === "label" || item.kind === "sign");
  if (printed.length === 0) return;
  const keys = new Set<FontKey>();
  for (const item of printed)
    if (item.kind === "label")
      for (const key of fontsForText(item.value, item.bold ? "sans-bold" : "sans", item.bold))
        keys.add(key);
  // Letters a font lacks are looked for in the plain one.
  if (keys.size > 0) keys.add("sans");
  document.registerFontkit(fontkit);
  const fonts = await embedFonts(document, keys);
  const env = { measurer: measurerFor(fonts), tally: { missing: {} as Record<string, number> } };
  const paint = pdfPainter(lib, document, fonts);
  for (const number of new Set(printed.map((item) => item.page))) {
    const page = document.getPage(number - 1);
    const where = geometry(page);
    const marks = printedMarks(
      printed.filter((item) => item.page === number),
      seenSize(where),
      env,
    );
    page.pushOperators(
      lib.pushGraphicsState(),
      lib.concatTransformationMatrix(...seenMatrix(where)),
    );
    paint(marks, new Map(), page);
    page.pushOperators(lib.popGraphicsState());
  }
  const missing = Object.keys(env.tally.missing);
  if (missing.length > 0) throw new ToolError(MESSAGES.scripts(missing.join(", ")));
}

async function save(job: Extract<Job, { kind: "save" }>): Promise<JobResult> {
  const document = await load(await job.file.arrayBuffer());
  const { names } = formOf(document);
  const [problem] = checkItems(job.items, names);
  if (problem) throw new ToolError(problem.text);
  const items = tabOrder(job.items);
  await print(document, items);
  const form = document.getForm();
  const groups = new Map<string, lib.PDFRadioGroup>();
  for (const item of items) addField(document, form, groups, item);
  for (const number of new Set(items.map((item) => item.page))) {
    const { node } = document.getPage(number - 1);
    // Tab goes line by line, unless the PDF says otherwise already.
    if (!node.has(PDFName.of("Tabs"))) node.set(PDFName.of("Tabs"), PDFName.of("R"));
  }
  if (job.title && !document.getTitle()) document.setTitle(job.title);
  const bytes = await document.save();
  const wanted = new Set(
    items.filter((item) => item.kind !== "label").map((item) => item.name.trim()),
  );
  const task = openWithPdfjs(bytes.slice());
  try {
    const found = await (await task.promise).getFieldObjects();
    if ([...wanted].some((name) => !found?.has(name))) throw new ToolError(MESSAGES.notVerified);
  } finally {
    await task.destroy();
  }
  return { kind: "save", blob: pdfBlob(bytes), fields: wanted.size };
}

defineWorker<Job, JobResult>(async (job) => {
  if (job.kind === "open") return await open(job.file);
  if (job.kind === "render") return await render(job.page);
  try {
    if (job.kind === "blank") return { kind: "blank", blob: await blank(job.file, job.paper) };
    return await save(job);
  } catch (caught) {
    throw caught instanceof ToolError ? caught : new ToolError(MESSAGES.failed);
  }
});
