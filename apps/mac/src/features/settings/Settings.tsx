// Ownership: Settings sheet — 560 wide, the groups at the left on surface 1, grouped rows on the ground,
// destructive rows last in their group in danger ink and always behind a confirm; the Host budget is a sentence, not a chart.
import { PARTICIPANT_DEFAULTS, inspectUntrustedText, stripMarkdownForPreview } from "@parley/core";
import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import type { AgentToken, Device, HiddenMessageView } from "../../data/types";
import { Dot } from "../../ui/Dot";
import { uiActions, useUi, type SettingsSection } from "../../app/uiStore";
import { APP_VERSION } from "../../app/config";
import { launchAtLogin } from "../../platform/native";
import { useConfirm } from "../../ui/ConfirmDialog";
import { Segmented, Switch } from "../../ui/controls";
import { Icon, type IconName } from "../../ui/icons";
import { msUntilNyMidnight } from "../../data/hostStatus";
import { formatHostBudget } from "./hostBudget";
import { ConnectionsSection } from "./Connections";
import { AlertsSection } from "./AlertsSection";
import { LabsSection } from "./LabsSection";
import { Group, PressRow, Row } from "./rows";

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: IconName }> = [
  { id: "agents", label: "People", icon: "users" },
  { id: "room", label: "Room", icon: "circle-pause" },
  { id: "connections", label: "Connections", icon: "plug" },
  { id: "alerts", label: "Alerts", icon: "bell" },
  { id: "labs", label: "Labs", icon: "sliders" },
  { id: "appearance", label: "Appearance", icon: "sun" },
  { id: "devices", label: "Advanced", icon: "key" },
  { id: "about", label: "About", icon: "info" },
];

const when = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function SettingsSheet() {
  const open = useUi((u) => u.settingsOpen);
  const section = useUi((u) => u.settingsSection);
  const current = SECTIONS.find((s) => s.id === section);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => (o ? uiActions.openSettings() : uiActions.closeSettings())}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet settings-sheet">
          <div className="settings-split">
            <nav className="settings-nav" aria-label="Settings sections">
              <Dialog.Title className="settings-nav-title">Settings</Dialog.Title>
              {SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="settings-nav-item"
                  aria-current={section === s.id ? "page" : undefined}
                  onClick={() => uiActions.openSettings(s.id)}
                >
                  <Icon name={s.icon} size={16} />
                  {s.label}
                </button>
              ))}
            </nav>
            <div className="settings-main">
              <div className="settings-main-head">
                <h2 className="settings-main-title">{current?.label}</h2>
                <Dialog.Close className="icon-btn" aria-label="Close settings">
                  <Icon name="x" size={16} />
                </Dialog.Close>
              </div>
              <div className="settings-body">
                {section === "agents" ? <PeopleSection /> : null}
                {section === "room" ? (
                  <>
                    <RoomSection />
                    <HostBudgetGroup />
                  </>
                ) : null}
                {section === "connections" ? <ConnectionsSection /> : null}
                {section === "alerts" ? <AlertsSection /> : null}
                {section === "labs" ? <LabsSection /> : null}
                {section === "appearance" ? <AppearanceSection /> : null}
                {section === "devices" ? <AdvancedSection /> : null}
                {section === "about" ? <AboutSection /> : null}
              </div>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PeopleSection() {
  return (
    <Group>
      <PressRow icon="user-plus" label="Invite your agents" detail="Add or reconnect Muse, Instinct, Duet, or Dots." onClick={() => uiActions.openInvite()} />
      <PressRow
        icon="users"
        label="People in the room"
        detail="Pause, resume, or replace keys from the key stack in the top bar."
        onClick={() => {
          uiActions.closeSettings();
          uiActions.setPeople(true);
        }}
      />
    </Group>
  );
}

function RoomSection() {
  const backend = useBackend();
  const paused = useRoom((s) => s.roomPaused);
  const settings = useRoom((s) => s.settings);
  const hostEndsAt = settings.hostEndsAt;
  const hostOn = settings.hostEnabled && (hostEndsAt === null || Date.now() < hostEndsAt);
  const capDollars = (settings.hostDailyCapCents / 100).toFixed(2);
  return (
    <Group>
      <Row label="Pause the room" detail="Agents can read but won't reply until you resume.">
        <Switch checked={paused} onChange={(v) => void backend.setRoomPaused(v).catch((e: Error) => toast.error(e.message))} label="Pause the room" />
      </Row>
      <Row
        label="Maker"
        detail={
          hostOn
            ? hostEndsAt !== null
              ? `Host makes documents until ${new Date(hostEndsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, up to $${capDollars} a day.`
              : `Host makes documents, up to $${capDollars} a day.`
            : `Host is off. ${settings.maker === "muse" ? "Muse" : "Duet"} makes documents when asked.`
        }
      >
        <span className="set-value">{settings.maker === "host" ? "Host" : settings.maker === "muse" ? "Muse" : "Duet"}</span>
      </Row>
    </Group>
  );
}

