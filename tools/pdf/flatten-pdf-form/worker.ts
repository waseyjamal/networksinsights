import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  concatTransformationMatrix,
  drawObject,
  PDFArray,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  type PDFField,
  type PDFFont,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFStream,
  PDFTextField,
  popGraphicsState,
  pushGraphicsState,
  StandardFonts,
} from "pdf-lib";
import {
  boxOf,
  type FieldInfo,
  type FieldKind,
  type Flattened,
  type Form,
  isShown,
  type Job,
  type JobResult,
  MESSAGES,
  placement,
} from "./logic";

// The Web Worker of "Flatten PDF Form" (ADR 0051, ADR 0057). pdf-lib reads the form. Flattening
// draws each visible field's look (its normal appearance stream, for a check box or radio button
// the one of its current state) onto its page, placed as PDF readers place it, then removes every
// field and its widget, and the form itself, so nothing is left to edit. A field without a look,
// or in a PDF that asks readers to draw the looks themselves, gets one drawn first with Helvetica;
// where Helvetica has no letters for its text, its existing look is kept and the page says so. An
// XFA form is removed too, since readers that know XFA would show it instead.

async function load(file: Blob): Promise<PDFDocument> {
  let document: PDFDocument;
  try {
    document = await PDFDocument.load(await file.arrayBuffer(), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    if (document.isEncrypted) throw new ToolError(MESSAGES.encrypted);
    document.getPageCount();
  } catch (caught) {
    throw caught instanceof ToolError ? caught : new ToolError(MESSAGES.unreadable);
  }
  return document;
}

function kindOf(field: PDFField): FieldKind {
  if (field instanceof PDFTextField) return "text";
  if (field instanceof PDFCheckBox) return "checkbox";
  if (field instanceof PDFRadioGroup) return "radio";
  if (field instanceof PDFDropdown) return "dropdown";
  if (field instanceof PDFOptionList) return "list";
  if (field instanceof PDFButton) return "button";
  if (field instanceof PDFSignature) return "signature";
  return "other";
}

function fieldValue(field: PDFField): string {
  try {
    if (field instanceof PDFTextField) return field.getText() ?? "";
    if (field instanceof PDFCheckBox) return field.isChecked() ? "on" : "";
    if (field instanceof PDFRadioGroup) return field.getSelected() ?? "";
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      return field.getSelected().join(", ");
    }
    if (field instanceof PDFSignature) {
      return field.acroField.dict.has(PDFName.of("V")) ? "signed" : "";
    }
  } catch {
    // A value pdf-lib cannot read is shown as empty; the field is still flattened.
  }
  return "";
}

/**
 * Whether the PDF holds an XFA form. Asked of the catalog before pdf-lib's getForm(), which
 * removes XFA data the first time it is called.
 */
function hasXfa(document: PDFDocument): boolean {
  const acroForm = document.catalog.lookup(PDFName.of("AcroForm"));
  return acroForm instanceof PDFDict && acroForm.has(PDFName.of("XFA"));
}

function readForm(document: PDFDocument): Form {
  const xfa = hasXfa(document);
  const form = document.getForm();
  const fields: FieldInfo[] = form.getFields().map((field) => ({
    name: field.getName(),
    kind: kindOf(field),
    value: fieldValue(field),
  }));
  return {
    pages: document.getPageCount(),
    fields,
    hasXfa: xfa,
    signed: fields.some((field) => field.kind === "signature" && field.value !== ""),
  };
}

const numbers = (value: unknown): number[] =>
  value instanceof PDFArray
    ? value.asArray().map((item) => (item instanceof PDFNumber ? item.asNumber() : 0))
    : [];

/** The annotation flags of a widget. */
function flagsOf(dict: PDFDict): number {
  const flags = dict.lookup(PDFName.of("F"));
  return flags instanceof PDFNumber ? flags.asNumber() : 0;
}

/**
 * The appearance stream a reader shows for this widget now, or null when it has none: its normal
 * appearance, or for a check box or radio button the one its state (AS) names, "Off" without one.
 */
function appearanceOf(document: PDFDocument, widget: PDFDict): PDFRef | null {
  const ap = widget.lookup(PDFName.of("AP"));
  if (!(ap instanceof PDFDict)) return null;
  let normal = ap.get(PDFName.of("N"));
  const resolved = normal instanceof PDFRef ? document.context.lookup(normal) : normal;
  if (resolved instanceof PDFDict && !(resolved instanceof PDFStream)) {
    const state = widget.lookup(PDFName.of("AS"));
    normal = resolved.get(state instanceof PDFName ? state : PDFName.of("Off"));
  }
  if (!(normal instanceof PDFRef)) return null;
  return document.context.lookup(normal) instanceof PDFStream ? normal : null;
}

const isWidget = (dict: PDFDict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("Widget");

/** Widget annotations still on the pages of a document. */
function widgetsOnPages(document: PDFDocument): number {
  let count = 0;
  for (const page of document.getPages()) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let index = 0; index < annots.size(); index++) {
      const item = annots.lookup(index);
      if (item instanceof PDFDict && isWidget(item)) count++;
    }
  }
  return count;
}

