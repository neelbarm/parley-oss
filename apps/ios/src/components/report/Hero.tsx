// Ownership: The hero (v7 Graphite+): the hero gradient (`#1A1B20` to `#121316` dark, `#F4F5F8` to `#FBFBFC` light),
// a 1 px line under it; no image, nothing from the network. The byline (the lead's avatar and name, then what and where), the title in the
// serif 34/36, the lede the lead wrote (never one Parley made), the headline figure in the serif, then the stat
// grid. The room card draws a miniature of this same component, so a card and the page cannot drift apart.
import { Platform, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { balanceWrap } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { FactChips, HeadlineFigure, type BandFigure } from "./FigureBand";
import { serif } from "./serif";
import { Avatar } from "../ui/Avatar";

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
    <View testID="hero" style={{ paddingTop: 20 + (hero.extraTop ?? 0), paddingHorizontal: 16, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: t.c.hairline, backgroundColor: t.c.hero[1], ...(Platform.OS === "web" ? ({ backgroundImage: `linear-gradient(180deg, ${t.c.hero[0]} 0%, ${t.c.hero[1]} 100%)` } as object) : null) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLabel={`${hero.by.name}. ${hero.meta}`} accessible>
        <Avatar handle={hero.by.handle} px={18} />
        <Txt variant="label" weight={600} tone="ink1">{hero.by.name}</Txt>
        <Txt variant="label" weight={400} tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>{hero.meta}</Txt>
      </View>
      <Txt accessibilityRole="header" testID="hero-title" style={[serif(34, 37, -0.75), balanceWrap, { color: t.c.ink1, marginTop: 12 }]}>{hero.title}</Txt>
      {hero.lede ? <Txt variant="body" testID="hero-lede" style={{ marginTop: 10, maxWidth: 620, lineHeight: 23, color: t.c.inkBody }}>{hero.lede}</Txt> : null}
      {headline ? (
        <View style={{ marginTop: 18 }}>
          <HeadlineFigure figure={headline} size={40} />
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

/** v7: the hero follows the app's theme (the light hero is a pale gradient), no longer dark in both. */
export function Hero({ hero, children }: { hero: HeroModel; children?: React.ReactNode }) {
  return <HeroInner hero={hero}>{children}</HeroInner>;
}
