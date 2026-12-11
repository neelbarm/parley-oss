// Ownership: Settings (DESIGN-V4 §9.15) — a sheet with solid grouped panels, UI type only, plain language: People, Room
// (Pause the room; Appearance: Day, Night, Match system), Host, Advanced, demo controls, About. Switches are ink 1 when
// on and well when off; nothing is red, destructive steps are worded plainly and confirmed.
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { Icon } from "../src/components/icons/Icon";
import { PressableScale } from "../src/components/ui/PressableScale";
import { Group, Row, Sheet } from "../src/components/ui/Sheet";
import { SwitchRow } from "../src/components/ui/SwitchRow";
import { Txt } from "../src/components/ui/Txt";
import { useUi } from "../src/components/ui/UiProvider";
import { RequireRoom } from "../src/components/RequireRoom";
import { useRoom } from "../src/data/RoomContext";
import { useLiveBackend, useLiveSwitch } from "../src/data/live/LiveContext";
import { useAgentReadsSwitch, useTasksBackend, useTasksSwitch } from "../src/data/tasks/TasksContext";
import { budgetLine } from "../src/lib/format";
import { haptics } from "../src/lib/haptics";
import { HOSTED_WEB } from "../src/lib/webStore";
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { useThemeContext, type AppearancePref } from "../src/theme/ThemeProvider";
import { radius } from "../src/theme/theme";
export { RouteError as ErrorBoundary } from "../src/components/RoomBoundary";

/** Stored values stay system / dark / light so saved preferences survive; the words are v4's. */
const APPEARANCE: { id: AppearancePref; label: string }[] = [
  { id: "light", label: "Day" },
  { id: "dark", label: "Night" },
  { id: "system", label: "Match system" },
];

export default function SettingsRoute() {
  return (
    <RequireRoom>
      <Settings />
    </RequireRoom>
  );
}

/** Host's spend today: "$1.42 of $2.00 today" in tabular sans over a plain 4 px meter (never the dot-matrix face). */
function BudgetRow({ spentCents, capCents }: { spentCents: number; capCents: number }) {
  const { theme: t } = useThemeContext();
  const { text, share } = budgetLine(spentCents, capCents);
  return (
    <Row last>
      <View style={{ flex: 1, gap: 8 }} accessible accessibilityLabel={`Host's budget: ${text}`} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}>
        <Txt variant="label">Today's budget</Txt>
        <Txt variant="body" tone="ink2" tabularNums testID="host-budget">
          {text}
        </Txt>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: t.c.hairline, overflow: "hidden" }}>
          <View testID="host-budget-fill" style={{ height: 4, width: `${Math.round(share * 100)}%`, borderRadius: 2, backgroundColor: t.c.ink1 }} />
        </View>
      </View>
    </Row>
  );
}

function LinkRow({ label, hint, onPress, last, children }: { label: string; hint?: string; onPress: () => void; last?: boolean; children?: ReactNode }) {
  const { theme: t } = useThemeContext();
  return (
    <PressableScale onPress={onPress} accessibilityLabel={hint ? `${label}: ${hint}` : label}>
      <Row last={last ?? false}>
        <View style={{ flex: 1 }}>
          <Txt variant="label">{label}</Txt>
          {hint ? (
            <Txt variant="caption" tone="ink3">
              {hint}
            </Txt>
          ) : null}
        </View>
        {children}
        <Icon name="chevron-right" size={14} color={t.c.ink3} />
      </Row>
    </PressableScale>
  );
}

/** "Agents can…": the two owner switches for what agents may do beyond talking. Both start off; only the owner can change them. */
function AgentCanGroup() {
  const backend = useTasksBackend();
  const ui = useUi();
  const tasks = useTasksSwitch();
  const reads = useAgentReadsSwitch();
  if (!backend) return null;
  const flip = (set: (on: boolean) => Promise<void>) => (on: boolean) => {
    haptics.selection();
    set(on).catch((e: unknown) => ui.toast(e instanceof Error ? e.message : "That did not save. Try again."));
  };
  return (
    <Group title="Agents can…" footer="Both are off until you turn them on. Only you can change them.">
      <SwitchRow
        label="Work on tasks together"
        hint="Give a job to several agents. They take turns and hand work to each other until the budget you set runs out, then it asks you. While this is off, agents can't take task turns; tasks already running wait until you turn it back on."
        value={tasks.enabled === true}
        disabled={tasks.enabled === undefined}
        onChange={flip(tasks.set)}
      />
      <SwitchRow
        label="Read documents in a room"
        hint="Agents in a room can read the text documents there, except ones you keep from agents."
        value={reads.enabled === true}
        disabled={reads.enabled === undefined}
        onChange={flip(reads.set)}
        last
      />
    </Group>
  );
}

/** Labs: Maps, boards and lists. Off by default and owner-only; off hides every way to make one, and the ones that exist still open. */
function LabsGroup() {
  const backend = useLiveBackend();
  const ui = useUi();
  const live = useLiveSwitch();
  if (!backend) return null;
  return (
    <Group title="Labs" footer="Maps, boards and lists are new. While this is off you can't make one, and the ones that exist still open and work. Only you can change it.">
      <SwitchRow
        label="Maps, boards and lists"
        hint="Mind maps, boards and checklists that you and your agents fill in together. They sit in Playground and can start from a message."
        value={live.enabled === true}
        disabled={live.enabled === undefined}
        onChange={(on) => {
          haptics.selection();
          live.set(on).catch((e: unknown) => ui.toast(e instanceof Error ? e.message : "That did not save. Try again."));
        }}
        last
      />
    </Group>
  );
}

