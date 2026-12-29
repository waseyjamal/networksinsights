// The open-source code that reaches a visitor's browser inside a tool, with its licence and notice.
// The Credits page (/credits/, ADR 0074) shows this list. Keeping a notice is a condition of these
// licences (ADR 0057): never remove an entry while the library is used, and never present the code
// as ours.

import { FONT_PACKAGES, fontBase } from "./fonts";
import { LAME_BASE, LAME_SOURCE } from "./lame";
import { LIBHEIF_BASE } from "./libheif";
import { MIGAN, MODELS, modelBase, modelFilePath, SPLEETER, WHISPER } from "./models";
import { ONNXRUNTIME_BASE, ONNXRUNTIME_VERSION } from "./onnxruntime";
import { PDFJS_BASE, publishedName } from "./pdfjs";
import { SEVEN_BASE } from "./seven";
import { TESSERACT_BASE } from "./tesseract";

export interface Credit {
  /** The package as a developer finds it. */
  name: string;
  version: string;
  /** SPDX expression. */
  license: string;
  /** Where the source lives. */
  url: string;
  /** What it does on this site, in a few words. */
  usedFor: string;
  /** The copyright and licence notice, as the package ships it. */
  notice: string;
  /** Licence files served word for word next to files the site copies from the package. */
  licenseFiles?: readonly string[];
  /** Where to get the source code, for a licence that requires it to be offered (LGPL). */
  sourceUrls?: readonly string[];
}

const APACHE_TERMS =
  'Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.';

const MIT_TERMS =
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.';

/** RNNoise's licence, COPYING in xiph/rnnoise at the commit @shiguredo/rnnoise-wasm 2025.1.5 built (ADR 0083). */
export const RNNOISE_NOTICE =
  "Copyright (c) 2007-2017, 2024 Jean-Marc Valin. Copyright (c) 2023 Amazon. Copyright (c) 2017, Mozilla. Copyright (c) 2005-2017, Xiph.Org Foundation. Copyright (c) 2003-2004, Mark Borgerding. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: - Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. - Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. - Neither the name of the Xiph.Org Foundation nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.";

/** libFLAC's licence, COPYING.Xiph in xiph/flac at the commit the FLAC encoder was built from. */
export const LIBFLAC_NOTICE =
  "Copyright (C) 2000-2009 Josh Coalson. Copyright (C) 2011-2025 Xiph.Org Foundation. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: - Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. - Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. - Neither the name of the Xiph.Org Foundation nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.";

/** The zlib licence notice inside pako 1.0.11 (`lib/zlib/*.js`), word for word. */
export const ZLIB_NOTICE =
  "(C) 1995-2013 Jean-loup Gailly and Mark Adler. (C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin. This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software. Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions: 1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required. 2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software. 3. This notice may not be removed or altered from any source distribution.";

/**
 * FreeType's notice under the FreeType License (FTL), which this site chose over the GPLv2 that
 * FreeType also offers (ADR 0062). FTL section 2 requires a binary distribution to state in its
 * documentation that the software is based in part on the work of the FreeType Team; the credit
 * line is the one FTL.TXT recommends, with the year of FreeType 2.14.1.
 */
export const FREETYPE_NOTICE =
  "Portions of this software are copyright © 2025 The FreeType Project (www.freetype.org). All rights reserved. This software is based in part on the work of the FreeType Team. FreeType is used under the FreeType License (FTL), https://freetype.org/license.html.";

