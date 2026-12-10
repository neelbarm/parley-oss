// Ownership: iPhone card → viewer (moment 6) — Link.AppleZoom into the formSheet route (iOS 18+), timed for the 350 ms gate.
import { Link } from "expo-router";
import { Pressable } from "react-native";
import { CARD_TO_VIEWER } from "../../lib/flags";
import { markViewerOpenStart } from "../../lib/viewerTiming";
import type { ArtifactLinkProps } from "./ArtifactLink";

export function ArtifactLink({ artifactId, label, children }: ArtifactLinkProps) {
  const href = { pathname: "/artifact/[id]" as const, params: { id: artifactId } };
  if (CARD_TO_VIEWER === "appleZoom") {
    return (
      <Link href={href} asChild onPress={markViewerOpenStart}>
        <Pressable accessibilityRole="button" accessibilityLabel={label}>
          <Link.AppleZoom>{children}</Link.AppleZoom>
        </Pressable>
      </Link>
    );
  }
  return (
    <Link href={href} asChild onPress={markViewerOpenStart}>
      <Pressable accessibilityRole="button" accessibilityLabel={label}>
        {children}
      </Pressable>
    </Link>
  );
}
