import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEXT_FONT_URL } from "../../../../packages/tool-sdk/src/canvas-text";
import { PDFJS_ASSETS as SHARED_PDFJS_ASSETS } from "../../../../packages/tool-sdk/src/pdfjs-worker";
import { SEVEN_ASSETS } from "../../../../tools/converters/rar-7z-extractor/logic";
import { LIBHEIF_ASSETS } from "../../../../tools/image/heic-to-jpg/logic";
import {
  PDFJS_ASSETS as OCR_PDFJS_ASSETS,
  TESSERACT_ASSETS,
} from "../../../../tools/image/ocr/logic";
import { PDFJS_ASSETS } from "../../../../tools/pdf/pdf-to-jpg/logic";
import { FONT_FILES } from "../../../../tools/pdf/word-to-pdf/logic";
import { MP3_WASM_URL as AUDIO_MP3_WASM } from "../../../../tools/video-audio/audio-to-mp3/logic";
import { MP3_WASM_URL } from "../../../../tools/video-audio/video-to-mp3/logic";
import { MP3_WASM_URL as VOCAL_MP3_WASM } from "../../../../tools/video-audio/vocal-remover/logic";
import { credits, FREETYPE_NOTICE, LIBFLAC_NOTICE, RNNOISE_NOTICE, ZLIB_NOTICE } from "./credits";
import { FONT_PACKAGES, FONT_URLS, fontBase } from "./fonts";
import { LAME_BASE, LAME_FILES, LAME_PACKAGE_VERSION, LAME_SOURCE } from "./lame";
import { LIBHEIF_BASE, LIBHEIF_FILES, LIBHEIF_VERSION } from "./libheif";
import { MIGAN, MODELS, modelBase, modelFilePath, SPLEETER, SPLIT_MODELS } from "./models";
import { ONNXRUNTIME_VERSION } from "./onnxruntime";
import { PDFJS_BASE, PDFJS_VENDOR_FOLDERS, PDFJS_VERSION } from "./pdfjs";
import { SEVEN_BASE, SEVEN_FILES } from "./seven";
import { TESSERACT_BASE, TESSERACT_FILES, TESSERACT_VERSION } from "./tesseract";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const toolsPackage = JSON.parse(readFileSync(join(repo, "tools", "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};
const installed = (name: string) => join(repo, "tools", "node_modules", name);

describe("credits", () => {
  it("credits every library the tools ship, at the version installed", () => {
    const version = (name: string) => credits.find((credit) => credit.name.includes(name))?.version;
    expect(version("pdf-lib")).toBe(toolsPackage.dependencies["pdf-lib"]);
    expect(version("pdfjs-dist")).toBe(toolsPackage.dependencies["pdfjs-dist"]);
    expect(version("pako")).toBe("1.0.11");
    expect(PDFJS_VERSION).toBe(toolsPackage.dependencies["pdfjs-dist"]);
    // PDF to JPG fetches the data files from the path this site serves them at.
    expect(PDFJS_ASSETS).toBe(PDFJS_BASE);
    expect(OCR_PDFJS_ASSETS).toBe(PDFJS_BASE);
    expect(SHARED_PDFJS_ASSETS).toBe(PDFJS_BASE);
    expect(version("libheif-js")).toBe(toolsPackage.dependencies["libheif-js"]);
    expect(LIBHEIF_VERSION).toBe(toolsPackage.dependencies["libheif-js"]);
    expect(LIBHEIF_ASSETS).toBe(LIBHEIF_BASE);
    expect(version("tesseract.js-core")).toBe(toolsPackage.dependencies["tesseract.js-core"]);
    expect(TESSERACT_VERSION).toBe(toolsPackage.dependencies["tesseract.js"]);
    expect(TESSERACT_ASSETS).toBe(TESSERACT_BASE);
  });

  it("credits the formatter libraries and PDFium at the versions installed (ADR 0062)", () => {
    const version = (name: string) => credits.find((credit) => credit.name === name)?.version;
    expect(version("yaml")).toBe(toolsPackage.dependencies.yaml);
    expect(version("sql-formatter")).toBe(toolsPackage.dependencies["sql-formatter"]);
    expect(version("@embedpdf/pdfium")).toBe(toolsPackage.dependencies["@embedpdf/pdfium"]);
    expect(credits.find((credit) => credit.name.startsWith("xml-formatter"))?.version).toBe(
      toolsPackage.dependencies["xml-formatter"],
    );
  });

  it("credits fontkit, regenerator-runtime and every Noto font at the versions installed (ADR 0087)", () => {
    const credit = (name: string) => credits.find((entry) => entry.name.includes(name));
    expect(credit("@pdf-lib/fontkit")?.version).toBe(toolsPackage.dependencies["@pdf-lib/fontkit"]);
    expect(credit("regenerator-runtime")?.version).toBe(
      toolsPackage.dependencies["regenerator-runtime"],
    );
    for (const font of FONT_PACKAGES) {
      expect(font.version, font.name).toBe(toolsPackage.dependencies[font.name]);
      expect(credit(font.name)?.version, font.name).toBe(font.version);
      expect(credit(font.name)?.licenseFiles, font.name).toEqual([`${fontBase(font)}OFL.txt`]);
    }
  });

  it("serves every font Word to PDF Converter loads, from the folder of its package (ADR 0087)", () => {
    for (const url of Object.values(FONT_FILES)) expect(FONT_URLS, url).toContain(url);
  });

  it("serves the font the video tools draw with (ADR 0091)", () => {
    expect(FONT_URLS).toContain(TEXT_FONT_URL);
  });

  it("credits exifr and imagetracerjs at the versions installed (ADR 0069)", () => {
    const version = (name: string) => credits.find((credit) => credit.name === name)?.version;
    expect(version("exifr")).toBe(toolsPackage.dependencies.exifr);
    expect(version("imagetracerjs")).toBe(toolsPackage.dependencies.imagetracerjs);
  });

  it("credits highlight.js at the version installed, with its BSD notice (ADR 0099)", () => {
    const highlighter = credits.find((credit) => credit.name === "highlight.js");
    expect(highlighter?.version).toBe(toolsPackage.dependencies["highlight.js"]);
    expect(highlighter?.notice).toContain("Copyright (c) 2006, Ivan Sagalaev");
    expect(highlighter?.notice).toContain("Redistribution and use in source and binary forms");
  });

  it("credits RNNoise at the version installed, with its BSD notice (ADR 0083)", () => {
    const rnnoise = credits.find((credit) => credit.name.startsWith("@shiguredo/rnnoise-wasm"));
    expect(rnnoise?.version).toBe(toolsPackage.dependencies["@shiguredo/rnnoise-wasm"]);
    expect(rnnoise?.license).toBe("Apache-2.0 AND BSD-3-Clause");
    expect(rnnoise?.notice).toContain(RNNOISE_NOTICE);
    expect(RNNOISE_NOTICE).toContain("Copyright (c) 2005-2017, Xiph.Org Foundation");
    expect(RNNOISE_NOTICE).toContain("Neither the name of the Xiph.Org Foundation");
  });

  it("carries the notice the FreeType License requires, and no GPL", () => {
    // FTL.TXT: the recommended credit line with the year of the release used, and section 2's
    // statement that the software is based in part on the work of the FreeType Team.
    expect(FREETYPE_NOTICE).toContain(
      "Portions of this software are copyright © 2025 The FreeType Project (www.freetype.org). All rights reserved.",
    );
    expect(FREETYPE_NOTICE).toContain("based in part on the work of the FreeType Team");
    const freetype = credits.find((credit) => credit.name === "FreeType");
    expect(freetype?.license).toBe("FTL");
    expect(freetype?.notice).toBe(FREETYPE_NOTICE);
    expect(credits.some((credit) => /\bGPL/.test(credit.license.replace("LGPL", "")))).toBe(false);
  });

  it("offers the source of the LGPL library and its licence, next to the unmodified wasm", () => {
    const libheif = credits.find((credit) => credit.name.startsWith("libheif-js"));
    expect(libheif?.sourceUrls?.length).toBeGreaterThan(0);
    expect(libheif?.notice).toContain("GNU Lesser General Public License");
    expect(libheif?.notice).toContain(`${LIBHEIF_BASE}libheif.wasm`);
    expect(libheif?.licenseFiles).toEqual([`${LIBHEIF_BASE}LICENSE.txt`]);
    expect(credits.filter((credit) => credit.license.includes("LGPL"))).toHaveLength(3);
  });

  it("credits 7-Zip with the unRAR restriction, its source and both licences (ADR 0101)", () => {
    const seven = credits.find((credit) => credit.name.startsWith("7z-wasm"));
    expect(seven?.version).toBe(toolsPackage.dependencies["7z-wasm"]);
    expect(SEVEN_ASSETS).toBe(SEVEN_BASE);
    expect(seven?.notice).toContain("GNU Lesser General Public License, version 2.1");
    expect(seven?.notice).toContain(
      "may not be used to develop a RAR (WinRAR) compatible archiver",
    );
    expect(seven?.notice).toContain(`${SEVEN_BASE}7zz.wasm`);
    expect(seven?.sourceUrls).toContain("https://github.com/ip7z/7zip");
    expect(seven?.licenseFiles).toEqual([
      `${SEVEN_BASE}License.txt`,
      `${SEVEN_BASE}unRarLicense.txt`,
    ]);
  });

  it("credits LAME with its exact source, its licence and the unmodified wasm (ADR 0064)", () => {
    const version = (name: string) => credits.find((credit) => credit.name === name)?.version;
    const lame = credits.find((credit) => credit.name.startsWith("wasm-media-encoders"));
    expect(lame?.version).toBe(toolsPackage.dependencies["wasm-media-encoders"]);
    expect(LAME_PACKAGE_VERSION).toBe(toolsPackage.dependencies["wasm-media-encoders"]);
    expect(MP3_WASM_URL).toBe(`${LAME_BASE}mp3.wasm`);
    expect(AUDIO_MP3_WASM).toBe(`${LAME_BASE}mp3.wasm`);
    expect(VOCAL_MP3_WASM).toBe(`${LAME_BASE}mp3.wasm`);
    expect(LAME_SOURCE.version).toBe("3.100");
    expect(lame?.license).toBe("MIT AND LGPL-2.0-or-later");
    expect(lame?.notice).toContain("GNU Library General Public License, version 2");
    expect(lame?.notice).toContain("https://lame.sourceforge.io/");
    expect(lame?.notice).toContain(`${LAME_BASE}mp3.wasm`);
    expect(lame?.sourceUrls).toContain(`${LAME_SOURCE.fork}/tree/${LAME_SOURCE.commit}`);
    expect(lame?.sourceUrls).toContain(
      "https://github.com/arseneyr/wasm-media-encoders/tree/v0.7.0",
    );
    expect(lame?.licenseFiles).toEqual([`${LAME_BASE}LICENSE.txt`]);
    expect(version("fflate")).toBe(toolsPackage.dependencies.fflate);
  });

  it("keeps pako's zlib notice word for word", () => {
    const source = readFileSync(
      join(
        repo,
        "node_modules",
        ".pnpm",
        "pako@1.0.11",
        "node_modules",
        "pako",
        "lib",
        "zlib",
        "deflate.js",
      ),
      "utf8",
    );
    const comment = source
      .split("\n")
      .filter((line) => line.startsWith("//"))
      .slice(0, 18)
      .map((line) => line.replace(/^\/\/ ?/, "").trim())
      .filter(Boolean)
      .join(" ");
    // The notice is the same words; the credit joins the two copyright lines with full stops.
    const words = (text: string) => text.replace(/[.\s]+/g, " ").trim();
    expect(words(ZLIB_NOTICE)).toBe(words(comment));
    expect(credits.find((credit) => credit.name === "pako")?.notice).toContain(ZLIB_NOTICE);
  });

  it("links only licence files the vendor route really copies", () => {
    const files = credits.flatMap((credit) => credit.licenseFiles ?? []);
    expect(files.length).toBeGreaterThan(0);
    for (const url of files) {
      if (url.startsWith("/vendor/expo-google-fonts-")) {
        expect(FONT_URLS, url).toContain(url);
        continue;
      }
      if (url.startsWith(LIBHEIF_BASE)) {
        const name = url.slice(LIBHEIF_BASE.length);
        expect(Object.values(LIBHEIF_FILES) as string[], url).toContain(name);
        continue;
      }
      if (url.startsWith(SEVEN_BASE)) {
        expect(Object.values(SEVEN_FILES) as string[], url).toContain(url.slice(SEVEN_BASE.length));
        continue;
      }
      if (url.startsWith(LAME_BASE)) {
        expect(Object.values(LAME_FILES) as string[], url).toContain(url.slice(LAME_BASE.length));
        continue;
      }
      if (url.startsWith("/models/")) {
        const served = [
          ...Object.values(MODELS).map((entry) => `${modelBase(entry)}LICENSE.txt`),
          ...SPLIT_MODELS.flatMap((model) =>
            model.files.map((entry) => modelFilePath(model.id, entry)),
          ),
        ];
        expect(served, url).toContain(url);
        continue;
      }
      if (url.startsWith(TESSERACT_BASE)) {
        expect(Object.keys(TESSERACT_FILES), url).toContain(url.slice(TESSERACT_BASE.length));
        continue;
      }
      expect(url.startsWith(PDFJS_BASE)).toBe(true);
      const [folder, published] = url.slice(PDFJS_BASE.length).split("/");
      expect(published?.endsWith(".txt"), url).toBe(true);
      const name = published?.replace(/\.txt$/, "");
      const rule = PDFJS_VENDOR_FOLDERS.find((entry) => entry.folder === folder);
      expect(rule?.include.test(name ?? ""), url).toBe(true);
      expect(existsSync(join(installed("pdfjs-dist"), folder ?? "", name ?? "")), url).toBe(true);
    }
  });
});

describe("credits of the video and audio tools (ADR 0061)", () => {
  const find = (name: string) => credits.find((credit) => credit.name.startsWith(name));

  it("credits Mediabunny, its FLAC encoder and gifenc at the versions installed", () => {
    expect(find("Mediabunny")?.version).toBe(toolsPackage.dependencies.mediabunny);
    expect(find("@mediabunny/flac-encoder")?.version).toBe(
      toolsPackage.dependencies["@mediabunny/flac-encoder"],
    );
    expect(find("gifenc")?.version).toBe(toolsPackage.dependencies.gifenc);
  });

  it("links the MPL-2.0 source at the installed tag, and keeps the libFLAC notice", () => {
    const version = toolsPackage.dependencies.mediabunny;
    expect(find("Mediabunny")?.sourceUrls).toContain(
      `https://github.com/Vanilagy/mediabunny/tree/v${version}`,
    );
    const flac = find("@mediabunny/flac-encoder");
    expect(flac?.license).toBe("MPL-2.0 AND BSD-3-Clause");
    expect(flac?.notice).toContain(LIBFLAC_NOTICE);
    expect(LIBFLAC_NOTICE).toContain("Copyright (C) 2011-2025 Xiph.Org Foundation");
    expect(LIBFLAC_NOTICE).toContain("Neither the name of the Xiph.Org Foundation");
  });

  it("matches the licence each installed package declares", () => {
    const declared = (name: string) =>
      (
        JSON.parse(readFileSync(join(installed(name), "package.json"), "utf8")) as {
          license: string;
        }
      ).license;
    expect(declared("mediabunny")).toBe("MPL-2.0");
    expect(declared("@mediabunny/flac-encoder")).toBe("MPL-2.0");
    expect(declared("gifenc")).toBe("MIT");
  });
});

describe("credits of the AI image tools (ADR 0066)", () => {
  it("credits ONNX Runtime Web at the installed version, and both models with their licences", () => {
    const find = (name: string) => credits.find((credit) => credit.name.startsWith(name));
    expect(ONNXRUNTIME_VERSION).toBe(toolsPackage.dependencies["onnxruntime-web"]);
    expect(find("onnxruntime-web")?.version).toBe(toolsPackage.dependencies["onnxruntime-web"]);
    expect(find("onnxruntime-web")?.notice).toContain("Copyright (c) Microsoft Corporation");
    expect(find("Real-ESRGAN")?.license).toBe("BSD-3-Clause");
    expect(find("Real-ESRGAN")?.notice).toContain("Copyright (c) 2021, Xintao Wang");
    expect(find("MODNet")?.license).toBe("Apache-2.0");
  });

  it("credits MI-GAN with its MIT notice and the licence file served beside it (ADR 0084)", () => {
    const migan = credits.find((credit) => credit.name.startsWith("MI-GAN"));
    expect(migan?.license).toBe("MIT");
    expect(migan?.sourceUrls).toContain(MIGAN.source);
    expect(migan?.notice).toContain("Copyright (c) 2024 Picsart AI Research (PAIR)");
    expect(migan?.licenseFiles).toEqual([
      modelFilePath(
        MIGAN.id,
        MIGAN.files.find((file) => file.name === "LICENSE.txt") ?? MIGAN.model,
      ),
    ]);
  });

  it("credits Spleeter with Deezer's MIT notice and the licence file served beside it (ADR 0102)", () => {
    const spleeter = credits.find((credit) => credit.name.startsWith("Spleeter"));
    expect(spleeter?.license).toBe("MIT");
    expect(spleeter?.sourceUrls).toContain(SPLEETER.source);
    expect(spleeter?.notice).toContain("Copyright (c) 2019-present, Deezer SA.");
    expect(spleeter?.licenseFiles).toEqual([modelFilePath(SPLEETER.id, SPLEETER.files[2])]);
    expect(SPLEETER.files[2].name).toBe("LICENSE.txt");
  });
});
