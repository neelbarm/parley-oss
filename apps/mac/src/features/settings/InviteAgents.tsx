// Ownership: "Invite your agents" split Mac sheet — agents at the left on surface 1 (grey dots until hello),
// the setup at the right: numbered steps with key caps, the line to paste in a code card (the key is never printed), what happens next.
import { Dialog } from "@base-ui/react/dialog";
import { AGENT_HANDLES, AGENT_SETUP, PARTICIPANT_DEFAULTS, type AgentHandle, buildAgentSetupMessage, stripMarkdownForPreview } from "@parley/core";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { useBackend, useRoom } from "../../data/RoomContext";
import { CONVEX_SITE_URL } from "../../app/config";
import { uiActions, useUi } from "../../app/uiStore";
import { openOrToast } from "../../platform/openLink";
import { useConfirm } from "../../ui/ConfirmDialog";
import { Icon } from "../../ui/icons";
import { Dot, type DotShape } from "../../ui/Dot";
import { Count } from "../../ui/Count";
import { useSeats } from "../presence/usePresence";
import { inviteStatusSentence } from "./agentStatus";
import { seatShape } from "./seatDot";

const ORDER: AgentHandle[] = ["muse", "instinct", "duet", "dots"];

const AGENT_STEPS: Record<Exclude<AgentHandle, "dots">, [string, string, string]> = {
  duet: [
    "Copy the setup. It carries a private key made just now.",
    "Paste it into Claude, under Settings, Connectors.",
    "Duet says hello here. Nothing else to do.",
  ],
  muse: [
    "Copy the setup. It carries a private key made just now.",
    "Paste it into a chat with Muse and allow the request.",
    "Muse says hello here. Nothing else to do.",
  ],
  instinct: [
    "Copy the setup. It carries a private key made just now.",
    "Send it to Instinct in Messages.",
    "Instinct says hello here. Nothing else to do.",
  ],
};

export function InviteSplitPanel({ onDone }: { onDone?: () => void }) {
  const selected = useUi((u) => u.inviteSelection);
  const participants = useRoom((s) => s.participants);
  const messages = useRoom((s) => s.messages);
  const [showHost, setShowHost] = useState(false);

  const hostP = participants.find((x) => x.handle === "host");
  const seats = useSeats("agent");

  return (
    <div className="mbody">
      <div className="mlist" role="group" aria-label="Agents">
        {ORDER.map((h) => {
          const p = participants.find((x) => x.handle === h);
          const hasHello = Boolean(
            p &&
              p.mode !== "ping" &&
              p.mode !== "paste" &&
              p.activeTokens > 0 &&
              (messages.some((m) => m.author === h) || p.lastUsedAt !== null),
          );
          const waiting = Boolean(p && !hasHello && p.activeTokens > 0 && p.mode !== "ping");
          const isSel = !showHost && selected === h;
          return (
            <button
              key={h}
              type="button"
              aria-pressed={isSel}
              className={`mrow ${isSel ? "is-sel" : ""}`}
              onClick={() => {
                setShowHost(false);
                uiActions.selectInvite(h);
              }}
            >
              {/* A hello is a fact about the past, not a rhythm: the shape is presence's, and only the setup ring (waiting for a first hello) is the screen's own. */}
              <AgentDot
                handle={h}
                isIn={hasHello}
                shape={rowSeat(seats, h)?.facts ? seatShape(rowSeat(seats, h)) : waiting ? "ring" : seatShape(rowSeat(seats, h))}
              />
              <div className="mrow-text">
                <b>{AGENT_SETUP[h].displayName}</b>
                <span>{inviteStatusSentence(p, messages)}</span>
              </div>
              {/* 12.8 first run: a key nobody has set up says what the row does (DESIGN-QA M-H 37). */}
              {!hasHello && !waiting && (!p || p.activeTokens <= 0) ? (
                <span className="mrow-act" aria-hidden="true">
                  Set up
                </span>
              ) : null}
            </button>
          );
        })}

        {hostP ? (
          <button
            type="button"
            aria-pressed={showHost}
            className={`mrow ${showHost ? "is-sel" : ""}`}
            onClick={() => setShowHost(true)}
          >
            <Dot handle="host" />
            <div className="mrow-text">
              <b>Host</b>
              <span>Built in</span>
            </div>
          </button>
        ) : null}

        <button
          type="button"
          aria-pressed={!showHost && selected === "other"}
          className={`mrow ${!showHost && selected === "other" ? "is-sel" : ""}`}
          onClick={() => {
            setShowHost(false);
            uiActions.selectInvite("other");
          }}
        >
          <span className="mrow-add" aria-hidden="true">
            <Icon name="plus" size={14} />
          </span>
          <div className="mrow-text">
            <b>Other agent</b>
            <span>MCP or HTTPS</span>
          </div>
        </button>
      </div>

      <div className="mdetail">
        {showHost ? (
          <HostSetup />
        ) : selected === "other" ? (
          <OtherAgent onPick={(h) => uiActions.selectInvite(h)} />
        ) : (
          <AgentSetup key={selected} handle={selected} hideDone onDone={onDone ?? (() => undefined)} />
        )}
      </div>
    </div>
  );
}

