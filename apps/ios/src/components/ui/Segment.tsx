// Ownership: Segments: 30 px, radius 8, `label` ink 3; selected is surface 2 with a hairline and ink 1. A count
// after a label is `caption`. The row scrolls sideways; it never wraps.
import { ScrollView, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { PressableScale } from "./PressableScale";
import { Txt } from "./Txt";

export type SegmentItem<K extends string> = { key: K; label: string; count?: number; /** What VoiceOver adds after the label. */ hint?: string };

export function Segments<K extends string>({ items, value, onChange, testID }: { items: SegmentItem<K>[]; value: K; onChange: (key: K) => void; testID?: string }) {
  const t = useTheme();
  return (
    <ScrollView testID={testID} horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 2, paddingHorizontal: 0 }} style={{ flexGrow: 0 }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <PressableScale
            key={it.key}
            testID={`segment-${it.key}`}
            accessibilityRole="tab"
            accessibilityLabel={it.label}
            accessibilityHint={it.hint}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(it.key)}
            visualSize={{ height: 30 }}
            style={{ height: 30, paddingHorizontal: 10, borderRadius: radius.small, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: on ? t.c.s2 : "transparent", borderWidth: 1, borderColor: on ? t.c.hairline : "transparent" }}
          >
            <Txt variant="label" tone={on ? "ink1" : "ink3"}>
              {it.label}
            </Txt>
            {it.count !== undefined ? (
              <Txt variant="caption" tone="ink3" tabularNums style={{ opacity: 0.8 }}>
                {it.count}
              </Txt>
            ) : null}
          </PressableScale>
        );
      })}
      <View style={{ width: 0 }} />
    </ScrollView>
  );
}
