// Ownership: Empty states — left-aligned at the gutter, the title in `bodyStrong`, the sentence in `callout` ink 3
// (at most 320 wide), and at most one secondary button 16 under it. No icon, no artwork, nothing centred.
import { View } from "react-native";
import { Button } from "../ui/Buttons";
import { Txt } from "../ui/Txt";

export function EmptyState({ title, sentence, action, onAction, testID }: { title: string; sentence: string; action?: string; onAction?: () => void; testID?: string }) {
  return (
    <View testID={testID} style={{ gap: 4, paddingTop: 16 }}>
      <Txt variant="bodyStrong" accessibilityRole="header">
        {title}
      </Txt>
      <Txt variant="callout" tone="ink3" style={{ maxWidth: 320 }}>
        {sentence}
      </Txt>
      {action && onAction ? <Button label={action} onPress={onAction} style={{ marginTop: 12 }} /> : null}
    </View>
  );
}
