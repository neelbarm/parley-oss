// Ownership: Advanced — agent keys (list + revoke; new keys come from Invite), paired devices (revoke others) and this
// room's hidden messages (Restore), on v4 solid panels with plain, uncoloured actions.
import { AGENT_HANDLES, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { Icon } from "../src/components/icons/Icon";
import { Dot } from "../src/components/ui/Dot";
import { PressableScale } from "../src/components/ui/PressableScale";
import { Group, Row, Sheet } from "../src/components/ui/Sheet";
import { Txt } from "../src/components/ui/Txt";
import { useUi } from "../src/components/ui/UiProvider";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRoom } from "../src/data/RoomContext";
import type { HiddenMessageView, TokenRow } from "../src/data/types";
import { formatAgo } from "../src/lib/format";
import { hiddenAgo, hiddenRowParts, hiddenRowText } from "../src/room/hidden";
import { fontFamily } from "../src/theme/fonts";
import { useTheme } from "../src/theme/ThemeProvider";
import { hueFor } from "../src/theme/theme";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

export default function AdvancedRoute() {
  return (
    <RequireRoom>
      <Advanced />
    </RequireRoom>
  );
}

/** One agent's rows inside the shared "Agent keys" panel (QA W-E 23: one ruled panel per group, not a card per agent). */
function AgentKeys({ handle, lastAgent }: { handle: AgentHandle; lastAgent: boolean }) {
  const t = useTheme();
  const ui = useUi();
  const router = useRouter();
  const { actions } = useRoom();
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const load = useCallback(() => void actions.listTokens(handle).then(setTokens).catch(() => setTokens([])), [actions, handle]);
  useEffect(load, [load]);
  const active = (tokens ?? []).filter((x) => x.revokedAt === null);
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  return (
    <View>
      <Row last={lastAgent && active.length === 0}>
        <Dot color={hueFor(t, handle)} shape={active.length ? "solid" : "dim"} />
        <Txt variant="button" style={{ flex: 1 }}>
          {name}
        </Txt>
        <PressableScale onPress={() => router.push({ pathname: "/invite/[handle]", params: { handle } })} visualSize={{ height: 20, width: 70 }}>
          <Txt variant="button" style={{ fontSize: 14 }}>
            New key
          </Txt>
        </PressableScale>
      </Row>
      {active.map((k, i) => (
        <Row key={k.id} last={lastAgent && i === active.length - 1}>
          <Icon name="key" size={16} color={t.c.ink3} />
          <View style={{ flex: 1 }}>
            <Txt variant="label">{k.label ?? "Key"}</Txt>
            <Txt variant="caption" tone="ink3">
              {`Made ${formatAgo(k.createdAt, Date.now())}, ${k.lastUsedAt ? `used ${formatAgo(k.lastUsedAt, Date.now())}` : "not used yet"}`}
            </Txt>
          </View>
          <PressableScale
            accessibilityLabel={`Revoke ${name} key`}
            visualSize={{ height: 20, width: 60 }}
            onPress={async () => {
              const ok = await ui.confirm({ title: `Revoke this ${name} key?`, message: "It stops working immediately.", confirmLabel: "Revoke", destructive: true });
              if (!ok) return;
              await actions.revokeToken(k.id).catch(() => ui.toast("Couldn't revoke"));
              load();
            }}
          >
            <Txt variant="button" style={{ fontSize: 14 }}>
              Revoke
            </Txt>
          </PressableScale>
        </Row>
      ))}
    </View>
  );
}

function HiddenMessages() {
  const ui = useUi();
  const { state, actions } = useRoom();
  const [rows, setRows] = useState<HiddenMessageView[] | null>(null);
  const load = useCallback(() => void actions.listHidden().then(setRows).catch(() => setRows([])), [actions]);
  useEffect(load, [load]);
  if (!rows) return null;
  return (
    <Group title={`Hidden in ${state.roomName || "this room"}`} footer={rows.length ? "Restored messages go back to their place in the room." : undefined}>
      {rows.length === 0 ? (
        <Row last>
          <Txt variant="label" tone="ink2">
            Nothing hidden.
          </Txt>
        </Row>
      ) : (
        rows.map((h, i) => (
          <Row key={h.id} last={i === rows.length - 1}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              {/* Name in UI 600, then the words in ink 2 (QA W-E 23, as on Mac). */}
              <Txt variant="labelStrong">{hiddenRowParts(h, null).who}</Txt>
              <Txt tone="ink2" numberOfLines={2} style={{ fontFamily: fontFamily("sans", 400), fontSize: 15, lineHeight: 20 }}>
                {hiddenRowParts(h, h.artifactId ? (state.artifacts[h.artifactId]?.title ?? null) : null).what}
              </Txt>
              <Txt variant="caption" tone="ink3">{hiddenAgo(h.hiddenAt, Date.now())}</Txt>
            </View>
            <PressableScale
              accessibilityLabel={`Restore ${hiddenRowText(h, null)}`}
              visualSize={{ height: 20, width: 64 }}
              onPress={async () => {
                try {
                  await actions.unhideMessage(h.id);
                  ui.toast("Restored");
                } catch (err) {
                  ui.toast(err instanceof Error ? err.message : "Couldn't restore that message. Try again.");
                }
                load();
              }}
            >
              <Txt variant="button" style={{ fontSize: 14 }}>
                Restore
              </Txt>
            </PressableScale>
          </Row>
        ))
      )}
    </Group>
  );
}

function Advanced() {
  const t = useTheme();
  const ui = useUi();
  const { state, actions } = useRoom();
  return (
    <Sheet title="Advanced" subtitle="Keys are shown once, at setup. Here you can only see and revoke them.">
      <Group title="Agent keys">
        {AGENT_HANDLES.filter((h) => h !== "dots").map((h, i, all) => (
          <AgentKeys key={h} handle={h} lastAgent={i === all.length - 1} />
        ))}
      </Group>
      <Group title="Paired devices">
        {state.devices.map((d, i) => (
          <Row key={d.id} last={i === state.devices.length - 1}>
            <Icon name={d.platform === "mac" ? "laptop" : "link"} size={18} color={t.c.ink2} />
            <View style={{ flex: 1 }}>
              <Txt variant="label">{d.name}</Txt>
              <Txt variant="caption" tone="ink3">
                {d.revokedAt ? "Revoked" : d.isCurrent ? "This device" : `Seen ${formatAgo(d.lastSeenAt, Date.now())}`}
              </Txt>
            </View>
            {!d.isCurrent && !d.revokedAt ? (
              <PressableScale
                visualSize={{ height: 20, width: 60 }}
                accessibilityLabel={`Revoke ${d.name}`}
                onPress={async () => {
                  const ok = await ui.confirm({ title: `Revoke ${d.name}?`, message: "That device is signed out at once.", confirmLabel: "Revoke", destructive: true });
                  if (ok) await actions.revokeDevice(d.id).catch(() => ui.toast("Couldn't revoke"));
                }}
              >
                <Txt variant="button" style={{ fontSize: 14 }}>
                  Revoke
                </Txt>
              </PressableScale>
            ) : null}
          </Row>
        ))}
      </Group>
      <HiddenMessages />
    </Sheet>
  );
}
