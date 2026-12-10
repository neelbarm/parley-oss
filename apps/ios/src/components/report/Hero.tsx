// Ownership: The hero: one dark surface in both themes (surface 3 fading to surface 1, top to bottom, a `line.strong`
// hairline under it; no image, nothing from the network). The byline (the lead's dot and name, then what and where), the title in the
// serif 40/42, the lede the lead wrote (never one Parley made), the headline figure and the fact chips. The room card draws a miniature
// of this same component, so a card and the page cannot drift apart.
import { Platform, View } from "react-native";
import { ThemeScope, useTheme } from "../../theme/ThemeProvider";
import { balanceWrap, hueFor } from "../../theme/theme";
import { Dot } from "../ui/Dot";
import { Txt } from "../ui/Txt";
import { FactChips, HeadlineFigure, type BandFigure } from "./FigureBand";
import { serif } from "./serif";

export type HeroModel = {
  /** The lead's handle and shown name. */
  by: { handle: string; name: string };
  /** "Result, in Main · Not yet accepted". */
  meta: string;
  title: string;
  lede?: string;
  figures?: BandFigure[];
  /** Extra chips after the key figures' (the csv reader's row and column counts: Parley's own numbers, in Inter). */
  chips?: BandFigure[];
  /** Room for a bar drawn over the top of the page. */
  extraTop?: number;
};

function HeroInner({ hero, children }: { hero: HeroModel; children?: React.ReactNode }) {
  const t = useTheme();
  const [headline, ...more] = hero.figures ?? [];
  const rest = [...more, ...(hero.chips ?? [])];
  return (
    <View testID="hero" style={{ paddingTop: 26 + (hero.extraTop ?? 0), paddingHorizontal: 20, paddingBottom: 22, borderBottomWidth: 1, borderBottomColor: t.c.line2, backgroundColor: Platform.OS === "web" ? t.c.s2 : t.c.s2, ...(Platform.OS === "web" ? ({ backgroundImage: `linear-gradient(180deg, ${t.c.s3}, ${t.c.s1})` } as object) : null) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }} accessibilityLabel={`${hero.by.name}. ${hero.meta}`} accessible>
        <Dot color={hueFor(t, hero.by.handle)} px={7} />
        <Txt variant="label" weight={500} tone="ink2">{hero.by.name}</Txt>
        <Txt variant="label" tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>{hero.meta}</Txt>
      </View>
      <Txt accessibilityRole="header" testID="hero-title" style={[serif(40, 42, -0.8), balanceWrap, { color: t.c.ink1, marginTop: 14 }]}>{hero.title}</Txt>
      {hero.lede ? <Txt variant="lede" tone="body" testID="hero-lede" style={{ marginTop: 12, maxWidth: 620 }}>{hero.lede}</Txt> : null}
      {headline ? (
        <View style={{ marginTop: 22 }}>
          <HeadlineFigure figure={headline} />
        </View>
      ) : null}
      {rest.length ? (
        <View style={{ marginTop: 16 }}>
          <FactChips figures={rest} />
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Hero({ hero, children }: { hero: HeroModel; children?: React.ReactNode }) {
  return (
    <ThemeScope mode="dark">
      <HeroInner hero={hero}>{children}</HeroInner>
    </ThemeScope>
  );
}