function flatten(
  document: PDFDocument,
  helvetica: PDFFont,
  xfaRemoved: boolean,
): Omit<Flattened, "fieldsLeft"> {
  const form = document.getForm();
  const fields = form.getFields();
  if (form.hasXFA()) form.deleteXFA();
  const signatureRemoved = fields.some(
    (field) => field instanceof PDFSignature && field.acroField.dict.has(PDFName.of("V")),
  );
  const needAppearances =
    form.acroForm.dict.lookup(PDFName.of("NeedAppearances"))?.toString() === "true";

  // 1. Looks drawn anew where the PDF has none, or asked readers to draw them.
  let redrawn = 0;
  const oldLook: string[] = [];
  const empty: string[] = [];
  for (const field of fields) {
    if (
      !(field instanceof PDFTextField) &&
      !(field instanceof PDFDropdown) &&
      !(field instanceof PDFOptionList) &&
      !(field instanceof PDFCheckBox) &&
      !(field instanceof PDFRadioGroup)
    ) {
      continue;
    }
    const readerDraws =
      needAppearances &&
      (field instanceof PDFTextField ||
        field instanceof PDFDropdown ||
        field instanceof PDFOptionList);
    if (!readerDraws && !field.needsAppearancesUpdate()) continue;
    try {
      if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
        field.defaultUpdateAppearances();
      } else {
        field.defaultUpdateAppearances(helvetica);
      }
      redrawn++;
    } catch {
      const looks = field.acroField
        .getWidgets()
        .some((widget) => appearanceOf(document, widget.dict) !== null);
      (looks ? oldLook : empty).push(field.getName());
    }
  }

  // 2. Each page's visible widgets (a field's, or one left without a field) drawn onto it after
  // the page's own content, which is first wrapped in its own graphics state so nothing it leaves
  // changed moves them; then every widget is removed from the page.
  for (const page of document.getPages()) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    const kept: ReturnType<PDFArray["asArray"]> = [];
    let wrapped = false;
    for (const item of annots.asArray()) {
      const dict = item instanceof PDFRef ? document.context.lookup(item) : item;
      if (!(dict instanceof PDFDict) || !isWidget(dict)) {
        kept.push(item);
        continue;
      }
      const look = isShown(flagsOf(dict)) ? appearanceOf(document, dict) : null;
      const stream = look ? document.context.lookup(look) : null;
      if (!look || !(stream instanceof PDFStream)) continue;
      const place = placement(
        boxOf(numbers(dict.lookup(PDFName.of("Rect")))),
        numbers(stream.dict.lookup(PDFName.of("BBox"))),
        numbers(stream.dict.lookup(PDFName.of("Matrix"))),
      );
      if (!place) continue;
      if (!wrapped) {
        page.node.normalize();
        const start = document.context.register(
          document.context.contentStream([pushGraphicsState()]),
        );
        const end = document.context.register(document.context.contentStream([popGraphicsState()]));
        page.node.wrapContentStreams(start, end);
        wrapped = true;
      }
      const name = page.node.newXObject("FlatWidget", look);
      page.pushOperators(
        pushGraphicsState(),
        concatTransformationMatrix(...place),
        drawObject(name),
        popGraphicsState(),
      );
    }
    if (kept.length === 0) page.node.delete(PDFName.of("Annots"));
    else page.node.set(PDFName.of("Annots"), document.context.obj(kept));
  }

  // 3. The form itself is removed, so no reader offers its fields again.
  document.catalog.delete(PDFName.of("AcroForm"));

  return {
    fields: fields.length,
    redrawn,
    oldLook,
    empty,
    xfaRemoved,
    signatureRemoved,
  };
}

defineWorker<Job, JobResult>(async (job, { progress }) => {
  const document = await load(job.file);
  const form = readForm(document);
  if (form.fields.length === 0) throw new ToolError(MESSAGES.noFields);
  if (job.kind === "open") return { kind: "open", form };

  progress({ done: 0, total: 2, stage: "Flattening the form" });
  let saved: Uint8Array;
  let result: Omit<Flattened, "fieldsLeft">;
  try {
    result = flatten(document, await document.embedFont(StandardFonts.Helvetica), form.hasXfa);
    // pdf-lib must not draw the field looks again on save: the form is gone.
    saved = await document.save({ updateFieldAppearances: false });
  } catch (caught) {
    throw caught instanceof ToolError ? caught : new ToolError(MESSAGES.failed);
  }
  progress({ done: 1, total: 2, stage: "Checking the new file" });
  const blob = new Blob([saved as BlobPart], { type: "application/pdf" });
  // Read the saved file back, so the page reports what is really in it.
  const check = await load(blob);
  const left =
    (check.catalog.has(PDFName.of("AcroForm")) ? check.getForm().getFields().length : 0) +
    widgetsOnPages(check);
  progress({ done: 2, total: 2, stage: "Done" });
  return { kind: "flatten", blob, result: { ...result, fieldsLeft: left } };
});
