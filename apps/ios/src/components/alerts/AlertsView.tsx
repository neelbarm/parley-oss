// Ownership: Settings, Alerts on the iPhone web app: the page for each of the six states. Presentational only: the
// screen (`AlertsScreen`) owns the state machine and passes a model and handlers. The top block depends on the device; the groups
// below are the same in every state that shows them. Alert words are Parley's own, never an agent's.
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";
import { type AlertsKind, badgeSentence } from "../../lib/alertsState";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon, type AnyIconName } from "../icons/Icon";
import { Button } from "../ui/Buttons";
import { Enter } from "../ui/Enter";
import { Group, Row } from "../ui/Sheet";
import { SwitchRow } from "../ui/SwitchRow";
import { Txt } from "../ui/Txt";
import { PressableScale } from "../ui/PressableScale";
import { TimeWell } from "./TimeWell";

export type AlertsModel = {
  kind: AlertsKind;
  /** The server's key is known. Null key: the Allow row is hidden. */
  keyReady: boolean;
  since: string;
  previews: boolean;
  quiet: { on: boolean; startMin: number; endMin: number };
  badgeOn: boolean;
  needs: number | null;
  dueToday: number | null;
  /** "today at 9:12 AM", for the revoked state. */
  revokedWhen: string;
  busy: boolean;
  testing: boolean;
};

export type AlertsHandlers = {
  turnOn: () => void;
  turnOff: () => void;
  checkAgain: () => void;
  sendTest: () => void;
  setPreviews: (on: boolean) => void;
  setQuietOn: (on: boolean) => void;
  setQuietStart: (min: number) => void;
  setQuietEnd: (min: number) => void;
  setBadgeOn: (on: boolean) => void;
  pairAgain: () => void;
};

function Block({ kind, icon, title, children }: { kind: AlertsKind; icon: AnyIconName; title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <Enter key={kind} kind="fade" testID={`alerts-block-${kind}`} accessibilityRole="summary" accessibilityLabel={title}>
      <View style={{ flexDirection: "row", gap: 14, paddingTop: 4, paddingBottom: 16 }}>
        <View style={{ paddingTop: 3 }}>
          <Icon name={icon} size={22} color={t.c.ink2} />
        </View>
        <View style={{ flex: 1, gap: 8 }}>
          <Txt variant="headline">{title}</Txt>
          {children}
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: t.c.hairline }} />
    </Enter>
  );
}

const Body = ({ children }: { children: ReactNode }) => (
  <Txt variant="body" tone="ink3">
    {children}
  </Txt>
);