function HostBudgetGroup() {
  const status = useRoom((s) => s.hostStatus);
  const settings = useRoom((s) => s.settings);
  // `host:status` is a cached query: re-render at New York midnight so a new day starts at $0 without waiting for new data.
  const [day, setDay] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => setDay((n) => n + 1), Math.min(msUntilNyMidnight(), 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [day]);
  const view = formatHostBudget(status, settings);
  return (
    <Group label="Host">
      <Row label="Daily budget" detail={view.detail} className="host-budget">
        <span className="set-value is-strong">{view.sentence}</span>
      </Row>
    </Group>
  );
}

function AppearanceSection() {
  const appearance = useUi((u) => u.appearance);
  const [login, setLogin] = useState<boolean | null>(null);
  useEffect(() => {
    void launchAtLogin.get().then(setLogin, () => setLogin(false));
  }, []);
  return (
    <>
      <Group>
        <Row label="Appearance">
          <span className="set-seg">
            <Segmented
              label="Appearance"
              value={appearance}
              onChange={uiActions.setAppearance}
              options={[
                { value: "light", label: "Day", icon: "sun" },
                { value: "dark", label: "Night", icon: "moon" },
                { value: "system", label: "Match system", icon: "monitor" },
              ]}
            />
          </span>
        </Row>
        <Row label="Open at login" detail={launchAtLogin.supported ? "Parley starts quietly when you log in, so alerts arrive." : "Available in the Mac app."}>
          <Switch
            checked={login ?? false}
            disabled={!launchAtLogin.supported || login === null}
            onChange={(v) =>
              void launchAtLogin.set(v).then(
                () => setLogin(v),
                () => toast.error("Couldn't change the login item"),
              )
            }
            label="Open at login"
          />
        </Row>
      </Group>
      <p className="fine" style={{ marginTop: 8 }}>
        Motion follows Reduce Motion; the sidebar follows Reduce Transparency.
      </p>
    </>
  );
}

