// Ownership: What the sign-in flow says on screen (DESIGN-V4 §9.18): the one-sentence cross-site confirm with Continue
// (owner ink) and Cancel, "Checking…", the opened sentence and errors. Errors are one sentence in ink 2, never red.
import { useEffect } from "react";
import { AccessibilityInfo, View } from "react-native";
import { Button, TextButton } from "../../components/ui/Buttons";
import { Txt } from "../../components/ui/Txt";
import type { SignInStep } from "../../data/connections/useSignInFlow";

export function crossSiteSentence(signInHost: string, serverHost: string): string {
  return `You'll sign in at ${signInHost}, not ${serverHost}.`;
}

export function SignInSteps({ step, offline, onContinue, onCancel }: { step: SignInStep; offline: boolean; onContinue: () => void; onCancel: () => void }) {
  const sentence = step.kind === "confirm" ? crossSiteSentence(step.signInHost, step.serverHost) : null;
  // VoiceOver hears the host before anything else, and Continue names it too.
  useEffect(() => {
    if (sentence) AccessibilityInfo.announceForAccessibility(sentence);
  }, [sentence]);
  switch (step.kind) {
    case "idle":
      return null;
    case "working":
      return (
        <Txt variant="body" tone="ink2" accessibilityLiveRegion="polite">
          Checking…
        </Txt>
      );
    case "confirm":
      return (
        <View style={{ gap: 12 }} testID="cross-site-confirm">
          <Txt variant="body" tone="ink1">
            {sentence}
          </Txt>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 22 }}>
            <Button label="Continue" accessibilityLabel={`Continue to ${step.signInHost}`} disabled={offline} onPress={onContinue} style={{ height: 44, borderRadius: 22, paddingHorizontal: 20, opacity: offline ? 0.45 : 1 }} />
            <TextButton label="Cancel" onPress={onCancel} />
          </View>
        </View>
      );
    case "opened":
      return (
        <Txt variant="body" tone="ink2">
          {`Finish signing in at ${step.signInHost}, then come back.`}
        </Txt>
      );
    case "error":
      return (
        <Txt variant="body" tone="ink2" accessibilityRole="alert">
          {step.text}
        </Txt>
      );
  }
}
