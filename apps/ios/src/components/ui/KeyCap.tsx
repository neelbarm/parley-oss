// Ownership: The key cap (v7: 18 px, radius 6, `bg.4`, `micro`, ink 2). `outline` is the cap beside "Or say it in
// your own words" (a plus, no fill, a strong edge); `primary` is the chosen answer.
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, size } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Txt } from "./Txt";

export function KeyCap({ label, outline, primary }: { label?: string; outline?: boolean; primary?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        minWidth: size.keyCap,
        height: size.keyCap,
        paddingHorizontal: outline ? 0 : 5,
        borderRadius: radius.key,
        backgroundColor: outline ? "transparent" : primary ? t.c.primary : t.c.s3,
        borderWidth: outline ? 1 : 0,
        borderColor: t.c.line2,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {outline ? <Icon name="plus" size={12} color={t.c.ink3} /> : (
        <Txt variant="micro" color={primary ? t.c.onPrimary : t.c.ink2} tabularNums>
          {label}
        </Txt>
      )}
    </View>
  );
}
