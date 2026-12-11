// Ownership: One agent's setup (DESIGN-V4 §9.14), pushed inside the Invite sheet — the agent's dot (dim, then ring while
// waiting), numbered steps (key caps: first / then / last), Copy setup (the one primary; mints a token on tap, shows it never)
// and Open <app> (secondary), then a live "Waiting for <agent> to say hello…" row. On hello the dot goes solid, the title becomes
// "<agent> is in" and its first message is shown as a message row.
import { AGENT_HANDLES, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Icon, type AnyIconName } from "../../src/components/icons/Icon";
import { Dot } from "../../src/components/ui/Dot";
import { KeyCap } from "../../src/components/ui/KeyCap";
import { AgentMarkdown } from "../../src/components/markdown/AgentMarkdown";
import { AppMenu } from "../../src/components/ui/AppMenu";
import { Button as UiButton } from "../../src/components/ui/Buttons";
import { Panel, Sheet } from "../../src/components/ui/Sheet";
import { Txt } from "../../src/components/ui/Txt";
import { useUi } from "../../src/components/ui/UiProvider";
import { RequireRoom } from "../../src/components/RequireRoom";
import { useRoom } from "../../src/data/RoomContext";
import { guardClipboard } from "../../src/lib/clipboardGuard";
import { formatClock } from "../../src/lib/format";
import { haptics } from "../../src/lib/haptics";
import { openExternal } from "../../src/lib/openExternal";
import { useLinkOpener } from "../../src/lib/useLinkOpener";
import { hasSaidHello } from "../../src/room/agentStatus";
import { copySetupFlow, getHeldSetup, revokeAgentKeys } from "../../src/room/copySetup";
import { INVITE_COPY } from "../../src/room/inviteCopy";
import { useTheme } from "../../src/theme/ThemeProvider";
import { hueFor, space } from "../../src/theme/theme";
import { Enter } from "../../src/components/ui/Enter";
import { Avatar } from "../../src/components/ui/Avatar";
export { RouteError as ErrorBoundary } from "../../src/components/RoomBoundary";

export default function InviteAgentRoute() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  if (!(AGENT_HANDLES as readonly string[]).includes(handle)) return <Redirect href="/invite" />;
  return (
    <RequireRoom>
      <InviteAgent handle={handle as AgentHandle} />
    </RequireRoom>
  );
}

const STEP_LABELS = ["first", "then", "last"] as const;

