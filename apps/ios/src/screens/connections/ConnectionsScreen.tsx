// Ownership: Settings → Connections (DESIGN-V4 §9.18) in one sheet: the list (this iPhone's calendar first, then each
// connection with its host and one status sentence, max 3), Activity, and "Agents can use connections"; a connection's
// detail and the Add form push inside the same sheet. Loads on open, after every change, and whenever the app comes back
// (that is how a finished browser sign-in shows up). Nothing secret is kept here; leaving a view drops its typed fields.
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform, Switch, View } from "react-native";
import { MoreMenu } from "../../components/connections/Controls";
import { PressableScale } from "../../components/ui/PressableScale";
import { Group, Row, Sheet } from "../../components/ui/Sheet";
import { Txt } from "../../components/ui/Txt";
import { useUi } from "../../components/ui/UiProvider";
import { Icon } from "../../components/icons/Icon";
import { useConnections } from "../../data/connections/ConnectionsContext";
import {
  ACTIVITY_FAILED,
  AGENTS_FINE,
  CALENDAR_DENIED,
  CALENDAR_FINE,
  CALENDAR_LABEL,
  CALENDAR_WEB_ONLY,
  LIST_INTRO,
  MAX_REACHED,
  activitySentence,
  connectionStatusSentence,
  hostOf,
  plainText,
} from "../../data/connections/copy";
import { clearSharedCalendar, setCalendarPref, useCalendarPref } from "../../data/connections/deviceCalendar";
import type { ConnectionsBackend, ConnectionsOverview, ToolCallView } from "../../data/connections/types";
import { useRoom } from "../../data/RoomContext";
import { OFFLINE_TRY_AGAIN } from "../../data/rooms";
import { calendarAccess, requestCalendarAccess } from "../../lib/deviceCalendar";
import { useAppActive } from "../../lib/useAppActive";
import { useTheme } from "../../theme/ThemeProvider";
import { AddConnection } from "./AddConnection";
import { ConnectionDetail } from "./ConnectionDetail";

type ViewState = { kind: "list" } | { kind: "detail"; id: string } | { kind: "add"; preset: string | null };

function SwitchLine({ label, hint, value, onChange, disabled, testID }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="label">{label}</Txt>
        <Txt variant="caption" tone="ink3">
          {hint}
        </Txt>
      </View>
      <Switch
        testID={testID}
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: t.c.ink1, false: t.c.s2 }}
        thumbColor={t.isDark && value ? t.c.ground : undefined}
        ios_backgroundColor={t.c.s2}
      />
    </View>
  );
}

/** The web app has no device calendar: one calm sentence instead of a switch that cannot work. */
function WebCalendarRow() {
  return (
    <Row>
      <View style={{ flex: 1, gap: 8 }}>
        <Txt variant="label" weight={600}>
          On this iPhone
        </Txt>
        <Txt variant="body" tone="ink2" testID="device-calendar-web-note">
          {CALENDAR_WEB_ONLY}
        </Txt>
      </View>
    </Row>
  );
}

