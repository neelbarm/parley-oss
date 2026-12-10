// Ownership: Agents place — title and Invite; on Mac two columns 32 apart, at most 984: the agents
// (People) and This Mac (runners, TR2) on the left; room rules with a segment of rooms, Invite and Connections on the right. With nobody set up yet the
// Invite list leads (the first-run state).
import { useState } from "react";
import { COPY, PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import { uiActions } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { useConfirm } from "../../ui/ConfirmDialog";
import { Count } from "../../ui/Count";
import { IconButton } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import { PeopleRow } from "../presence/PeopleRow";
import { RoomRules } from "../presence/RoomRules";
import { useSeats } from "../presence/usePresence";
import { ConnectionsSection } from "../settings/Connections";
import { InviteSplitPanel } from "../settings/InviteAgents";
import { ThisMacSection } from "../runner/ThisMacSection";

export function AgentsPlace() {
  const backend = useBackend();
  const participants = useRoom((s) => s.participants);
  const messages = useRoom((s) => s.messages);
  const rooms = useRoom((s) => s.rooms);
  const currentRoomId = useRoom((s) => s.currentRoomId);
  const seats = useSeats("agent");
  const [ruleRoomId, setRuleRoomId] = useState<string | null>(null);
  const { ask, node: confirmNode } = useConfirm();

  // Rules are per room: the segment picks the room whose guidance, roles and reply modes show (the open room to start).
  const rules = rooms.filter((r) => r.members.some((m) => m !== "host"));
  const ruleRoom = rules.find((r) => r.id === ruleRoomId)?.id ?? rules.find((r) => r.id === currentRoomId)?.id ?? rules[0]?.id ?? null;

  const agents = participants.filter((p) => p.kind === "agent");
  const connectedCount = agents.filter((p) => {
    if (p.paused || p.mode === "ping" || p.mode === "paste") return false;
    return p.activeTokens > 0 && (messages.some((m) => m.author === p.handle) || p.lastUsedAt !== null);
  }).length;
  const anyConnected = connectedCount > 0;

  const confirmRevoke = (handle: AgentHandle) => {
    const name = PARTICIPANT_DEFAULTS[handle].displayName;
    ask({
      title: `Remove ${name}?`,
      description: `${name} loses access right away and needs a new setup to come back.`,
      confirmLabel: "Remove",
      success: `${name} removed`,
      failure: `Couldn't remove ${name}.`,
      run: async () => {
        const tokens = await backend.listTokens();
        await Promise.all(tokens.filter((t) => t.participant === handle && !t.revokedAt).map((t) => backend.revokeToken(t.id)));
      },
    });
  };

  const inviteSection = (
    <section className="agents-section" aria-label="Invite">
      <div className="sec">
        <h2>Invite</h2>
        <span className="sec-note">
          <Count value={connectedCount} total={agents.length || 4} suffix=" here so far" />
        </span>
      </div>
      <p className="agents-sub">Pick one. You copy one message into it, and it says hello here.</p>
      <div className="agents-panel agents-invite-box">
        <InviteSplitPanel />
      </div>
    </section>
  );

  const peopleSection = (
    <section className="agents-section" aria-label="People">
      <div className="sec">
        <h2>People</h2>
      </div>
      <p className="agents-sub">Who is in your rooms, and when each one last came by.</p>
      <div className="agents-people-panel">
        {seats.map((seat) => {
          const p = participants.find((x) => x.handle === seat.handle);
          if (!p) return null;
          return (
            <PeopleRow
              key={p.handle}
              participant={p}
              seat={seat}
              large
              onSetupAgain={(h) => uiActions.selectInvite(h)}
              onReplaceKey={(h) => uiActions.selectInvite(h)}
              onRemove={confirmRevoke}
            />
          );
        })}
      </div>
      <p className="agents-fine">A light shows only what Parley has seen. Your agents come by on their own clock, so a quiet key is not a broken one.</p>
    </section>
  );

  const rulesSection = (
    <section className="agents-section" aria-label="In each room">
      <div className="sec">
        <h2>In each room</h2>
      </div>
      <p className="agents-sub">What a room is for, and how each agent takes part in it.</p>
      {rules.length > 0 ? (
        <div className="seg-group rules-seg" role="group" aria-label="Room">
          {rules.map((r) => (
            <button key={r.id} type="button" className="seg-btn rules-seg-btn" aria-pressed={r.id === ruleRoom} onClick={() => setRuleRoomId(r.id)}>
              {r.name}
            </button>
          ))}
        </div>
      ) : null}
      {ruleRoom ? <RoomRules roomId={ruleRoom} /> : null}
    </section>
  );

  const connectionsSection = (
    <section className="agents-section" aria-label="Connections">
      <div className="sec">
        <h2>Connections</h2>
      </div>
      <p className="agents-sub">Tools your agents can read or ask to run.</p>
      <div className="agents-panel is-padded agents-connections-box">
        <ConnectionsSection />
      </div>
    </section>
  );

  return (
    <section className="place-column" aria-label={COPY.places.agents} data-place-view="agents">
      <header className="place-head" data-tauri-drag-region>
        <h1 className="place-title" data-tauri-drag-region>
          {COPY.places.agents}
        </h1>
        <span className="place-head-fill" data-tauri-drag-region />
        <button type="button" className="btn-well agents-head-btn" onClick={() => uiActions.openInvite()}>
          <Icon name="user-plus" size={16} />
          Invite
        </button>
        <IconButton icon="settings" label="Settings" shortcut="⌘," onClick={() => uiActions.openSettings()} />
        <IconButton icon="search" label="Find" shortcut="⌘K" onClick={() => uiActions.setPalette(true)} />
      </header>

      <div className="place-scroll">
        <div className="place-body agents-page" data-testid={anyConnected ? "agents-connected" : "empty-agents"}>
          {anyConnected ? (
            <div className="agents-cols">
              <div className="agents-col">
                {peopleSection}
                <ThisMacSection />
              </div>
              <div className="agents-col">
                {rulesSection}
                {inviteSection}
                {connectionsSection}
              </div>
            </div>
          ) : (
            <div className="agents-cols">
              <div className="agents-col">
                {inviteSection}
                {peopleSection}
                <ThisMacSection />
              </div>
              <div className="agents-col">
                {rulesSection}
                {connectionsSection}
              </div>
            </div>
          )}
        </div>
      </div>
      {confirmNode}
    </section>
  );
}