export const credits: readonly Credit[] = [
  {
    name: "pdf-lib",
    version: "1.17.1",
    license: "MIT",
    url: "https://github.com/Hopding/pdf-lib",
    usedFor: "Writing PDF files in the PDF tools",
    notice: `Copyright (c) 2019 Andrew Dillon. ${MIT_TERMS}`,
  },
  {
    name: "pako",
    version: "1.0.11",
    license: "(MIT AND Zlib)",
    url: "https://github.com/nodeca/pako",
    usedFor: "Compressing data inside PDF files, as part of pdf-lib",
    notice: `Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn. ${MIT_TERMS} The zlib port in pako: ${ZLIB_NOTICE}`,
  },
  {
    name: "PDF.js (pdfjs-dist)",
    version: "6.3.289",
    license: "Apache-2.0",
    url: "https://github.com/mozilla/pdf.js",
    usedFor:
      "Drawing and reading PDF pages in the PDF tools, with the image decoders (OpenJPEG, PDFium JBIG2, qcms), fonts (Foxit, Liberation), CMaps (Adobe) and colour profile it ships",
    licenseFiles: [
      "wasm/LICENSE_OPENJPEG",
      "wasm/LICENSE_PDFJS_OPENJPEG",
      "wasm/LICENSE_JBIG2",
      "wasm/LICENSE_PDFJS_JBIG2",
      "wasm/LICENSE_QCMS",
      "wasm/LICENSE_PDFJS_QCMS",
      "standard_fonts/LICENSE_FOXIT",
      "standard_fonts/LICENSE_LIBERATION",
      "cmaps/LICENSE",
      "iccs/LICENSE",
    ].map((file) => `${PDFJS_BASE}${publishedName(file)}`),
    notice:
      'Copyright 2024 Mozilla Foundation. Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.',
  },
  {
    name: "libheif-js (libheif and libde265)",
    version: "1.23.2",
    license: "LGPL-3.0",
    url: "https://github.com/catdad-experiments/libheif-js",
    usedFor:
      "Decoding HEIC and HEIF photos in HEIC to JPG and Duplicate Photo Finder: libheif reads the file and libde265 decodes the HEVC pictures, compiled to WebAssembly",
    licenseFiles: [`${LIBHEIF_BASE}LICENSE.txt`],
    sourceUrls: [
      "https://github.com/catdad-experiments/libheif-js",
      "https://github.com/catdad-experiments/libheif-emscripten",
      "https://github.com/strukturag/libheif",
      "https://github.com/strukturag/libde265",
    ],
    notice: `libheif: Copyright (c) 2017-2020 Struktur AG, Copyright (c) 2017-2026 Dirk Farin. libde265: Copyright (c) 2013-2014 Struktur AG. Both are free software, distributed under the terms of the GNU Lesser General Public License, version 3 (LGPL-3.0); libheif-js packages them for the browser under the same licence. This site uses them unmodified: the WebAssembly file is served as it is published, as a separate file at ${LIBHEIF_BASE}libheif.wasm, so it can be replaced with another build. The licence text is linked below, and the complete source code is available from the projects linked here.`,
  },
  {
    name: "7z-wasm (7-Zip)",
    version: "1.2.0",
    license: "LGPL-2.1-or-later with the unRAR restriction",
    url: "https://github.com/use-strict/7z-wasm",
    usedFor:
      "Opening RAR and 7Z archives in RAR and 7Z Extractor: 7-Zip 24.09 compiled to WebAssembly",
    licenseFiles: [`${SEVEN_BASE}License.txt`, `${SEVEN_BASE}unRarLicense.txt`],
    sourceUrls: ["https://github.com/use-strict/7z-wasm", "https://github.com/ip7z/7zip"],
    notice: `7-Zip: Copyright (C) 1999-2024 Igor Pavlov. It is free software, distributed under the terms of the GNU Lesser General Public License, version 2.1 or (at your option) any later version. The decompression engine for RAR archives was developed using source code of the unRAR program; all copyrights to the original unRAR code are owned by Alexander Roshal, and the code may not be used to develop a RAR (WinRAR) compatible archiver. This site uses 7-Zip only to open archives, and unmodified: the WebAssembly file is served as it is published, as a separate file at ${SEVEN_BASE}7zz.wasm, so it can be replaced with another build. Both licence texts are linked below, and the complete source code is available from the projects linked here.`,
  },
  {
    name: "wasm-media-encoders (LAME MP3 encoder)",
    version: "0.7.0",
    license: "MIT AND LGPL-2.0-or-later",
    url: "https://github.com/arseneyr/wasm-media-encoders",
    usedFor:
      "Encoding MP3 files in Video to MP3, Audio to MP3 and Vocal Remover: LAME 3.100 compiled to WebAssembly, with its decoder left out",
    licenseFiles: [`${LAME_BASE}LICENSE.txt`],
    sourceUrls: [
      "https://github.com/arseneyr/wasm-media-encoders/tree/v0.7.0",
      `${LAME_SOURCE.fork}/tree/${LAME_SOURCE.commit}`,
      `${LAME_SOURCE.fork}/blob/${LAME_SOURCE.commit}/COPYING`,
      "https://lame.sourceforge.io/",
    ],
    notice: `This site uses LAME (https://lame.sourceforge.io/), the LAME MP3 encoder, version ${LAME_SOURCE.version}. LAME is free software, distributed under the terms of the GNU Library General Public License, version 2 or (at your option) any later version (LGPL-2.0-or-later); its copyright belongs to the LAME authors. wasm-media-encoders compiles it to WebAssembly, and its own JavaScript is MIT licensed: Copyright (c) 2020-2024 arseneyr. ${MIT_TERMS} This site uses the WebAssembly file unmodified: it is served as it is published, as a separate file at ${LAME_BASE}mp3.wasm, so it can be replaced with another build. The licence text and the complete source code of the exact version used are linked below.`,
  },
  {
    name: "@swc/helpers",
    version: "0.5.23",
    license: "Apache-2.0",
    url: "https://github.com/swc-project/swc",
    usedFor: "Small helper functions inside wasm-media-encoders, in the MP3 tools",
    notice: `Copyright (c) SWC contributors. ${APACHE_TERMS}`,
  },
  {
    name: "fflate",
    version: "0.8.3",
    license: "MIT",
    url: "https://github.com/101arrowz/fflate",
    usedFor:
      "Reading and writing ZIP files in ZIP create and extract and Extract Images from PDF, and reading and packing the Excel, Word, PowerPoint and EPUB files of the tools that convert or compare them",
    notice: `Copyright (c) 2026 Arjun Barrett. ${MIT_TERMS}`,
  },
  {
    name: "tesseract.js",
    version: "7.0.0",
    license: "Apache-2.0",
    url: "https://github.com/naptha/tesseract.js",
    usedFor: "Running the OCR engine in OCR image to text",
    licenseFiles: [`${TESSERACT_BASE}LICENSE-tesseract.js.txt`],
    notice: `Copyright (c) Project Naptha and the tesseract.js contributors. ${APACHE_TERMS}`,
  },
  {
    name: "tesseract.js-core (Tesseract OCR)",
    version: "7.0.0",
    license: "Apache-2.0",
    url: "https://github.com/naptha/tesseract.js-core",
    usedFor:
      "Reading text in OCR image to text: the Tesseract OCR engine (with Leptonica) compiled to WebAssembly",
    licenseFiles: [`${TESSERACT_BASE}LICENSE-tesseract.js-core.txt`],
    notice: `Tesseract OCR: Copyright (c) Google and the Tesseract contributors, https://github.com/tesseract-ocr/tesseract. ${APACHE_TERMS}`,
  },
  {
    name: "Tesseract language data (tessdata_best, English and Hindi)",
    version: "4.0.0",
    license: "Apache-2.0",
    url: "https://github.com/tesseract-ocr/tessdata_best",
    usedFor:
      "The trained English and Hindi models OCR image to text reads with, in the integer versions packaged as @tesseract.js-data/eng and @tesseract.js-data/hin 1.0.0",
    notice: `Copyright (c) Google and the Tesseract contributors. ${APACHE_TERMS}`,
  },
  {
    name: "Mediabunny",
    version: "1.61.0",
    license: "MPL-2.0",
    url: "https://github.com/Vanilagy/mediabunny",
    usedFor:
      "Reading and writing MP4, WebM, WAV, FLAC and OGG files in Video compressor, Video to audio, Audio converter, Video to GIF, Screen Recorder and the other video and audio tools, with the browser's own WebCodecs encoders and decoders",
    sourceUrls: ["https://github.com/Vanilagy/mediabunny/tree/v1.61.0"],
    notice:
      "Copyright (c) 2026-present, Vanilagy and contributors. This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. This site uses the published package unmodified; its source code is available at the link here.",
  },
  {
    name: "@mediabunny/flac-encoder (libFLAC)",
    version: "1.61.0",
    license: "MPL-2.0 AND BSD-3-Clause",
    url: "https://github.com/Vanilagy/mediabunny/tree/main/packages/flac-encoder",
    usedFor:
      "Writing FLAC files in Audio converter: the libFLAC encoder from Xiph.Org, compiled to WebAssembly without Ogg or any other library, run by Mediabunny",
    sourceUrls: [
      "https://github.com/Vanilagy/mediabunny/tree/v1.61.0/packages/flac-encoder",
      "https://github.com/xiph/flac",
    ],
    notice: `The encoder package: Copyright (c) 2026-present, Vanilagy and contributors, under the Mozilla Public License, v. 2.0 (https://mozilla.org/MPL/2.0/). libFLAC inside it: ${LIBFLAC_NOTICE} The JavaScript that loads the WebAssembly is generated by Emscripten, under the MIT licence.`,
  },
  {
    name: "@shiguredo/rnnoise-wasm (RNNoise)",
    version: "2025.1.5",
    license: "Apache-2.0 AND BSD-3-Clause",
    url: "https://github.com/shiguredo/rnnoise-wasm",
    usedFor:
      "Removing background noise in Audio Noise Remover: RNNoise from Xiph.Org, with the model it ships, built for the browser by Shiguredo Inc. from xiph/rnnoise commit 70f1d256, unmodified (ADR 0083)",
    sourceUrls: [
      "https://github.com/shiguredo/rnnoise-wasm/tree/2025.1.5",
      "https://github.com/xiph/rnnoise/tree/70f1d256acd4b34a572f999a05c87bf00b67730d",
    ],
    notice: `The package: Copyright 2021-2025, Takeru Ohta (Original Author). Copyright 2021-2025, Shiguredo Inc. ${APACHE_TERMS} RNNoise and its model inside it: ${RNNOISE_NOTICE} The JavaScript that loads the WebAssembly is generated by Emscripten, under the MIT licence.`,
  },
  {
    name: "gifenc",
    version: "1.0.3",
    license: "MIT",
    url: "https://github.com/mattdesl/gifenc",
    usedFor:
      "Choosing the colours of each frame in Video to GIF, Images to GIF and GIF Compressor, and writing the GIF in the first two",
    notice: `Copyright (c) 2017 Matt DesLauriers. ${MIT_TERMS}`,
  },
  {
    name: "highlight.js",
    version: "11.13.0",
    license: "BSD-3-Clause",
    url: "https://github.com/highlightjs/highlight.js",
    usedFor: "Finding the keywords, names and comments to colour in Code to Image Converter",
    notice:
      'Copyright (c) 2006, Ivan Sagalaev. All rights reserved. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.',
  },
  {
    name: "exifr",
    version: "7.1.3",
    license: "MIT",
    url: "https://github.com/MikeKovarik/exifr",
    usedFor: "Reading the camera, date and GPS tags of a photo in EXIF Viewer & Remover",
    notice: `Copyright (c) 2020 Mike Kovařík, Mutiny.cz. ${MIT_TERMS}`,
  },
  {
    name: "imagetracerjs",
    version: "1.2.6",
    license: "Unlicense",
    url: "https://github.com/jankovicsandras/imagetracerjs",
    usedFor: "Tracing the outlines of each colour in Image to SVG",
    notice:
      "imagetracerjs by András Jankovics. This is free and unencumbered software released into the public domain (The Unlicense, https://unlicense.org).",
  },
  {
    name: "yaml",
    version: "2.9.1",
    license: "ISC",
    url: "https://github.com/eemeli/yaml",
    usedFor: "Reading and printing YAML in YAML Formatter",
    notice:
      'Copyright Eemeli Aro <eemeli@gmail.com>. Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.',
  },
  {
    name: "xml-formatter (with xml-parser-xo)",
    version: "3.7.0",
    license: "MIT",
    url: "https://github.com/chrisbottin/xml-formatter",
    usedFor: "Printing XML in XML Formatter, with its parser xml-parser-xo 4.1.6",
    notice: `xml-formatter: Copyright 2019 Chris Bottin (https://github.com/chrisbottin). xml-parser-xo: Copyright 2020 Chris Bottin (https://github.com/chrisbottin). ${MIT_TERMS}`,
  },
  {
    name: "sql-formatter",
    version: "15.9.0",
    license: "MIT",
    url: "https://github.com/sql-formatter-org/sql-formatter",
    usedFor:
      "Formatting SQL in SQL Formatter, with the nearley parser (MIT) and the moo lexer (BSD-3-Clause)",
    notice: `sql-formatter: Copyright (c) 2016-2020 ZeroTurnaround LLC, Copyright (c) 2020-2021 George Leslie-Waksman and other contributors, Copyright (c) 2021-Present inferrinizzard and other contributors. ${MIT_TERMS} nearley: Copyright (c) 2014, 2015, 2016, 2017, 2018, 2019 Kartik Chandra, Tim Radvan, under the same MIT terms. moo: Copyright (c) 2017, Tim Radvan (tjvr) All rights reserved. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`,
  },
  {
    name: "@embedpdf/pdfium",
    version: "2.15.1",
    license: "MIT",
    url: "https://github.com/embedpdf/embed-pdf-viewer",
    usedFor:
      "Running PDFium in Compress PDF, Unlock PDF, Protect PDF with Password and Extract Images from PDF: the WebAssembly build of PDFium and the JavaScript that loads it",
    notice: `Copyright (c) 2024 CloudPDF, Ji Chang. ${MIT_TERMS}`,
  },
  {
    name: "PDFium",
    version: "embedpdf/runtime 0ba3b64",
    license: "BSD-3-Clause AND Apache-2.0",
    url: "https://pdfium.googlesource.com/pdfium/",
    usedFor:
      "Opening PDFs, decoding their pictures and saving the result in Compress PDF, Unlock PDF, Protect PDF with Password and Extract Images from PDF, compiled to WebAssembly from the embedpdf/runtime fork",
    sourceUrls: ["https://github.com/embedpdf/runtime"],
    notice: `Copyright 2014 PDFium Authors. All rights reserved. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. Neither the name of Google Inc. nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. Parts of PDFium are under the Apache License, Version 2.0. ${APACHE_TERMS}`,
  },
  {
    name: "FreeType",
    version: "2.14.1",
    license: "FTL",
    url: "https://freetype.org/",
    usedFor:
      "Reading the fonts inside PDFs in Compress PDF, Unlock PDF, Protect PDF with Password and Extract Images from PDF, as part of PDFium",
    sourceUrls: ["https://gitlab.freedesktop.org/freetype/freetype"],
    notice: FREETYPE_NOTICE,
  },
  {
    name: "Libraries inside PDFium",
    version: "as pinned by embedpdf/runtime 0ba3b64",
    license: "MIT AND BSD-2-Clause AND IJG AND BSD-3-Clause AND Libpng AND Zlib",
    url: "https://github.com/embedpdf/runtime/tree/0ba3b640128e149f08071e270218560c0991cf73/third_party",
    usedFor:
      "Colour management, JPEG 2000, JPEG, PNG and Deflate decoding and vector drawing inside PDFium's WebAssembly in Compress PDF, Unlock PDF, Protect PDF with Password and Extract Images from PDF",
    notice: `Little CMS: Copyright (c) 2023 Marti Maria Saguer, under the MIT licence. OpenJPEG: Copyright (c) 2002-2014, Universite catholique de Louvain (UCL), Belgium, Copyright (c) 2002-2014, Professor Benoit Macq, and the other OpenJPEG contributors, under the 2-clause BSD licence. libjpeg-turbo: This software is based in part on the work of the Independent JPEG Group. Copyright (C)2009-2024 D. R. Commander, Copyright (C)2015 Viktor Szathmáry, under the IJG licence and the 3-clause BSD licence. libpng: Copyright (c) 1995-2019 The PNG Reference Library Authors, Copyright (c) 2018-2019 Cosmin Truta, under the PNG Reference Library License version 2. zlib: Copyright (C) 1995-2022 Jean-loup Gailly and Mark Adler, under the zlib licence. Anti-Grain Geometry 2.3: Copyright (C) 2002-2005 Maxim Shemanarev (McSeem). Permission to copy, use, modify, sell and distribute this software is granted provided this copyright notice appears in all copies. This software is provided "as is" without express or implied warranty, and with no claim as to its suitability for any purpose. The full licence texts are in the source linked here.`,
  },
  {
    name: "onnxruntime-web (ONNX Runtime Web)",
    version: ONNXRUNTIME_VERSION,
    license: "MIT",
    url: "https://github.com/microsoft/onnxruntime",
    usedFor: `Running the AI models of Image Upscaler, Background Remover, Object Remover, Speech to Text, Auto Subtitle Generator and Vocal Remover in the browser: the plain WebAssembly backend, on one thread, served unmodified from ${ONNXRUNTIME_BASE}`,
    sourceUrls: [
      `https://github.com/microsoft/onnxruntime/tree/v${ONNXRUNTIME_VERSION}`,
      `https://github.com/microsoft/onnxruntime/blob/v${ONNXRUNTIME_VERSION}/ThirdPartyNotices.txt`,
    ],
    notice: `Copyright (c) Microsoft Corporation. ${MIT_TERMS} The WebAssembly file also holds code from other projects (among them ONNX, Protocol Buffers, Abseil, FlatBuffers, Eigen under the MPL-2.0, and Microsoft's MLAS), each under its own licence. Their notices are in ONNX Runtime's ThirdPartyNotices.txt for this version, linked here.`,
  },
  {
    name: "Real-ESRGAN (realesr-general-x4v3 model)",
    version: "v0.2.5.0",
    license: MODELS["realesr-general-x4v3"].license,
    url: "https://github.com/xinntao/Real-ESRGAN",
    usedFor:
      "The model of Image Upscaler, converted by this project from PyTorch to ONNX without changing its weights (scripts/models/convert-realesrgan.py)",
    licenseFiles: [`${modelBase(MODELS["realesr-general-x4v3"])}LICENSE.txt`],
    sourceUrls: [MODELS["realesr-general-x4v3"].source],
    notice:
      'Copyright (c) 2021, Xintao Wang. All rights reserved. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.',
  },
  {
    name: "MODNet (portrait matting model)",
    version: "Xenova/modnet fa2fa54, model_uint8.onnx",
    license: MODELS.modnet.license,
    url: "https://github.com/ZHKKKe/MODNet",
    usedFor:
      "The model of Background Remover: MODNet by Zhanghan Ke and others, in the 8-bit ONNX export published by Xenova on Hugging Face, unmodified",
    licenseFiles: [`${modelBase(MODELS.modnet)}LICENSE.txt`],
    sourceUrls: ["https://github.com/ZHKKKe/MODNet", MODELS.modnet.source],
    notice: `MODNet: Trimap-Free Portrait Matting in Real Time, by Zhanghan Ke, Jiayu Sun, Kaican Li, Qiong Yan and Rynson W.H. Lau. The code and models are released under the Apache License 2.0. ${APACHE_TERMS}`,
  },
  {
    name: "Whisper tiny (speech recognition model)",
    version:
      "Xenova/whisper-tiny 5332fcc, encoder_model_quantized.onnx and decoder_model_merged_quantized.onnx",
    license: WHISPER.license,
    url: "https://huggingface.co/openai/whisper-tiny",
    usedFor:
      "The model of Speech to Text and Auto Subtitle Generator: OpenAI's Whisper tiny, in the 8-bit ONNX export published by Xenova on Hugging Face, unmodified; the decoder is served in two parts that the browser joins back byte for byte (ADR 0068)",
    licenseFiles: [
      modelFilePath(
        WHISPER.id,
        WHISPER.files.find((file) => file.name === "LICENSE.txt") ?? WHISPER.decoder,
      ),
    ],
    sourceUrls: ["https://huggingface.co/openai/whisper-tiny", WHISPER.source],
    notice: `Whisper, by OpenAI: Robust Speech Recognition via Large-Scale Weak Supervision, by Alec Radford, Jong Wook Kim, Tao Xu, Greg Brockman, Christine McLeavey and Ilya Sutskever. The whisper-tiny weights on Hugging Face and Xenova's ONNX export of them are released under the Apache License 2.0. ${APACHE_TERMS}`,
  },
  {
    name: "MI-GAN (image inpainting model)",
    version: "andraniksargsyan/migan 406830d, migan_pipeline_v2.onnx",
    license: MIGAN.license,
    url: "https://github.com/Picsart-AI-Research/MI-GAN",
    usedFor:
      "The model of Object Remover: MI-GAN by Picsart AI Research, in the ONNX pipeline its authors published on Hugging Face, unmodified; it is served in two parts that the browser joins back byte for byte (ADR 0084)",
    licenseFiles: [
      modelFilePath(
        MIGAN.id,
        MIGAN.files.find((file) => file.name === "LICENSE.txt") ?? MIGAN.model,
      ),
    ],
    sourceUrls: ["https://github.com/Picsart-AI-Research/MI-GAN", MIGAN.source],
    notice:
      'MI-GAN: A Simple Baseline for Image Inpainting on Mobile Devices, by Andranik Sargsyan, Shant Navasardyan, Xingqian Xu and Humphrey Shi. MIT License. Copyright (c) 2024 Picsart AI Research (PAIR). Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
  },
  {
    name: "Spleeter 2 stems (music separation model)",
    version: "Spleeter v1.4.0 2stems, as csukuangfj/sherpa-onnx-spleeter-2stems-fp16 93ba7719",
    license: SPLEETER.license,
    url: "https://github.com/deezer/spleeter",
    usedFor:
      "The model of Vocal Remover: Spleeter by Deezer Research, in the 16-bit ONNX files the k2-fsa project made of it with sherpa-onnx, unmodified (ADR 0102)",
    licenseFiles: [modelFilePath(SPLEETER.id, SPLEETER.files[2])],
    sourceUrls: [
      "https://github.com/deezer/spleeter",
      "https://github.com/k2-fsa/sherpa-onnx",
      SPLEETER.source,
    ],
    notice: `Spleeter: a fast and efficient music source separation tool with pre-trained models, by Romain Hennequin, Anis Khlif, Felix Voituret and Manuel Moussallam (Journal of Open Source Software, 2020). MIT License. Copyright (c) 2019-present, Deezer SA. ${MIT_TERMS} The conversion to ONNX is by the k2-fsa project (sherpa-onnx, Xiaomi Corporation), whose scripts are under the Apache License 2.0. ${APACHE_TERMS}`,
  },
  {
    name: "@pdf-lib/fontkit (fontkit, with the Brotli decoder it bundles)",
    version: "1.1.1",
    license: "MIT AND Apache-2.0",
    url: "https://github.com/Hopding/fontkit",
    usedFor:
      "Reading the fonts in Word to PDF Converter, Excel to PDF Converter, Address Label Maker, Bulk Certificate Maker, Barcode Generator, Handwriting Worksheet Maker, WhatsApp Chat to PDF, EPUB to PDF, Fillable PDF Form Creator, Outlook MSG and EML Viewer, Org Chart Maker, Family Tree Maker, Gantt Chart Maker, School Timetable Maker, Tournament Bracket Maker, Seating Chart Planner, Test Paper Checker and Photo to Cross-Stitch Pattern and shaping text with them, so that Hindi letters join as they should, as part of pdf-lib (ADR 0087, ADR 0090, ADR 0092, ADR 0093, ADR 0094, ADR 0096, ADR 0099, ADR 0104)",
    sourceUrls: ["https://github.com/Hopding/fontkit", "https://github.com/foliojs/fontkit"],
    notice: `fontkit is by Devon Govett; @pdf-lib/fontkit is Andrew Dillon's build of it for pdf-lib. Both are published under the MIT License. ${MIT_TERMS} The build bundles: the Brotli decoder, Copyright 2013 Google Inc., under the Apache License 2.0 (${APACHE_TERMS}); base64-arraybuffer, Copyright (c) 2012 Niklas von Hertzen, under the MIT License; and code from Node.js, Copyright Joyent, Inc. and other Node contributors, under the MIT License.`,
  },
  {
    name: "regenerator-runtime",
    version: "0.14.1",
    license: "MIT",
    url: "https://github.com/facebook/regenerator/tree/main/packages/runtime",
    usedFor:
      "Running the part of @pdf-lib/fontkit that shapes Hindi text in Word to PDF Converter, Excel to PDF Converter, Address Label Maker, Bulk Certificate Maker, Barcode Generator, Handwriting Worksheet Maker, WhatsApp Chat to PDF, EPUB to PDF, Fillable PDF Form Creator, Outlook MSG and EML Viewer, Org Chart Maker, Family Tree Maker, Gantt Chart Maker, School Timetable Maker, Tournament Bracket Maker, Seating Chart Planner, Test Paper Checker and Photo to Cross-Stitch Pattern, which expects it to be loaded (ADR 0087, ADR 0090, ADR 0092, ADR 0093, ADR 0094, ADR 0096, ADR 0099, ADR 0104)",
    notice: `Copyright (c) 2014-present, Facebook, Inc. ${MIT_TERMS}`,
  },
  {
    name: "Noto Sans (@expo-google-fonts/noto-sans)",
    version: "0.4.2",
    license: "OFL-1.1",
    url: "https://github.com/notofonts/latin-greek-cyrillic",
    usedFor: `The font Word to PDF Converter, Excel to PDF Converter, Address Label Maker, Bulk Certificate Maker, Barcode Generator, Handwriting Worksheet Maker, WhatsApp Chat to PDF, EPUB to PDF, Fillable PDF Form Creator, Outlook MSG and EML Viewer, Org Chart Maker, Family Tree Maker, Gantt Chart Maker, School Timetable Maker, Tournament Bracket Maker, Seating Chart Planner, Test Paper Checker and Photo to Cross-Stitch Pattern use for Latin, Greek and Cyrillic text in a sans-serif typeface, and the font Burn Subtitles into Video and Audio to Video with Waveform draw with, served unmodified from ${fontBase(FONT_PACKAGES[0])} (ADR 0087, ADR 0090, ADR 0091, ADR 0092, ADR 0093, ADR 0094, ADR 0096, ADR 0099, ADR 0104)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[0])}OFL.txt`],
    sourceUrls: [
      "https://github.com/notofonts/latin-greek-cyrillic",
      "https://github.com/expo/google-fonts",
    ],
    notice:
      "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/noto-sans, and are served unmodified.",
  },
  {
    name: "Noto Serif (@expo-google-fonts/noto-serif)",
    version: "0.4.2",
    license: "OFL-1.1",
    url: "https://github.com/notofonts/latin-greek-cyrillic",
    usedFor: `The font Word to PDF Converter, Excel to PDF Converter, Address Label Maker, Bulk Certificate Maker, EPUB to PDF and Outlook MSG and EML Viewer embed for Latin, Greek and Cyrillic text in a serif typeface, served unmodified from ${fontBase(FONT_PACKAGES[1])} (ADR 0087, ADR 0090, ADR 0092, ADR 0093, ADR 0094)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[1])}OFL.txt`],
    sourceUrls: [
      "https://github.com/notofonts/latin-greek-cyrillic",
      "https://github.com/expo/google-fonts",
    ],
    notice:
      "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/noto-serif, and are served unmodified.",
  },
  {
    name: "Noto Sans Mono (@expo-google-fonts/noto-sans-mono)",
    version: "0.4.2",
    license: "OFL-1.1",
    url: "https://github.com/notofonts/latin-greek-cyrillic",
    usedFor: `The font Word to PDF Converter, Excel to PDF Converter, EPUB to PDF and Outlook MSG and EML Viewer embed for text in a monospace typeface, Photo to Cross-Stitch Pattern prints its symbols in and Code to Image Converter draws code in, served unmodified from ${fontBase(FONT_PACKAGES[2])} (ADR 0087, ADR 0090, ADR 0094, ADR 0099)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[2])}OFL.txt`],
    sourceUrls: [
      "https://github.com/notofonts/latin-greek-cyrillic",
      "https://github.com/expo/google-fonts",
    ],
    notice:
      "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/noto-sans-mono, and are served unmodified.",
  },
  {
    name: "Noto Sans Devanagari (@expo-google-fonts/noto-sans-devanagari)",
    version: "0.4.2",
    license: "OFL-1.1",
    url: "https://github.com/notofonts/devanagari",
    usedFor: `The font Word to PDF Converter, Excel to PDF Converter, Address Label Maker, Bulk Certificate Maker, Barcode Generator, Handwriting Worksheet Maker, WhatsApp Chat to PDF, EPUB to PDF, Fillable PDF Form Creator, Outlook MSG and EML Viewer, Org Chart Maker, Family Tree Maker, Gantt Chart Maker, School Timetable Maker, Tournament Bracket Maker, Seating Chart Planner, Test Paper Checker and Photo to Cross-Stitch Pattern use for Hindi, Marathi and other Devanagari text, served unmodified from ${fontBase(FONT_PACKAGES[3])} (ADR 0087, ADR 0090, ADR 0092, ADR 0093, ADR 0094, ADR 0096, ADR 0099, ADR 0104)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[3])}OFL.txt`],
    sourceUrls: ["https://github.com/notofonts/devanagari", "https://github.com/expo/google-fonts"],
    notice:
      "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/devanagari). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/noto-sans-devanagari, and are served unmodified.",
  },
  {
    name: "Andika (@expo-google-fonts/andika)",
    version: "0.4.1",
    license: "OFL-1.1",
    url: "https://github.com/silnrsi/font-andika",
    usedFor: `The print letters of Handwriting Worksheet Maker, from which it works out the lines to trace, served unmodified from ${fontBase(FONT_PACKAGES[4])} (ADR 0092)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[4])}OFL.txt`],
    sourceUrls: ["https://github.com/silnrsi/font-andika", "https://github.com/expo/google-fonts"],
    notice:
      'Copyright (c) 2004-2022 SIL International (http://www.sil.org/) with Reserved Font Names "Andika" and "SIL". This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts\' builds, as published in @expo-google-fonts/andika, and are served unmodified.',
  },
  {
    name: "Playwrite India (@expo-google-fonts/playwrite-in)",
    version: "0.4.1",
    license: "OFL-1.1",
    url: "https://github.com/TypeTogether/Playwrite",
    usedFor: `The joined letters of Handwriting Worksheet Maker, from which it works out the lines to trace, served unmodified from ${fontBase(FONT_PACKAGES[5])} (ADR 0092)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[5])}OFL.txt`],
    sourceUrls: [
      "https://github.com/TypeTogether/Playwrite",
      "https://github.com/expo/google-fonts",
    ],
    notice:
      "Copyright 2023 The Playwrite Project Authors (https://github.com/TypeTogether/Playwrite). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/playwrite-in, and are served unmodified.",
  },
  {
    name: "Great Vibes (@expo-google-fonts/great-vibes)",
    version: "0.4.1",
    license: "OFL-1.1",
    url: "https://github.com/googlefonts/great-vibes",
    usedFor: `The flowing hand Bulk Certificate Maker offers for names, served unmodified from ${fontBase(FONT_PACKAGES[6])} (ADR 0092)`,
    licenseFiles: [`${fontBase(FONT_PACKAGES[6])}OFL.txt`],
    sourceUrls: [
      "https://github.com/googlefonts/great-vibes",
      "https://github.com/expo/google-fonts",
    ],
    notice:
      "Copyright 2015 The Great Vibes Pro Project Authors (https://github.com/googlefonts/great-vibes). This Font Software is licensed under the SIL Open Font License, Version 1.1. The font files are Google Fonts' builds, as published in @expo-google-fonts/great-vibes, and are served unmodified.",
  },
];