/** "On this iPhone": the device calendar for the Today brief. The demo never asks for the calendar or sends it. */
function DeviceCalendarRow({ backend, offline }: { backend: ConnectionsBackend; offline: boolean }) {
  const pref = useCalendarPref();
  const [demoOn, setDemoOn] = useState(false);
  const [denied, setDenied] = useState(false);
  const demo = backend.mode === "demo";
  const on = demo ? demoOn : pref;
  useEffect(() => {
    if (demo || !pref) return;
    let live = true;
    void calendarAccess()
      .then((a) => {
        if (!live) return;
        setDenied(a === "denied");
        // Not allowed (a privacy reset, or a reinstall that kept the setting): the switch reads off, and the next tap asks.
        if (a !== "granted") setCalendarPref(false);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [demo, pref]);
  const toggle = async (v: boolean) => {
    if (demo) return setDemoOn(v);
    if (!v) {
      setCalendarPref(false);
      setDenied(false);
      // Stop sharing, not only sending: replace what the server holds with nothing.
      if (!offline) void clearSharedCalendar(backend);
      return;
    }
    const access = await requestCalendarAccess().catch(() => "denied" as const);
    if (access !== "granted") {
      setDenied(true);
      return;
    }
    setDenied(false);
    // The sender sees the switch come on and sends once.
    setCalendarPref(true);
  };
  return (
    <Row>
      <View style={{ flex: 1, gap: 8 }}>
        <Txt variant="label" weight={600}>
          On this iPhone
        </Txt>
        <SwitchLine testID="device-calendar-switch" label={CALENDAR_LABEL} hint={CALENDAR_FINE} value={on && !denied} onChange={(v) => void toggle(v)} />
        {denied ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <Txt variant="body" tone="ink2" style={{ flex: 1 }}>
              {CALENDAR_DENIED}
            </Txt>
            <PressableScale accessibilityLabel="Open Settings" visualSize={{ height: 20, width: 100 }} onPress={() => void Linking.openSettings().catch(() => undefined)}>
              <Txt variant="button" style={{ fontSize: 14 }}>
                Open Settings
              </Txt>
            </PressableScale>
          </View>
        ) : null}
      </View>
    </Row>
  );
}

export function ConnectionsScreen() {
  const t = useTheme();
  const ui = useUi();
  const backend = useConnections();
  const { state } = useRoom();
  const offline = state.connection !== "online";
  const params = useLocalSearchParams<{ connection?: string; add?: string }>();
  const [view, setView] = useState<ViewState>(() =>
    typeof params.connection === "string" && params.connection ? { kind: "detail", id: params.connection } : typeof params.add === "string" && params.add ? { kind: "add", preset: params.add } : { kind: "list" },
  );
  const [overview, setOverview] = useState<ConnectionsOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [calls, setCalls] = useState<ToolCallView[] | null>(null);
  const [activityFailed, setActivityFailed] = useState(false);
  const [agentsPending, setAgentsPending] = useState<boolean | null>(null);
  const agentsServer = overview?.agentsCanUseConnections;
  useEffect(() => setAgentsPending(null), [agentsServer]);
  const seq = useRef(0);

  const reload = useCallback(() => {
    if (!backend) return;
    const n = ++seq.current;
    void backend
      .list()
      .then((o) => {
        if (n !== seq.current) return;
        setOverview(o);
        setLoadError(null);
      })
      .catch((e: unknown) => n === seq.current && setLoadError(e instanceof Error ? e.message : "Couldn't load your connections."));
    void backend
      .listToolCalls(20)
      .then((c) => {
        if (n !== seq.current) return;
        setCalls(c);
        setActivityFailed(false);
      })
      .catch(() => n === seq.current && setActivityFailed(true));
  }, [backend]);

  // On open, and every time the app comes back to the front (a browser sign-in finishing).
  const active = useAppActive();
  useEffect(() => {
    if (active) reload();
  }, [active, reload]);

  if (!backend) {
    return (
      <Sheet title="Connections" subtitle={LIST_INTRO}>
        <Txt variant="body" tone="ink2" style={{ paddingHorizontal: 16 }}>
          Couldn't reach the server.
        </Txt>
      </Sheet>
    );
  }

  const toList = () => setView({ kind: "list" });
  const back = { label: "Connections", onPress: toList };

  if (view.kind === "add") {
    return (
      <Sheet title="Add a connection" back={back}>
        {overview ? (
          <AddConnection
            backend={backend}
            presets={overview.presets}
            initialPreset={view.preset}
            offline={offline}
            onChanged={reload}
            onOpen={(id) => setView({ kind: "detail", id })}
          />
        ) : null}
      </Sheet>
    );
  }

  if (view.kind === "detail") {
    const c = overview?.connectors.find((x) => x.id === view.id) ?? null;
    return (
      <Sheet title={c ? plainText(c.name) : "Connection"} back={back}>
        {c && overview ? (
          <ConnectionDetail
            // A different connection never inherits this one's sign-in state or typed client details.
            key={c.id}
            backend={backend}
            connection={c}
            presets={overview.presets}
            calls={calls}
            activityFailed={activityFailed}
            offline={offline}
            onChanged={reload}
            onRemoved={toList}
          />
        ) : overview ? (
          <Txt variant="body" tone="ink2" style={{ paddingHorizontal: 16 }}>
            This connection is gone.
          </Txt>
        ) : null}
      </Sheet>
    );
  }

  const connectors = overview?.connectors ?? [];
  const atMax = overview ? connectors.length >= overview.maxConnectors : false;
  const canAdd = Boolean(overview?.keyConfigured) && !atMax;
  const rowMenu = (id: string, name: string) => async (choice: string) => {
    if (offline) return;
    try {
      if (choice === "refresh") await backend.refreshTools(id);
      if (choice === "remove") {
        const ok = await ui.confirm({ title: `Remove ${name}?`, message: "Parley forgets its sign-in and its tools.", confirmLabel: "Remove" });
        if (ok) await backend.remove(id);
      }
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "Couldn't change that. Try again.");
    }
    reload();
  };

  return (
    <Sheet title="Connections" subtitle={LIST_INTRO}>
      {offline ? (
        <Txt variant="caption" tone="ink3" style={{ paddingHorizontal: 16 }}>
          {OFFLINE_TRY_AGAIN}
        </Txt>
      ) : null}
      {loadError ? (
        <Txt variant="body" tone="ink2" style={{ paddingHorizontal: 16 }}>
          {loadError}
        </Txt>
      ) : null}
      {overview?.statusNote ? (
        <Txt variant="body" tone="ink2" style={{ paddingHorizontal: 16 }}>
          {plainText(overview.statusNote)}
        </Txt>
      ) : null}

      <Group footer={atMax ? MAX_REACHED : undefined}>
        {Platform.OS === "web" ? <WebCalendarRow /> : <DeviceCalendarRow backend={backend} offline={offline} />}
        {connectors.map((c, i) => {
          const name = plainText(c.name);
          const sentence = connectionStatusSentence(c);
          return (
            <View key={c.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 64, borderBottomWidth: i === connectors.length - 1 && !canAdd ? 0 : 1, borderBottomColor: t.c.hairline }}>
              <PressableScale accessibilityLabel={`${name}, ${hostOf(c.url)}. ${sentence}`} onPress={() => setView({ kind: "detail", id: c.id })} style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
                <Txt variant="label" weight={600} numberOfLines={1}>
                  {name}
                </Txt>
                <Txt variant="caption" tone="ink3" numberOfLines={1}>
                  {hostOf(c.url)}
                </Txt>
                <Txt variant="body" tone="ink2">
                  {sentence}
                </Txt>
              </PressableScale>
              {offline ? null : (
                <MoreMenu
                  label={`${name} options`}
                  items={[
                    { id: "refresh", title: "Refresh tools" },
                    { id: "remove", title: "Remove" },
                  ]}
                  onSelect={(id) => void rowMenu(c.id, name)(id)}
                />
              )}
            </View>
          );
        })}
        {canAdd ? (
          <PressableScale accessibilityLabel="Add a connection" disabled={offline} accessibilityState={{ disabled: offline }} onPress={() => setView({ kind: "add", preset: null })}>
            <Row last>
              <Icon name="plus" size={18} color={offline ? t.c.ink3 : t.c.ink1} />
              <Txt variant="label" tone={offline ? "ink3" : "ink1"} style={{ flex: 1 }}>
                Add a connection
              </Txt>
            </Row>
          </PressableScale>
        ) : null}
      </Group>

      <Group title="Activity">
        {activityFailed ? (
          <Row last>
            <Txt variant="caption" tone="ink2">
              {ACTIVITY_FAILED}
            </Txt>
          </Row>
        ) : calls && calls.length === 0 ? (
          <Row last>
            <Txt variant="caption" tone="ink3">
              Nothing yet.
            </Txt>
          </Row>
        ) : (
          (calls ?? []).slice(0, 20).map((call, i, all) => (
            <Row key={call.id} last={i === all.length - 1} minHeight={40}>
              <Txt variant="caption" tone="ink2" style={{ flex: 1 }}>
                {activitySentence(call, Date.now(), true, calls ?? [])}
              </Txt>
            </Row>
          ))
        )}
      </Group>

      <Group>
        <Row last>
          <View style={{ flex: 1 }}>
            <SwitchLine
              testID="agents-switch"
              label="Agents can use connections"
              hint={AGENTS_FINE}
              value={agentsPending ?? overview?.agentsCanUseConnections ?? false}
              disabled={offline || !overview}
              onChange={(v) => {
                // Shows the owner's choice until the reload brings the server's answer (or a refusal puts it back).
                setAgentsPending(v);
                void backend
                  .setAgentAccess(v)
                  .catch((e: unknown) => {
                    setAgentsPending(null);
                    ui.toast(e instanceof Error && e.message ? e.message : "Couldn't change that. Try again.");
                  })
                  .finally(reload);
              }}
            />
          </View>
        </Row>
      </Group>
    </Sheet>
  );
}
