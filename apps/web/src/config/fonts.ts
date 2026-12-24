// Where the fonts the PDF converters embed (ADR 0087, ADR 0090), the video tools draw with
// (ADR 0091) and the print tools use (ADR 0092) are served on this site. The route
// `pages/vendor/[font]/[...path].ts` copies them, unmodified, from the installed
// `@expo-google-fonts/*` packages, which publish Google Fonts' TTF builds under the OFL.
// Each package has its own folder named after it and its exact version, so a folder never changes
// (ADR 0061), and each folder serves the font licence next to the fonts, as the OFL asks.

/** One font package: its folder on this site, and the files served from it. */
export interface FontPackage {
  /** The npm package, as in tools/package.json. */
  name: string;
  /** Matches tools/package.json. A test keeps the two in step. */
  version: string;
  /** Package path to published name. */
  files: Readonly<Record<string, string>>;
}

const LICENSE = { LICENSE_FONT: "OFL.txt" } as const;

export const FONT_PACKAGES = [
  {
    name: "@expo-google-fonts/noto-sans",
    version: "0.4.2",
    files: {
      "400Regular/NotoSans_400Regular.ttf": "NotoSans_400Regular.ttf",
      "400Regular_Italic/NotoSans_400Regular_Italic.ttf": "NotoSans_400Regular_Italic.ttf",
      "700Bold/NotoSans_700Bold.ttf": "NotoSans_700Bold.ttf",
      "700Bold_Italic/NotoSans_700Bold_Italic.ttf": "NotoSans_700Bold_Italic.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/noto-serif",
    version: "0.4.2",
    files: {
      "400Regular/NotoSerif_400Regular.ttf": "NotoSerif_400Regular.ttf",
      "400Regular_Italic/NotoSerif_400Regular_Italic.ttf": "NotoSerif_400Regular_Italic.ttf",
      "700Bold/NotoSerif_700Bold.ttf": "NotoSerif_700Bold.ttf",
      "700Bold_Italic/NotoSerif_700Bold_Italic.ttf": "NotoSerif_700Bold_Italic.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/noto-sans-mono",
    version: "0.4.2",
    files: {
      "400Regular/NotoSansMono_400Regular.ttf": "NotoSansMono_400Regular.ttf",
      "700Bold/NotoSansMono_700Bold.ttf": "NotoSansMono_700Bold.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/noto-sans-devanagari",
    version: "0.4.2",
    files: {
      "100Thin/NotoSansDevanagari_100Thin.ttf": "NotoSansDevanagari_100Thin.ttf",
      "400Regular/NotoSansDevanagari_400Regular.ttf": "NotoSansDevanagari_400Regular.ttf",
      "700Bold/NotoSansDevanagari_700Bold.ttf": "NotoSansDevanagari_700Bold.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/andika",
    version: "0.4.1",
    files: {
      "400Regular/Andika_400Regular.ttf": "Andika_400Regular.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/playwrite-in",
    version: "0.4.1",
    files: {
      "100Thin/PlaywriteIN_100Thin.ttf": "PlaywriteIN_100Thin.ttf",
      ...LICENSE,
    },
  },
  {
    name: "@expo-google-fonts/great-vibes",
    version: "0.4.1",
    files: {
      "400Regular/GreatVibes_400Regular.ttf": "GreatVibes_400Regular.ttf",
      ...LICENSE,
    },
  },
] as const satisfies readonly FontPackage[];

/** "@expo-google-fonts/noto-sans" → "expo-google-fonts-noto-sans": the folder on this site. */
export const fontFolder = (name: string) => name.replace(/^@/, "").replace("/", "-");

/** The served folder of a font package, with its version: "/vendor/expo-google-fonts-noto-sans/0.4.2/". */
export const fontBase = (font: FontPackage) => `/vendor/${fontFolder(font.name)}/${font.version}/`;

/** Every served font file, as a path on this site. */
export const FONT_URLS: readonly string[] = FONT_PACKAGES.flatMap((font) =>
  Object.values(font.files).map((file) => `${fontBase(font)}${file}`),
);
