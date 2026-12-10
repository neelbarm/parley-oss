// Ownership: Error boundaries — a calm, left-anchored retry state for any failure (one sentence, no icons, no red);
// only explicit UNAUTHORIZED signs the device out.
import { Component, Fragment, type ReactNode } from "react";
import { View } from "react-native";
import { isUnauthorizedError } from "../data/authErrors";
import { useTheme } from "../theme/ThemeProvider";
import { Button } from "./ui/Buttons";
import { PressableScale } from "./ui/PressableScale";
import { Txt } from "./ui/Txt";

export function CalmRetry({ title, body, onRetry, secondary }: { title: string; body: string; onRetry: () => void; secondary?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  return (
    <View accessibilityRole="alert" style={{ flex: 1, justifyContent: "center", padding: 28, gap: 10, backgroundColor: t.c.ground }}>
      <Txt variant="headline">{title}</Txt>
      <Txt variant="body" tone="ink2" style={{ maxWidth: 320 }}>
        {body}
      </Txt>
      <Button label="Try again" onPress={onRetry} style={{ marginTop: 8 }} />
      {secondary ? (
        <PressableScale accessibilityLabel={secondary.label} onPress={secondary.onPress} style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}>
          <Txt variant="button" tone="ink2" style={{ fontSize: 14 }}>
            {secondary.label}
          </Txt>
        </PressableScale>
      ) : null}
    </View>
  );
}

type Props = {
  children: ReactNode;
  /** Called once for an explicit server UNAUTHORIZED error (the boundary then renders nothing). */
  onUnauthorized: () => void;
  /** Renders the calm state; `retry` remounts the children. */
  fallback: (retry: () => void) => ReactNode;
};
type State = { error: unknown; attempt: number };

export class RoomBoundary extends Component<Props, State> {
  override state: State = { error: null, attempt: 0 };
  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error("unknown") };
  }
  override componentDidCatch(error: unknown) {
    if (isUnauthorizedError(error)) this.props.onUnauthorized();
  }
  private retry = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  override render() {
    if (this.state.error !== null) {
      if (isUnauthorizedError(this.state.error)) return null;
      return this.props.fallback(this.retry);
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

/** Per-route expo-router `ErrorBoundary` export: one bad artifact cannot take the room down. UNAUTHORIZED is re-thrown to the root boundary. */
export function RouteError({ error, retry }: { error: Error; retry: () => void }) {
  if (isUnauthorizedError(error)) throw error;
  return <CalmRetry title="Something didn't load" body="This screen hit a snag. Your room and messages are fine." onRetry={retry} />;
}