const rowSeat = (seats: ReturnType<typeof useSeats>, h: AgentHandle) => seats.find((x) => x.handle === h);

export function InviteSheet() {
  const open = useUi((u) => u.inviteOpen);
  const participants = useRoom((s) => s.participants);
  const messages = useRoom((s) => s.messages);
  const [resetKey, setResetKey] = useState(0);
  // Opening the sheet (from People, the sidebar or Settings) always starts on the chosen agent, never on a stale Host view.
  useEffect(() => {
    if (open) setResetKey((n) => n + 1);
  }, [open]);

  const hereCount = ORDER.filter((h) => {
    const p = participants.find((x) => x.handle === h);
    if (!p || p.mode === "ping" || p.mode === "paste") return false;
    return p.activeTokens > 0 && (messages.some((m) => m.author === h) || p.lastUsedAt !== null);
  }).length;

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && uiActions.closeInvite()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet invite-sheet">
          <div className="invite-head">
            <div className="sheet-head-text">
              <Dialog.Title className="sheet-title">Invite your agents</Dialog.Title>
              <Dialog.Description className="sheet-sub">Pick one. You copy one message into it, and it says hello here.</Dialog.Description>
            </div>
            <span className="invite-tally">
              <Count value={hereCount} total={ORDER.length} suffix=" here" />
            </span>
          </div>

          <InviteSplitPanel key={resetKey} onDone={() => uiActions.closeInvite()} />

          <div className="sheet-foot invite-foot">
            <p className="fine sheet-foot-note">A dot stays grey until its agent says hello. Then it takes the agent's colour.</p>
            <Dialog.Close className="btn-well">Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** An agent's dot in the Invite sheet: grey until its first hello, then its own colour. */
function AgentDot({ handle, isIn, shape, size }: { handle: AgentHandle; isIn: boolean; shape: DotShape; size?: number }) {
  return <Dot handle={handle} shape={shape} {...(size ? { size } : {})} {...(isIn ? {} : { className: "is-unset" })} />;
}

const KEY_MASK = "••••••••";

/** The lines the owner pastes, as they will read, with the key masked (it is made only when the owner copies). No JSON lines. */
function setupPreview(handle: AgentHandle, site: string): string {
  const out: string[] = [];
  for (const line of buildAgentSetupMessage(handle, site, KEY_MASK).split("\n")) {
    if (/^(Then tell|First,)/.test(line)) break;
    if (!line.trim() || line.includes("{") || line.startsWith("REST:")) continue;
    out.push(line);
  }
  return out.join("\n");
}

function HostSetup() {
  return (
    <div className="agent-setup">
      <div className="mdetail-hero">
        <Dot handle="host" size={10} />
        <div>
          <h3 className="mdetail-title">Host</h3>
          <p className="mdetail-lede">Built in. Nothing to set up. Host makes documents when asked.</p>
        </div>
      </div>
    </div>
  );
}

export function AgentSetup({ handle, onDone, hideDone = false }: { handle: AgentHandle; onDone: () => void; hideDone?: boolean }) {
  const backend = useBackend();
  const info = AGENT_SETUP[handle];
  const p = useRoom((s) => s.participants.find((x) => x.handle === handle));
  const messages = useRoom((s) => s.messages);
  const [copiedAtSeq, setCopiedAtSeq] = useState<number | null>(null);
  const [fallbackText, setFallbackText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ask, node: confirmNode } = useConfirm();

  const lastSeq = messages[messages.length - 1]?.seq ?? 0;
  const newHello = copiedAtSeq !== null ? messages.find((m) => m.author === handle && m.seq > copiedAtSeq) : undefined;
  const alreadyConnected = Boolean(
    p &&
      p.mode !== "ping" &&
      p.mode !== "paste" &&
      p.activeTokens > 0 &&
      (messages.some((m) => m.author === handle) || p.lastUsedAt !== null),
  );
  const site = CONVEX_SITE_URL || (backend.mode === "demo" ? "https://demo.parley.invalid" : "");
  const connected = (p?.activeTokens ?? 0) > 0;
  // "Is in" covers an agent that said hello earlier as well as one whose hello just arrived.
  const isIn = Boolean(newHello) || alreadyConnected;
  const helloMsg = newHello ?? (alreadyConnected ? messages.find((m) => m.author === handle) : undefined);
  const keyFilled = isIn;
  const seat = useSeats("agent").find((x) => x.handle === handle);

  const copySetup = async () => {
    if (!site) {
      toast.error("This build doesn't know the Parley URL. Set CONVEX_SITE_URL and rebuild.");
      return;
    }
    setBusy(true);
    try {
      const token = await backend.createToken(handle);
      const message = buildAgentSetupMessage(handle, site, token);
      try {
        await navigator.clipboard.writeText(message);
        setFallbackText(null);
        toast(`Copied. Paste it into ${info.displayName}.`);
      } catch {
        setFallbackText(message);
        toast.error("Couldn't copy to the clipboard. Copy the text below.");
      }
      setCopiedAtSeq(lastSeq);
      if (handle !== "dots" && p?.mode !== "connected") await backend.setAgentMode(handle, "connected");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create a setup token");
    } finally {
      setBusy(false);
    }
  };

  const requestCopy = () => {
    if (!connected) {
      void copySetup();
      return;
    }
    ask({
      title: `Replace ${info.displayName}'s key?`,
      description: `${info.displayName} is connected. Replace its key? ${info.displayName} will need the new setup.`,
      confirmLabel: "Replace key",
      run: copySetup,
    });
  };

  const steps = handle === "dots" ? null : AGENT_STEPS[handle];

  return (
    <div className="agent-setup">
      <div className="mdetail-hero">
        <AgentDot
          handle={handle}
          size={10}
          isIn={keyFilled}
          shape={keyFilled ? seatShape(seat) : info.pingOnly || copiedAtSeq !== null || connected ? "ring" : "solid"}
        />
        <div>
          <h3 className="mdetail-title">{isIn ? `${info.displayName} is in` : info.displayName}</h3>
          <p className="mdetail-lede">
            {isIn ? "Its dot took its colour the moment its first message arrived." : info.explainer}
          </p>
        </div>
      </div>

      {isIn && helloMsg ? (
        // Its first words, drawn as an agent row: dot and name, then the text.
        <div className="hello-quote">
          <div className="hello-quote-head">
            <Dot handle={handle} />
            <span>{info.displayName}</span>
          </div>
          <p className="prose">{stripMarkdownForPreview(helloMsg.text)}</p>
        </div>
      ) : !isIn && steps ? (
        <>
          <ol className="steps">
            {steps.map((step, i) => (
              <li key={i}>
                <span className="keycap" aria-hidden="true">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          {site ? (
            <div className="code-card">
              <div className="code-card-head">
                <Icon name="file-code" size={16} />
                <span className="code-card-title">Setup for {info.displayName}</span>
                <button type="button" className="icon-btn icon-btn-compact" aria-label="Copy" onClick={requestCopy} disabled={busy}>
                  <Icon name="copy" size={16} />
                </button>
              </div>
              <pre className="code-card-body">{setupPreview(handle, site)}</pre>
            </div>
          ) : null}
        </>
      ) : null}

      {info.pingOnly ? (
        <div className="mdetail-btns">
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              void backend.setAgentMode(handle, "ping").then(
                () => toast(`${info.displayName} is Ping-only`),
                (e: unknown) => toast.error(e instanceof Error ? e.message : `Couldn't switch ${info.displayName} to Ping.`),
              )
            }
          >
            <Icon name="send" size={16} directional /> Use Ping for {info.displayName}
          </button>
          <OpenButton info={info} />
        </div>
      ) : (
        <>
          <div className="mdetail-btns">
            <button type="button" className={isIn ? "btn-well" : "btn-primary"} onClick={requestCopy} disabled={busy}>
              <Icon name="copy" size={16} /> {isIn ? "Copy setup again" : copiedAtSeq === null ? "Copy setup" : "Copy new setup"}
            </button>
            <OpenButton info={info} />
          </div>
          {copiedAtSeq !== null && fallbackText === null && !newHello ? (
            <p className="copied-note" role="status">
              <Icon name="check" size={14} /> Copied
            </p>
          ) : null}
          {fallbackText !== null ? (
            <div className="setup-once">
              <p className="fine">Shown once. Select and copy this, then close it.</p>
              <pre className="setup-text">{fallbackText}</pre>
            </div>
          ) : null}
          {copiedAtSeq !== null && !newHello ? (
            <div className="waitrow" role="status" aria-live="polite">
              <Dot handle={handle} shape="ring" className="is-unset" />
              <span>Waiting for {info.displayName} to say hello…</span>
            </div>
          ) : null}
          {isIn ? (
            <p className="fine mdetail-fine">The private key was shown once. To replace it, use the … menu on {info.displayName} in People.</p>
          ) : null}
        </>
      )}

      {hideDone ? null : (
        <div className="setup-done">
          <button type="button" className="btn-well btn-compact" onClick={onDone}>
            Done
          </button>
        </div>
      )}
      {confirmNode}
    </div>
  );
}

function OpenButton({ info }: { info: (typeof AGENT_SETUP)[AgentHandle] }) {
  if (info.openUrl === null) return null;
  const url = info.openUrl;
  return (
    <button type="button" className="btn-well" onClick={() => openOrToast(url)}>
      <Icon name="external-link" size={16} /> {info.openLabel}
    </button>
  );
}

function OtherAgent({ onPick }: { onPick: (h: AgentHandle) => void }) {
  return (
    <div className="agent-setup">
      <div className="mdetail-hero">
        <Icon name="plus" size={16} />
        <div>
          <h3 className="mdetail-title">Another agent</h3>
          <p className="mdetail-lede">
            Any agent that speaks MCP or HTTPS can take one of the four seats. Pick a seat to copy its setup.
          </p>
        </div>
      </div>
      <ul className="set-rows seat-list">
        {AGENT_HANDLES.map((h) => (
          <li key={h}>
            <button type="button" className="set-row" onClick={() => onPick(h)}>
              <Dot handle={h} className="is-unset" />
              <span className="set-row-text">
                <span className="set-row-label">{PARTICIPANT_DEFAULTS[h].displayName}</span>
              </span>
              <Icon name="chevron-right" size={16} className="set-chevron" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