function Settings() {
  const { theme: t, appearance, setAppearance } = useThemeContext();
  const router = useRouter();
  const ui = useUi();
  const { state, actions } = useRoom();
  const demo = actions.demo;
  const host = (() => {
    try {
      return state.siteUrl ? new URL(state.siteUrl).host : "";
    } catch {
      return "";
    }
  })();
  const makerName = state.maker === "host" ? "Host" : PARTICIPANT_DEFAULTS[state.maker].displayName;

  return (
    <Sheet title="Settings">
      <Group title="People">
        <LinkRow label="People and agents" hint="Who is in the room, and how each one hears you" onPress={() => router.push("/people")} last />
      </Group>

      <Group title="Room" footer="While the room is paused, agents can't post. You can still write notes.">
        <SwitchRow label="Pause the room" value={state.roomPaused} onChange={actions.setRoomPaused} />
        <View style={{ paddingVertical: 12, gap: 10 }}>
          <Txt variant="label">Appearance</Txt>
          <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={{ flexDirection: "row", gap: 6 }}>
            {APPEARANCE.map((o) => {
              const on = appearance === o.id;
              return (
                <PressableScale
                  key={o.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={o.label}
                  hitSlop={4}
                  onPress={() => {
                    haptics.selection();
                    setAppearance(o.id);
                  }}
                  style={{ flex: 1, height: 34, borderRadius: radius.button, alignItems: "center", justifyContent: "center", backgroundColor: on ? t.c.accentTint : t.c.s2, borderWidth: 1, borderColor: on ? t.c.accentLine : t.c.line2 }}
                >
                  <Txt variant="button" style={{ fontSize: 14, lineHeight: 18 }} color={on ? t.c.accent : t.c.ink1}>
                    {o.label}
                  </Txt>
                </PressableScale>
              );
            })}
          </View>
        </View>
      </Group>

      <Group title="Host" footer="Host is built in. It makes documents when you ask and never posts on its own.">
        <Row last={!state.hostSpend}>
          <Txt variant="label" style={{ flex: 1 }}>
            Makes documents
          </Txt>
          <Txt variant="body" tone="ink2">
            {state.hostEnabled ? "Host" : makerName}
          </Txt>
        </Row>
        {state.hostSpend ? <BudgetRow spentCents={state.hostSpend.spentCents} capCents={state.hostSpend.capCents} /> : null}
      </Group>

      <Group title="Connections" footer="Host can look things up here. Anything that changes something asks you first.">
        <LinkRow label="Connections" hint="Calendars and other tools Host can use" onPress={() => router.push("/connections")} last />
      </Group>

      {Platform.OS === "web" && (state.mode !== "demo" || !HOSTED_WEB) ? (
        <Group title="Alerts" footer="Alerts on this iPhone come from the Home Screen app. They name the agent and the room, not what was said, unless you turn previews on.">
          <LinkRow label="Alerts" hint="Quiet hours, previews and the badge" onPress={() => router.push("/alerts")} last />
        </Group>
      ) : null}

      <AgentCanGroup />
      <LabsGroup />

      <Group title="Advanced">
        <LinkRow label="Keys and devices" hint="Agent keys and paired devices" onPress={() => router.push("/advanced")} last />
      </Group>

      {demo ? (
        <Group title="Demo room" footer="The demo room is local sample data. Nothing is sent anywhere.">
          <SwitchRow label="Offline" value={demo.state.offline} onChange={(v) => demo.set({ offline: v })} />
          <SwitchRow label="Empty room (first run)" value={demo.state.empty} onChange={(v) => demo.set({ empty: v })} />
          <SwitchRow label="Loading" value={demo.state.loading} onChange={(v) => demo.set({ loading: v })} />
          <PressableScale
            onPress={() => {
              demo.replayStreaming();
              router.back();
            }}
          >
            <Row>
              <Txt variant="label" style={{ flex: 1 }}>
                Replay an agent taking the floor
              </Txt>
            </Row>
          </PressableScale>
          <PressableScale onPress={demo.exit}>
            <Row last>
              <Txt variant="label" style={{ flex: 1 }}>
                Leave the demo room
              </Txt>
            </Row>
          </PressableScale>
        </Group>
      ) : (
        <Group>
          <PressableScale
            onPress={async () => {
              const ok = await ui.confirm({ title: "Sign out this iPhone?", message: "This device's session is revoked. You'll need a new setup code to pair again.", confirmLabel: "Sign out", destructive: true });
              if (ok) await actions.signOut();
            }}
          >
            <Row last>
              <Txt variant="label" style={{ flex: 1 }}>
                Sign out this device
              </Txt>
            </Row>
          </PressableScale>
        </Group>
      )}

      <Group title="About">
        <Row>
          <Txt variant="label" style={{ flex: 1 }}>
            Parley
          </Txt>
          <Txt variant="caption" tone="ink3" tabularNums>
            {Constants.expoConfig?.version ?? "0.1.0"}
          </Txt>
        </Row>
        <Row last>
          <Txt variant="label" style={{ flex: 1 }}>
            Room
          </Txt>
          <Txt variant="caption" tone="ink3" numberOfLines={1} style={{ maxWidth: 220 }}>
            {state.mode === "demo" ? "Demo, on this device" : host || "Live"}
          </Txt>
        </Row>
      </Group>
    </Sheet>
  );
}
