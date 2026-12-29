// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary = {
  brandName: "Height Map Generator",
  menuOpen: "Open menu",
  menuClose: "Close menu",
  skipToContent: "Skip to content",

  // Terrain Studio
  terrainSeedLabel: "Seed",
  terrainSeedHint: "Any text — the same seed with the same settings gives the same map",
  terrainScaleLabel: "Landform scale",
  terrainOctavesLabel: "Detail layers",
  terrainRoughnessLabel: "Roughness",
  terrainWidthLabel: "Width (px)",
  terrainHeightLabel: "Height (px)",
  depthLabel: "Bit depth",
  depth8: "8-bit",
  depth16: "16-bit",
  terrainGenerate: "Generate height map",
  terrainGenerateWaiting: "Generating…",
  terrainNotReady: "Choose a seed to generate",
  terrainSample: "Try a sample",
  terrainRegenerate: "Generate again",
  terrainReset: "Reset",
  terrainMoreOptions: "More options",
  terrainWorking: "Generating terrain from your seed…",
  terrainDone: "Height map ready — verified grayscale PNG",
  terrainError: "Generation failed. Your settings are unchanged — try again.",
  grayscaleView: "Grayscale",
  shadedView: "Shaded 3D",
  shadedUnavailable: "3D shading is unavailable here; the grayscale view and the exported PNG carry the full height field.",
  dragToRotate: "Drag to rotate",
  downloadPng: "Download PNG",
  downloadWaiting: "Encoding…",
  verificationOk: "Read-back verified: PNG header, size and bit depth match",
  verificationFailed: "Read-back failed: the encoded PNG did not match. No download was offered — try again.",
  outputLabel: "Output",
  minLabel: "Min value",
  maxLabel: "Max value",
  bitDepthLabel: "Bit depth",

  // Image to heightmap converter
  imageSourceLabel: "Source picture",
  imageSourceHint: "PNG, JPEG or WebP, up to 20 MB and 40 megapixels. Nothing leaves this browser tab.",
  imageChoose: "Choose file",
  imageDropHint: "Drop a picture here, or",
  imageBlackpointLabel: "Black point (%)",
  imageWhitepointLabel: "White point (%)",
  imageBlurLabel: "Blur passes",
  imageInvertLabel: "Invert (dark high)",
  imageInvertWhite: "White high",
  imageConvert: "Convert to height map",
  imageConvertWaiting: "Converting…",
  imageNotReady: "Choose a picture to convert",
  imageWorking: "Reading your picture locally…",
  imageDone: "Height map converted — verified grayscale PNG",
  imageError: "Conversion failed. Your file and settings are unchanged.",
  imageSample: "Use the sample picture",
  imageDimensionsLabel: "Source size",
  imageReplace: "Replace picture",
  imageClear: "Clear",

  // shared footer words
  footerBuilt: "Runs entirely in your browser. No upload, no account, no watermark.",
  footerToolsHeading: "Tools",
  footerPagesHeading: "Pages",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