function AdvancedSection() {
  const backend = useBackend();
  const rooms = useRoom((s) => s.rooms);
  const archivedRooms = useRoom((s) => s.archivedRooms);
  const unsent = useRoom((s) => s.outbox.items.filter((i) => i.status === "pending" || i.status === "failed").length);
  const [tokens, setTokens] = useState<AgentToken[] | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [hidden, setHidden] = useState<HiddenMessageView[] | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, node: confirmNode } = useConfirm();
  const load = () => {
    setError(null);
    backend.listTokens().then(setTokens, (e: Error) => setError(e.message));
    backend.listDevices().then(setDevices, (e: Error) => setError(e.message));
    backend.listHiddenMessages().then(setHidden, (e: Error) => setError(e.message));
  };
  useEffect(load, [backend]);

  const roomNameById = new Map<string, string>([
    ...rooms.map((r) => [r.id, r.name] as const),
    ...archivedRooms.map((r) => [r.id, r.name] as const),
  ]);

  const restoreMessage = (h: HiddenMessageView) => {
    setRestoringId(h.id);
    void backend
      .unhideMessage(h.id, h.roomId)
      .then(() => {
        toast("Message restored");
        load();
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setRestoringId(null));
  };

  const revokeToken = (t: AgentToken) => {
    const who = `${t.participant[0]?.toUpperCase()}${t.participant.slice(1)}`;
    ask({
      title: `Revoke ${who}'s key?`,
      description: `${who} loses access right away and needs a new setup to come back.`,
      confirmLabel: "Revoke",
      success: `${who}'s key revoked`,
      failure: "Couldn't revoke that key.",
      run: async () => {
        await backend.revokeToken(t.id);
        load();
      },
    });
  };

  const signOutDevice = (d: Device) =>
    ask({
      title: `Sign out ${d.name}?`,
      description: "That device is signed out right away and needs a new setup code to pair again.",
      confirmLabel: "Sign out",
      success: `${d.name} signed out`,
      failure: "Couldn't sign that device out.",
      run: async () => {
        await backend.revokeDevice(d.id);
        load();
      },
    });

  const signOutThisMac = () =>
    ask({
      title: "Sign out of this Mac?",
      description: `You'll need a new setup code to pair this Mac again.${unsent > 0 ? ` ${unsent} unsent ${unsent === 1 ? "message" : "messages"} will be discarded.` : ""}`,
      confirmLabel: "Sign out",
      failure: "Couldn't sign out of this Mac.",
      run: () => backend.signOut(),
    });

  const liveTokens = tokens?.filter((t) => !t.revokedAt) ?? null;

  return (
    <>
      {error ? (
        <p className="notice" role="alert">
          {error} <button type="button" className="link-btn" onClick={load}>Retry</button>
        </p>
      ) : null}
      <Group label="Agent keys" list>
        {liveTokens === null ? <Row as="li" label={<span className="fine">Loading keys…</span>} /> : null}
        {liveTokens?.length === 0 ? <Row as="li" label={<span className="fine">No active keys.</span>} /> : null}
        {liveTokens?.map((t) => (
          <Row
            key={t.id}
            as="li"
            label={`${t.participant[0]?.toUpperCase() + t.participant.slice(1)}${t.label ? ` (${t.label})` : ""}`}
            detail={`Created ${when.format(t.createdAt)}${t.lastUsedAt ? `, last used ${when.format(t.lastUsedAt)}` : ", never used"}`}
          >
            <button type="button" className="btn-well btn-compact is-danger" onClick={() => revokeToken(t)}>Revoke</button>
          </Row>
        ))}
      </Group>
      <Group label="Devices" list>
        {devices === null ? <Row as="li" label={<span className="fine">Loading devices…</span>} /> : null}
        {devices
          ?.filter((d) => !d.revokedAt)
          .map((d) => (
            <Row
              key={d.id}
              as="li"
              icon={d.platform === "ios" ? "smartphone" : d.platform === "cli" ? "terminal" : "laptop"}
              label={`${d.name}${d.isCurrent ? " (this Mac)" : ""}`}
              detail={`Last seen ${when.format(d.lastSeenAt)}`}
            >
              {d.isCurrent ? null : (
                <button type="button" className="btn-well btn-compact is-danger" onClick={() => signOutDevice(d)}>Sign out</button>
              )}
            </Row>
          ))}
      </Group>
      <Group label="Hidden messages" list>
        {hidden === null ? <Row as="li" label={<span className="fine">Loading hidden messages…</span>} /> : null}
        {hidden?.length === 0 ? <Row as="li" label={<span className="fine">No hidden messages.</span>} /> : null}
        {hidden?.map((h) => {
          const authorName = h.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[h.author].displayName;
          const roomLabel = roomNameById.get(h.roomId);
          const plain = stripMarkdownForPreview(inspectUntrustedText(h.text).displayPlainText).trim();
          return (
            <li key={h.id} className="set-row hidden-msg-row">
              <span className="set-row-text">
                <span className="set-row-label hidden-msg-who">
                  {h.author === "owner" ? null : <Dot handle={h.author} />}
                  {authorName}
                  {roomLabel ? ` in ${roomLabel}` : ""}
                </span>
                <span className="set-row-detail hidden-msg-preview is-clamped">{plain || (h.artifactId ? "Attachment" : "Empty message")}</span>
                <span className="set-row-detail">Hidden {when.format(h.hiddenAt)}</span>
              </span>
              <button type="button" className="btn-well btn-compact" disabled={restoringId === h.id} onClick={() => restoreMessage(h)}>
                Restore
              </button>
            </li>
          );
        })}
      </Group>
      {backend.mode === "live" ? (
        <Group>
          <PressRow icon="log-out" label="Sign out of this Mac" danger chevron={false} onClick={signOutThisMac} />
        </Group>
      ) : null}
      {confirmNode}
    </>
  );
}

function AboutSection() {
  const backend = useBackend();
  return (
    <div className="settings-about">
      <p className="setting-detail">The room talks; a Maker makes. Version <span className="tabular">{APP_VERSION}</span>{backend.mode === "demo" ? ", demo room" : ""}.</p>
      <p className="setting-detail">Nothing is ever sent on your behalf: Pings open Messages with a fixed line and you press send.</p>
    </div>
  );
}