function Steps({ steps }: { steps: ReactNode[] }) {
  const t = useTheme();
  return (
    <View accessibilityRole="list" style={{ gap: 12, paddingTop: 8 }}>
      {steps.map((s, i) => (
        // A list item, not one accessible element with a label: a label would replace the step's own words for VoiceOver.
        <View key={i} role="listitem" style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <View style={{ width: 20, height: 20, borderRadius: 6, backgroundColor: t.c.s2, alignItems: "center", justifyContent: "center", marginTop: 2 }}>
            <Txt variant="micro" tone="ink2" tabularNums accessibilityLabel={`${i + 1} of ${steps.length}`}>
              {i + 1}
            </Txt>
          </View>
          <Txt variant="body" style={{ flex: 1 }}>
            {s}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const Strong = ({ children }: { children: string }) => <Txt weight={600}>{children}</Txt>;

function ValueRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <Row last={last ?? false}>
      <Txt variant="label" style={{ flex: 1 }}>
        {label}
      </Txt>
      <Txt variant="body" tone="ink3" style={{ maxWidth: "45%", textAlign: "right" }}>
        {value}
      </Txt>
    </Row>
  );
}

function Meanwhile({ m }: { m: AlertsModel }) {
  const n = m.needs === null || m.dueToday === null ? null : m.needs + m.dueToday;
  return (
    <Group title="Meanwhile">
      <ValueRow label="Alerts on your Mac" value="On" />
      <ValueRow label="Today" value={n === null ? "Open Today" : `${n} need you or are due`} last />
    </Group>
  );
}

function QuietHours({ m, h }: { m: AlertsModel; h: AlertsHandlers }) {
  return (
    <Group title="Quiet hours" footer="New York time. Nothing alerts between these times. What was held arrives when they end: the alert itself if there is one, or a single note if there are several. A to-do you timed yourself still alerts.">
      <SwitchRow label="Quiet hours" value={m.quiet.on} onChange={h.setQuietOn} last={!m.quiet.on} />
      {m.quiet.on ? (
        <Row last minHeight={56}>
          <Txt variant="label" style={{ flex: 1 }}>
            From
          </Txt>
          <TimeWell label="Quiet hours start" value={m.quiet.startMin} onChange={h.setQuietStart} />
          <Txt variant="body" tone="ink3">
            to
          </Txt>
          <TimeWell label="Quiet hours end" value={m.quiet.endMin} onChange={h.setQuietEnd} />
        </Row>
      ) : null}
    </Group>
  );
}

function Groups({ m, h }: { m: AlertsModel; h: AlertsHandlers }) {
  return (
    <>
      <QuietHours m={m} h={h} />
      <Group title="On the lock screen">
        <SwitchRow
          label="Show message previews"
          hint="Off: an alert says only who wrote and where. On: it also shows the start of the message, which anyone near your lock screen can read."
          value={m.previews}
          onChange={h.setPreviews}
          last
        />
      </Group>
      <Group title="What alerts this iPhone" footer="Never: desk posts, anything from Jobs, changes on maps, boards and lists, suggested edits, and your own asides.">
        <ValueRow label="An agent mentions you, answers you or asks you something" value="Alert" />
        <ValueRow label="Something new in Needs you" value="Alert" />
        <ValueRow label="A to-do with a time" value="15 minutes before" />
        <ValueRow label="The rundown" value="Once" />
        <ValueRow label="Other agent messages" value="Mac only" last />
      </Group>
      <Group title="App badge">
        <SwitchRow label="Count on the Home Screen icon" hint={badgeSentence(m.needs, m.dueToday)} value={m.badgeOn} onChange={h.setBadgeOn} last />
      </Group>
    </>
  );
}

export function AlertsView({ m, h }: { m: AlertsModel; h: AlertsHandlers }) {
  const { kind } = m;
  if (kind === "revoked") {
    return (
      <>
        <Block kind={kind} icon="laptop" title="This iPhone was signed out">
          <Body>{`You revoked it from your Mac ${m.revokedWhen}. Its alerts stopped at once and Parley deleted its push subscription.`}</Body>
          <Button label="Pair this iPhone again" kind="primary" align="stretch" onPress={h.pairAgain} style={{ marginTop: 8 }} />
          <Txt variant="caption" tone="ink3">
            Quiet hours and previews are kept with your account. They come back when you pair.
          </Txt>
        </Block>
      </>
    );
  }
  if (kind === "undelivered" || kind === "unsupported") {
    return (
      <>
        <Block kind={kind} icon="alert" title={kind === "unsupported" ? "This browser cannot show alerts" : "Alerts cannot reach this iPhone yet"}>
          <Body>
            {kind === "unsupported"
              ? "This iPhone's browser has no web alerts, so the phone stays silent until the native app. Your Mac still alerts, and Today still counts what needs you."
              : "Parley tested a push to this phone and it never arrived, so the phone stays silent until the native app. Your Mac still alerts, and Today still counts what needs you."}
          </Body>
          {kind === "undelivered" ? <Button label="Test again" kind="secondary" busy={m.testing} onPress={h.sendTest} style={{ marginTop: 4 }} /> : null}
        </Block>
        <Meanwhile m={m} />
      </>
    );
  }
  return (
    <>
      {kind === "install" ? (
        <Block kind={kind} icon="share" title="Add Parley to your Home Screen first">
          <Body>iOS only lets a Home Screen app send alerts. This Safari tab cannot.</Body>
          <Steps
            steps={[
              <Fragment key="1">
                Tap <Strong>Share</Strong> in Safari.
              </Fragment>,
              <Fragment key="2">
                Tap <Strong>Add to Home Screen</Strong>, then <Strong>Add</Strong>.
              </Fragment>,
              "Open Parley from the new icon and come back to Settings, Alerts.",
            ]}
          />
        </Block>
      ) : null}
      {kind === "ask" ? (
        <Block kind={kind} icon="alert" title="Alerts are off on this iPhone">
          <Body>{m.keyReady ? "Turn them on and iOS asks once whether Parley may send notifications. Nothing is asked until you tap." : "Alerts are not set up on the server yet."}</Body>
          {m.keyReady ? (
            <>
              <Button label="Turn on alerts" kind="primary" align="stretch" busy={m.busy} onPress={h.turnOn} style={{ marginTop: 8 }} />
              <Txt variant="caption" tone="ink3">
                An alert carries names only: which agent, which room.
              </Txt>
            </>
          ) : null}
        </Block>
      ) : null}
      {kind === "denied" ? (
        <Block kind={kind} icon="settings" title="iOS is blocking Parley's alerts">
          <Body>You chose Don't Allow, and Parley cannot ask a second time. To undo it:</Body>
          <Steps
            steps={[
              <Fragment key="1">
                Open the <Strong>Settings</Strong> app.
              </Fragment>,
              <Fragment key="2">
                Tap <Strong>Notifications</Strong>, then <Strong>Parley</Strong>.
              </Fragment>,
              <Fragment key="3">
                Turn on <Strong>Allow Notifications</Strong>, then come back here.
              </Fragment>,
            ]}
          />
          <Button label="Check again" kind="secondary" onPress={h.checkAgain} style={{ marginTop: 8 }} />
        </Block>
      ) : null}
      {kind === "on" ? (
        <Group title="This iPhone">
          <SwitchRow label="Alerts on this iPhone" hint={m.since} value onChange={(on) => (on ? undefined : h.turnOff())} />
          <PressableScale
            accessibilityLabel={m.testing ? "Waiting for the test alert…" : "Send a test alert"}
            accessibilityRole="button"
            accessibilityState={{ disabled: m.testing, busy: m.testing }}
            disabled={m.testing}
            onPress={h.sendTest}
          >
            <Row last>
              <Txt variant="label" style={{ flex: 1 }}>
                {m.testing ? "Waiting for the test alert…" : "Send a test alert"}
              </Txt>
              <TestChevron />
            </Row>
          </PressableScale>
        </Group>
      ) : null}
      <Groups m={m} h={h} />
    </>
  );
}

function TestChevron() {
  const t = useTheme();
  return <Icon name="chevron-right" size={14} color={t.c.ink3} />;
}
