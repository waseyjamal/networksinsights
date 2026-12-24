// Writes a PowerPoint file (ECMA-376, PresentationML): one blank layout, one slide for each page, its
// picture behind and its text boxes over it. Pure: it gives the parts, worker.ts zips them.

import { escapeXml, removeInvalidXmlChars } from "@networksinsights/tool-sdk/xml";
import { metricsOf, type Run, type TextBox, type TextLine } from "./logic";

export interface Picture {
  type: "png" | "jpeg";
  bytes: Uint8Array;
}

export interface Slide {
  /** The page in points. */
  width: number;
  height: number;
  /** What is behind the text: a picture, or one colour. */
  behind: { picture: Picture } | { color: string };
  boxes: TextBox[];
}

const EMU = 12700;
/** PowerPoint takes slides from 1 to 56 inches a side. */
const SMALLEST = 72;
const LARGEST = 56 * 72;

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NO_TURN =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const words = (text: string) => escapeXml(removeInvalidXmlChars(text));

const relations = (list: readonly [type: string, target: string][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${type.includes(":") ? type : `${REL}/${type}`}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;

/** The size of all slides, from the first page, and how much pages are scaled to fit it. */
export function deckSize(first: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const longest = Math.max(first.width, first.height);
  const shortest = Math.min(first.width, first.height);
  const scale =
    longest > LARGEST ? LARGEST / longest : shortest < SMALLEST ? SMALLEST / shortest : 1;
  const fit = (side: number) => Math.min(LARGEST, Math.max(SMALLEST, side * scale));
  return { width: fit(first.width), height: fit(first.height) };
}

function runXml(run: Run, scale: number, rtl: boolean): string {
  const face = words(run.family);
  const size = Math.min(400_000, Math.max(100, Math.round(run.size * scale * 100)));
  return `<a:r><a:rPr lang="en-US" sz="${size}"${run.bold ? ' b="1"' : ""}${run.italic ? ' i="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${run.color}"/></a:solidFill><a:latin typeface="${face}"/><a:ea typeface="${face}"/><a:cs typeface="${face}"/>${rtl ? '<a:rtl val="1"/>' : ""}</a:rPr><a:t>${words(run.text)}</a:t></a:r>`;
}

function lineXml(line: TextLine, box: TextBox, scale: number): string {
  let biggest = { size: 0, family: "Arial" };
  for (const run of line.runs) if (run.size > biggest.size) biggest = run;
  const natural = metricsOf(biggest.family)[1] * biggest.size;
  const alignment = { left: "l", center: "ctr", right: "r" }[box.align];
  // Wider lines than the font's own get space before them; tighter ones a smaller line.
  const spacing =
    line.step === 0
      ? ""
      : line.step >= natural
        ? `<a:spcBef><a:spcPts val="${Math.round((line.step - natural) * scale * 100)}"/></a:spcBef>`
        : `<a:lnSpc><a:spcPct val="${Math.round((line.step / natural) * 100_000)}"/></a:lnSpc>`;
  const margin = box.align === "left" ? Math.max(0, line.indent) : 0;
  const left = Math.round(margin * scale * EMU);
  const attributes = `marL="${left}" indent="${line.bullet ? -left : 0}" algn="${alignment}"${box.rtl ? ' rtl="1"' : ""}`;
  const bullet = line.bullet
    ? `<a:buFont typeface="Arial"/><a:buChar char="${words(line.bullet)}"/>`
    : "<a:buNone/>";
  return `<a:p><a:pPr ${attributes}>${spacing}${bullet}</a:pPr>${line.runs
    .map((run) => runXml(run, scale, box.rtl))
    .join("")}</a:p>`;
}

/** Where a page lies on a slide: as large as fits, in the middle. */
function placeOf(slide: Slide, deck: { width: number; height: number }) {
  const scale = Math.min(deck.width / slide.width, deck.height / slide.height);
  return {
    scale,
    left: (deck.width - slide.width * scale) / 2,
    top: (deck.height - slide.height * scale) / 2,
  };
}

function boxXml(box: TextBox, id: number, place: ReturnType<typeof placeOf>): string {
  const { scale, left, top } = place;
  const emu = (points: number) => Math.round(points * EMU);
  const turn = box.angle === 0 ? "" : ` rot="${Math.round(box.angle * 60_000)}"`;
  // A line never wraps, or a wider font in another program would push words onto the next line.
  // LibreOffice wraps a box that fits itself to its text all the same, so this one does not.
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${turn}><a:off x="${emu(left + box.x * scale)}" y="${emu(top + box.y * scale)}"/><a:ext cx="${Math.max(1, emu(box.width * scale))}" cy="${Math.max(1, emu(box.height * scale))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${box.lines
    .map((line) => lineXml(line, box, scale))
    .join("")}</p:txBody></p:sp>`;
}

function slideXml(slide: Slide, number: number, deck: { width: number; height: number }): string {
  const place = placeOf(slide, deck);
  const { behind } = slide;
  const fills = place.left < 0.5 && place.top < 0.5;
  let ground = '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>';
  let shape = "";
  const blip = '<a:blip r:embed="rId2"/>';
  if ("color" in behind) {
    if (fills) ground = `<a:solidFill><a:srgbClr val="${behind.color}"/></a:solidFill>`;
    else if (behind.color !== "FFFFFF")
      shape = `<a:solidFill><a:srgbClr val="${behind.color}"/></a:solidFill>`;
  } else if (fills) {
    ground = `<a:blipFill dpi="0" rotWithShape="1">${blip}<a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`;
  } else {
    shape = `<a:blipFill dpi="0" rotWithShape="1">${blip}<a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`;
  }
  const emu = (points: number) => Math.round(points * EMU);
  const page = shape
    ? `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Page" descr="Picture of page ${number}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(place.left)}" y="${emu(place.top)}"/><a:ext cx="${emu(slide.width * place.scale)}" cy="${emu(slide.height * place.scale)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${shape}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`
    : "";
  const boxes = slide.boxes.map((box, index) => boxXml(box, index + 3, place)).join("");
  return `${HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr>${ground}<a:effectLst/></p:bgPr></p:bg><p:spTree>${NO_TURN}${page}${boxes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const MASTER = `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${NO_TURN}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
const LAYOUT = `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${NO_TURN}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

export interface PptxParts {
  /** Text parts by path. */
  files: Record<string, string>;
  media: { path: string; bytes: Uint8Array }[];
}

/** The parts of a presentation. */
export function buildPptx(slides: readonly Slide[], title: string): PptxParts {
  const [first] = slides;
  const deck = deckSize(first ?? { width: 960, height: 540 });
  const files: Record<string, string> = {};
  const media: PptxParts["media"] = [];
  const main = "application/vnd.openxmlformats-officedocument.presentationml";
  const overrides: [string, string][] = [
    ["/ppt/presentation.xml", `${main}.presentation.main+xml`],
    ["/ppt/slideMasters/slideMaster1.xml", `${main}.slideMaster+xml`],
    ["/ppt/slideLayouts/slideLayout1.xml", `${main}.slideLayout+xml`],
    ["/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"],
    ["/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"],
    ["/docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml"],
  ];
  const parts: [string, string][] = [["slideMaster", "slideMasters/slideMaster1.xml"]];
  slides.forEach((slide, index) => {
    const number = index + 1;
    const links: [string, string][] = [["slideLayout", "../slideLayouts/slideLayout1.xml"]];
    if ("picture" in slide.behind) {
      const { type, bytes } = slide.behind.picture;
      const name = `page${number}.${type === "png" ? "png" : "jpg"}`;
      media.push({ path: `ppt/media/${name}`, bytes });
      links.push(["image", `../media/${name}`]);
    }
    files[`ppt/slides/slide${number}.xml`] = slideXml(slide, number, deck);
    files[`ppt/slides/_rels/slide${number}.xml.rels`] = relations(links);
    overrides.push([`/ppt/slides/slide${number}.xml`, `${main}.slide+xml`]);
    parts.push(["slide", `slides/slide${number}.xml`]);
  });
  parts.push(["theme", "theme/theme1.xml"]);
  files["[Content_Types].xml"] =
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${overrides
      .map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`)
      .join("")}</Types>`;
  files["_rels/.rels"] = relations([
    ["officeDocument", "ppt/presentation.xml"],
    [
      "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
      "docProps/core.xml",
    ],
    ["extended-properties", "docProps/app.xml"],
  ]);
  files["docProps/core.xml"] =
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${words(title)}</dc:title></cp:coreProperties>`;
  files["docProps/app.xml"] =
    `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Slides>${slides.length}</Slides></Properties>`;
  files["ppt/presentation.xml"] =
    `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides
      .map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`)
      .join(
        "",
      )}</p:sldIdLst><p:sldSz cx="${Math.round(deck.width * EMU)}" cy="${Math.round(deck.height * EMU)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  files["ppt/_rels/presentation.xml.rels"] = relations(parts);
  files["ppt/slideMasters/slideMaster1.xml"] = MASTER;
  files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = relations([
    ["slideLayout", "../slideLayouts/slideLayout1.xml"],
    ["theme", "../theme/theme1.xml"],
  ]);
  files["ppt/slideLayouts/slideLayout1.xml"] = LAYOUT;
  files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = relations([
    ["slideMaster", "../slideMasters/slideMaster1.xml"],
  ]);
  files["ppt/theme/theme1.xml"] = THEME;
  return { files, media };
}
