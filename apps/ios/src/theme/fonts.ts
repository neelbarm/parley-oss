// Ownership: The two bundled v6 faces (both SIL OFL 1.1, see THIRD-PARTY-FONTS.md) and the face/weight -> fontFamily resolver.
// Inter at 400, 500, 600 and 700 for everything; JetBrains Mono at 400 and 500 for code and identifiers.
// Static cuts only: React Native picks a cut by family name, so every text style goes through `fontFamily()`.
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_500Medium } from "@expo-google-fonts/jetbrains-mono/500Medium";

// The document's voice, Newsreader 500 (SIL OFL). A static cut instanced from the repo's variable file
// (design/fonts, wght 500, opsz 36) because React Native picks a cut by family name. Used only by the report reader.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a bundled asset (there is no module declaration for .ttf)
const Newsreader_500Medium: number = require("../../assets/fonts/Newsreader-Medium.ttf");

/** Passed to `useFonts` once at the root. Keys are the family names used in styles. */
export const FONT_ASSETS = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
  Newsreader_500Medium,
} as const;

export type TextFace = "sans" | "mono" | "serif";
export type FontWeight = 400 | 500 | 600 | 700;

const SANS = { 400: "Inter_400Regular", 500: "Inter_500Medium", 600: "Inter_600SemiBold", 700: "Inter_700Bold" } as const;
const MONO = { 400: "JetBrainsMono_400Regular", 500: "JetBrainsMono_500Medium" } as const;

/** The scale uses only 400, 500, 600 and 700, so a weight maps straight to its cut (anything else snaps down to the nearest). */
function snap(weight: number): FontWeight {
  if (weight >= 700) return 700;
  if (weight >= 600) return 600;
  if (weight >= 500) return 500;
  return 400;
}

/** The serif has one cut (500): the document's title, figures and headings, never Parley's words. */
export const SERIF_FAMILY = "Newsreader_500Medium";

export function fontFamily(face: TextFace, weight: number): string {
  if (face === "serif") return SERIF_FAMILY;
  const w = snap(weight);
  if (face === "mono") return w >= 500 ? MONO[500] : MONO[400];
  return SANS[w];
}