function Button({ label, icon, primary, onPress, busy, disabled }: { label: string; icon: AnyIconName; primary?: boolean; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  return <UiButton label={label} icon={icon} kind={primary ? "primary" : "secondary"} align="stretch" onPress={onPress} busy={busy} disabled={disabled} />;
}

function InviteAgent({ handle }: { handle: AgentHandle }) {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const open = useLinkOpener();
  const { state, actions } = useRoom();
  const copy = INVITE_COPY[handle];
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ text: string; at: number } | null>(() => {
    const h = getHeldSetup(handle);
    return h ? { text: h.text, at: h.mintedAt } : null;
  });
  const [error, setError] = useState<string | null>(null);
  const row = state.agents.find((a) => a.handle === handle);

  // Hello: a post from this agent since the setup was copied, or an agent that had already connected.
  const since = setup?.at ?? null;
  const helloMsg =
    since !== null
      ? state.messages.find((m) => m.author === handle && m.createdAt >= since - 1000)
      : row && hasSaidHello(row)
        ? [...state.messages].reverse().find((m) => m.author === handle)
        : undefined;
  const isIn = Boolean(helloMsg) || (since === null && row !== undefined && hasSaidHello(row));
  const waiting = !isIn && !copy.pingOnly && (since !== null || (row !== undefined && row.activeTokens > 0));
  const announced = useRef(isIn);
  useEffect(() => {
    if (isIn && !announced.current) {
      announced.current = true;
      haptics.success();
    }
  }, [isIn]);

  const copySetup = async () => {
    if (!state.siteUrl) {
      setError("This build doesn't know the room's address, so it can't make a setup.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await copySetupFlow({
        handle,
        siteUrl: state.siteUrl,
        mintToken: actions.mintToken,
        listTokens: actions.listTokens,
        revokeToken: actions.revokeToken,
        copy: (text) => Clipboard.setStringAsync(text).then(() => undefined),
      });
      guardClipboard(res.text);
      haptics.success();
      setSetup({ text: res.text, at: res.at });
      ui.toast(res.reused ? "Copied again" : `Copied. Paste it into ${copy.app}.`);
    } catch {
      setError("Couldn't make a setup right now. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const revokeAll = async () => {
    const ok = await ui.confirm({
      title: `Disconnect ${name}?`,
      message: `${name}'s keys stop working at once. You can invite it again any time.`,
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;
    const done = await revokeAgentKeys(handle, actions);
    if (done) setSetup(null);
    ui.toast(done ? `${name} disconnected` : `Couldn't disconnect ${name}. Try again.`);
  };

  const title = isIn ? `${name} is in` : name;
  const lede = isIn ? "Its key took its colour the moment its first message arrived." : copy.lede;

  return (
    <Sheet
      title={title}
      hideTitle
      back={{ label: "All agents", onPress: () => (router.canGoBack() ? router.back() : router.replace("/invite")) }}
      trailing={
        !copy.pingOnly && row && row.activeTokens > 0 ? (
          <AppMenu accessibilityLabel={`${name} options`} items={[{ id: "revoke", title: "Disconnect and revoke keys", icon: "trash" }]} onSelect={() => void revokeAll()}>
            <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Icon name="more" size={20} color={t.c.ink2} />
            </View>
          </AppMenu>
        ) : null
      }
    >
      <View style={{ paddingTop: 6, alignItems: "flex-start" }}>
        <Dot color={hueFor(t, handle)} px={10} shape={isIn || (copy.pingOnly && row?.mode === "ping") ? "solid" : waiting ? "ring" : "dim"} />
        <Txt variant="title" accessibilityRole="header" style={{ marginTop: 10 }}>
          {title}
        </Txt>
        <Txt variant="callout" tone="ink2" style={{ marginTop: 4, maxWidth: 320 }}>
          {lede}
        </Txt>
      </View>

      {isIn && helloMsg ? (
        <Enter kind="fade">
          <Panel padded>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Avatar handle={handle} px={18} />
              <Txt variant="labelStrong">{name}</Txt>
              <Txt variant="caption" tone="ink3" tabularNums>
                {formatClock(helloMsg.createdAt)}
              </Txt>
            </View>
            <View style={{ marginTop: space.headerToText }}>
              <AgentMarkdown text={helloMsg.text || "Hello."} onLink={open} author={handle} />
            </View>
          </Panel>
        </Enter>
      ) : (
        <Panel>
          {copy.steps.map((s, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 10, minHeight: 48, paddingVertical: 10, alignItems: "flex-start", borderTopWidth: i ? 1 : 0, borderTopColor: t.c.hairline }}>
              <View accessibilityLabel={STEP_LABELS[i]} style={{ marginTop: 1 }}>
                <KeyCap label={String(i + 1)} />
              </View>
              <Txt variant="body" style={{ flex: 1 }}>
                {s}
              </Txt>
            </View>
          ))}
        </Panel>
      )}

      <View style={{ gap: 8 }}>
        {copy.pingOnly ? (
          <Button
            primary={row?.mode !== "ping"}
            icon={row?.mode === "ping" ? "check" : "arrow-up-right"}
            label={row?.mode === "ping" ? "Ping is on" : `Use Ping for ${name}`}
            onPress={() => {
              actions.setAgentMode(handle, "ping");
              haptics.success();
              ui.toast(`${name} is set to Ping`);
            }}
          />
        ) : (
          <Button primary={!isIn && !setup} icon="copy" label={setup || isIn ? "Copy setup again" : "Copy setup"} busy={busy} disabled={busy} onPress={() => void copySetup()} />
        )}
        {copy.openUrl && copy.openLabel ? (
          <Button icon="external" label={copy.openLabel} onPress={() => void openExternal(copy.openUrl!).catch(() => ui.toast("Couldn't open it"))} />
        ) : null}
      </View>

      {error ? (
        <Txt variant="caption" tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}

      {waiting ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Dot color={hueFor(t, handle)} shape="ring" />
          <Txt variant="callout" tone="ink2">
            {`Waiting for ${name} to say hello…`}
          </Txt>
        </View>
      ) : null}

      <Txt variant="caption" tone="ink3">
        {isIn
          ? `The private key was shown once. To replace it, choose Set up again in the … menu on ${name} in People.`
          : setup
            ? "The key sits on your clipboard, which Parley clears after 2 minutes. Parley keeps only a fingerprint of it; copying again within 5 minutes reuses the same key."
            : copy.pingOnly
              ? "Nothing from the room leaves Parley. The ping is one fixed line, and you press send."
              : `Paste it into ${copy.pasteWhere}. Nothing from the room is included.`}
      </Txt>
    </Sheet>
  );
}
