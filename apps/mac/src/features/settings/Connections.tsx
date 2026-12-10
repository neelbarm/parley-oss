// Ownership: Settings → Connections: one row per connector (plug, name, sentence, chevron), the device-calendar
// row, max 3, the Add sheet (presets, key in a secure field sent once), cross-site sign-in confirm, the connection page (mode,
// tools as switches, trust), activity (the technical log, the one place tool names show), the agents switch.
// Nothing here changes anything outside the app without a tap. Tool names and descriptions are plain text only.
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { MAX_ACTIVE_CONNECTORS, checkConnectorUrl } from "@parley/core";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { OFFLINE_SENTENCE } from "../../data/offline";
import { useBackend, useRoom } from "../../data/RoomContext";
import {
  TOOL_CHANGED_SENTENCE,
  type ConnectionAuthKind,
  ConnectionMode,
  ConnectionPreset,
  ConnectionTool,
  ConnectionView,
  ConnectionsOverview,
  StartSignInInput,
  ToolCallView,
} from "../../data/types";
import { useConfirm, type ConfirmRequest } from "../../ui/ConfirmDialog";
import { Segmented, Switch } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import {
  activitySentence,
  addressProblem,
  connectionStatusSentence,
  errorSentence,
  hostOf,
  plainText,
  presetFor,
  toolKindLabel,
  toolLabel,
  untrustedReadTools,
} from "./connectionsCopy";
import { Group, PressRow, Row } from "./rows";
import { useSignInFlow, type SignInStep } from "./signInFlow";

export const CUSTOM_PRESET = "custom";
const ACTIVITY_LIMIT = 20;

type Loaded = { overview: ConnectionsOverview | null; calls: ToolCallView[]; callsFailed: boolean; error: string | null };

/** Loads on open, after every change, and again whenever the app comes back to the front (e.g. after signing in). */
function useConnectionsData() {
  const backend = useBackend();
  const [data, setData] = useState<Loaded>({ overview: null, calls: [], callsFailed: false, error: null });
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    // Activity is secondary: if only it fails, the list still shows and Activity says so.
    const activity = backend.listToolCalls(ACTIVITY_LIMIT).then(
      (calls) => ({ calls, failed: false }),
      () => ({ calls: [] as ToolCallView[], failed: true }),
    );
    Promise.all([backend.listConnections(), activity]).then(
      ([overview, { calls, failed }]) => {
        if (mine === seq.current) setData({ overview, calls, callsFailed: failed, error: null });
      },
      (e: Error) => {
        if (mine === seq.current) setData((d) => ({ ...d, error: e.message || "Couldn't load connections." }));
      },
    );
  }, [backend]);
  useEffect(() => {
    load();
    const onFocus = () => load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);
  return { ...data, load };
}

export function ConnectionsSection() {
  const backend = useBackend();
  const offline = useRoom((s) => s.conn !== "online");
  const detailId = useUi((u) => u.connectionDetailId);
  const addOpen = useUi((u) => u.connectionAdd !== null);
  const { overview, calls, callsFailed, error, load } = useConnectionsData();
  const { ask, node: confirmNode } = useConfirm();

  const change = useCallback(
    (p: Promise<unknown>, failure: string) => {
      p.then(load, (e: unknown) => {
        const code = (e as { code?: unknown } | null)?.code;
        const msg = code === "TOOL_CHANGED" ? TOOL_CHANGED_SENTENCE : e instanceof Error && e.message ? e.message : failure;
        toast.error(msg);
        load();
      });
    },
    [load],
  );

  const remove = (c: ConnectionView) =>
    ask({
      title: `Remove ${plainText(c.name)}?`,
      description: "Host and your agents stop using it right away, and its sign-in is deleted.",
      confirmLabel: "Remove",
      failure: "Couldn't remove that connection.",
      run: async () => {
        await backend.removeConnection(c.id);
        uiActions.openConnectionDetail(null);
        load();
      },
    });

  const detail = detailId ? overview?.connectors.find((c) => c.id === detailId) ?? null : null;
  // Coming back from a detail, focus returns to the row the owner opened.
  const lastDetail = useRef<string | null>(null);
  if (detail) lastDetail.current = detail.id;

  return (
    <div className="settings-group conn">
      {detail && overview ? (
        <ConnectionDetail
          key={detail.id}
          connection={detail}
          presets={overview.presets}
          calls={calls.filter((c) => c.connectorId === detail.id)}
          callsFailed={callsFailed}
          offline={offline}
          change={change}
          ask={ask}
          onRemove={() => remove(detail)}
          reload={load}
        />
      ) : (
        <ConnectionList
          overview={overview}
          calls={calls}
          callsFailed={callsFailed}
          error={error}
          offline={offline}
          change={change}
          onRemove={remove}
          reload={load}
          restoreFocusId={lastDetail.current}
        />
      )}
      {addOpen && overview ? <AddConnectionSheet overview={overview} offline={offline} reload={load} /> : null}
      {confirmNode}
    </div>
  );
}

function RowMenu({ c, onRefresh, onRemove, disabled }: { c: ConnectionView; onRefresh: () => void; onRemove: () => void; disabled: boolean }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="icon-btn icon-btn-compact conn-more" aria-label={`More for ${plainText(c.name)}`} disabled={disabled}>
        <Icon name="more" size={16} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
          <Menu.Popup className="menu-surface">
            <Menu.Item className="menu-row" onClick={onRefresh}>
              <Icon name="rotate-ccw" size={16} />
              Refresh tools
            </Menu.Item>
            <div className="menu-sep" role="separator" />
            <Menu.Item className="menu-row is-destructive" onClick={onRemove}>
              Remove
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function refreshTools(backend: ReturnType<typeof useBackend>, c: ConnectionView, change: (p: Promise<unknown>, f: string) => void) {
  change(
    backend.refreshConnectionTools(c.id).then((r) => {
      if (r.lastError) toast(plainText(r.lastError));
      else toast(`${plainText(c.name)} has ${r.toolCount} ${r.toolCount === 1 ? "tool" : "tools"}.`);
    }),
    "Couldn't refresh the tools.",
  );
}

function ConnectionList({
  overview,
  calls,
  callsFailed,
  error,
  offline,
  change,
  onRemove,
  reload,
  restoreFocusId,
}: {
  overview: ConnectionsOverview | null;
  calls: ToolCallView[];
  callsFailed: boolean;
  restoreFocusId: string | null;
  error: string | null;
  offline: boolean;
  change: (p: Promise<unknown>, failure: string) => void;
  onRemove: (c: ConnectionView) => void;
  reload: () => void;
}) {
  const backend = useBackend();
  const max = overview?.maxConnectors ?? MAX_ACTIVE_CONNECTORS;
  const atMax = (overview?.connectors.length ?? 0) >= max;
  const canAdd = overview !== null && overview.keyConfigured && !atMax;
  useEffect(() => {
    if (restoreFocusId) document.querySelector<HTMLElement>(`[data-conn-id="${CSS.escape(restoreFocusId)}"]`)?.focus();
  }, [restoreFocusId]);
  return (
    <>
      <p className="setting-detail settings-lede">Host can look things up here. Anything that changes something asks you first.</p>
      {offline ? <p className="setting-detail settings-lede">{OFFLINE_SENTENCE}</p> : null}
      {error ? (
        <p className="notice" role="alert">
          {error}{" "}
          <button type="button" className="link-btn" onClick={reload}>
            Retry
          </button>
        </p>
      ) : null}
      {overview && !overview.keyConfigured && overview.statusNote ? <p className="setting-detail settings-lede">{errorSentence(overview.statusNote)}</p> : null}
      <ul className="set-rows conn-list">
        <li className="set-row conn-row">
          <Icon name="calendar" size={18} />
          <span className="set-row-text">
            <span className="set-row-label">Calendar on this Mac</span>
            <span className="conn-sentence">Share today's and tomorrow's events with the Today brief</span>
            <span className="set-row-detail">On iPhone only for now.</span>
          </span>
          <Switch checked={false} disabled onChange={() => undefined} label="Share this Mac's calendar" />
        </li>
        {overview === null && !error ? (
          <li className="set-row">
            <span className="fine">Loading connections…</span>
          </li>
        ) : null}
        {overview?.connectors.map((c) => (
          <li key={c.id} className="conn-row-wrap">
            <PressRow className="conn-open" icon="plug" label={plainText(c.name)} data-conn-id={c.id} onClick={() => uiActions.openConnectionDetail(c.id)}>
              <span className="conn-name-line">
                <span className="set-row-label">{plainText(c.name)}</span>
                <span className="conn-host">{hostOf(c.url)}</span>
              </span>
              <span className="conn-sentence">{connectionStatusSentence(c)}</span>
            </PressRow>
            <RowMenu c={c} disabled={offline} onRefresh={() => refreshTools(backend, c, change)} onRemove={() => onRemove(c)} />
          </li>
        ))}
        {canAdd ? (
          <li>
            <PressRow
              className="conn-add"
              icon="plus"
              label="Add a connection"
              chevron={false}
              disabled={offline}
              onClick={() => uiActions.setConnectionAdd(overview.presets[0]?.id ?? CUSTOM_PRESET)}
            />
          </li>
        ) : null}
      </ul>
      {atMax ? <p className="fine" style={{ marginTop: 8 }}>Three is the most Parley keeps.</p> : null}
      {overview ? (
        <Group>
          <Row label="Agents can use connections" detail="Your agents can look things up through these connections. Changes still need your tap.">
            <Switch
              checked={overview.agentsCanUseConnections}
              disabled={offline}
              onChange={(v) => change(backend.setAgentConnectionAccess(v), "Couldn't change that.")}
              label="Agents can use connections"
            />
          </Row>
        </Group>
      ) : null}
      <Activity calls={calls} failed={callsFailed} withConnection />
    </>
  );
}

/** The technical log: the one place tool names appear. */
function Activity({ calls, failed, withConnection }: { calls: ToolCallView[]; failed: boolean; withConnection: boolean }) {
  const now = Date.now();
  return (
    <section className="set-group">
      <h3 className="set-label">Activity</h3>
      {failed ? (
        <p className="fine conn-empty">Couldn't load activity.</p>
      ) : calls.length === 0 ? (
        <p className="fine conn-empty">Nothing yet.</p>
      ) : (
        <ul className="conn-activity" aria-label="Activity">
          {calls.slice(0, ACTIVITY_LIMIT).map((c) => (
            <li key={c.id}>{activitySentence(c, now, withConnection, calls)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The sentence and two buttons before a sign-in on another site. */
function SignInSteps({ step, onContinue, onCancel, offline }: { step: SignInStep; onContinue: () => void; onCancel: () => void; offline: boolean }) {
  const sentenceId = useId();
  if (step.kind === "confirm") {
    return (
      <div className="conn-confirm" role="group" aria-label="Sign in on another site">
        <p className="conn-confirm-text" id={sentenceId}>
          You'll sign in at {step.signInHost}, not {step.serverHost}.
        </p>
        <div className="sheet-actions">
          <button type="button" className="btn-well" onClick={onCancel}>
            Cancel
          </button>
          {/* The button the owner pressed is gone; focus lands on the next step, not the sheet. */}
          <button type="button" className="btn-primary" disabled={offline} onClick={onContinue} autoFocus aria-describedby={sentenceId}>
            Continue
          </button>
        </div>
        {offline ? <p className="setting-detail">{OFFLINE_SENTENCE}</p> : null}
      </div>
    );
  }
  if (step.kind === "opened") {
    return <p className="setting-detail" role="status">Finish signing in at {step.signInHost}. This updates when you come back.</p>;
  }
  if (step.kind === "error") {
    return (
      <p className="sheet-error" role="alert">
        {plainText(step.text)}
      </p>
    );
  }
  if (step.kind === "working") return <p className="setting-detail">Checking…</p>;
  return null;
}

/** Client ID and secret for a preset without automatic registration (Google). Secret is a secure field. */
function ClientFields({ clientId, setClientId, clientSecret, setClientSecret, google }: { clientId: string; setClientId: (v: string) => void; clientSecret: string; setClientSecret: (v: string) => void; google: boolean }) {
  return (
    <>
      <label className="field-block">
        <span className="field-label">Client ID</span>
        <input className="text-field" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="field-block">
        <span className="field-label">Client secret</span>
        <input
          className="text-field"
          type="password"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <p className="fine">
        {google
          ? "Make these once in Google Cloud Console, as in the Owner steps for Connections. Parley keeps the secret encrypted on its server."
          : "This server doesn't register apps by itself. Make a client ID with its provider and add it here. Parley keeps the secret encrypted on its server."}
      </p>
    </>
  );
}

function signInInput(preset: ConnectionPreset | null, clientId: string, clientSecret: string): StartSignInInput {
  return {
    ...(clientId.trim() ? { clientId: clientId.trim() } : {}),
    ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
    ...(preset ? { scopes: [...preset.scopes], authorizeParams: preset.authorizeParams.map((p) => ({ ...p })) } : {}),
  };
}

const MODE_OPTIONS: ReadonlyArray<{ value: ConnectionMode; label: string }> = [
  { value: "read", label: "Read" },
  { value: "ask", label: "Ask before acting" },
  { value: "off", label: "Off" },
];

function ConnectionDetail({
  connection: c,
  presets,
  calls,
  callsFailed,
  offline,
  change,
  ask,
  onRemove,
  reload,
}: {
  connection: ConnectionView;
  presets: ConnectionPreset[];
  calls: ToolCallView[];
  callsFailed: boolean;
  offline: boolean;
  ask: (r: ConfirmRequest) => void;
  change: (p: Promise<unknown>, failure: string) => void;
  onRemove: () => void;
  reload: () => void;
}) {
  const backend = useBackend();
  const preset = presetFor(c.url, presets);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const flow = useSignInFlow(backend, offline, reload);
  // Google always needs its client; any other OAuth server does once it has said so.
  const needsClient = (preset !== null || flow.clientRequired) && c.authKind === "oauth";
  // "Trust these" leaves out tools that changed since the owner trusted them: those are looked at one at a time.
  const review = untrustedReadTools(c).filter((t) => !t.schemaChanged);
  const name = plainText(c.name);

  const signIn = () => {
    const input = signInInput(preset, clientId, clientSecret);
    setClientSecret("");
    flow.start(c.id, c.url, input);
  };

  return (
    <>
      <button type="button" className="link-btn quiet conn-back" autoFocus onClick={() => uiActions.openConnectionDetail(null)}>
        <Icon name="back" size={14} /> Connections
      </button>
      <div className="conn-detail-head">
        <Icon name="plug" size={18} />
        <div>
          <h3 className="conn-detail-title">{name}</h3>
          <span className="conn-host">{hostOf(c.url)}</span>
          <p className="setting-detail">{connectionStatusSentence(c)}</p>
          {offline ? <p className="setting-detail">{OFFLINE_SENTENCE}</p> : null}
        </div>
      </div>

      {c.status === "needs_auth" && c.authKind === "oauth" ? (
        <div className="conn-signin">
          {flow.step.kind === "idle" || flow.step.kind === "error" || flow.step.kind === "opened" ? (
            <>
              {needsClient ? <ClientFields clientId={clientId} setClientId={setClientId} clientSecret={clientSecret} setClientSecret={setClientSecret} google={preset !== null} /> : null}
              <div>
                <button type="button" className="btn-primary" disabled={offline || (needsClient && !clientId.trim())} onClick={signIn}>
                  Sign in
                </button>
              </div>
            </>
          ) : null}
          <SignInSteps step={flow.step} onContinue={flow.confirm} onCancel={flow.cancel} offline={offline} />
        </div>
      ) : null}

      <Group>
        <Row label="Mode">
          <Segmented<ConnectionMode>
            label={`Mode for ${name}`}
            value={c.mode}
            options={MODE_OPTIONS}
            disabled={offline}
            onChange={(mode) => {
              if (offline || mode === c.mode) return;
              change(backend.setConnectionMode(c.id, mode), "Couldn't change the mode.");
            }}
          />
        </Row>
      </Group>

      {review.length > 0 ? (
        <p className="conn-trust" role="status">
          {review.length === 1 ? "1 tool says it only looks things up. Trust it?" : `${review.length} tools say they only look things up. Trust them?`}{" "}
          <button
            type="button"
            className="link-btn"
            disabled={offline}
            onClick={() => change(backend.trustConnectionTools(c.id, review.map((t) => t.name)), "Couldn't trust those tools.")}
          >
            {review.length === 1 ? "Trust it" : "Trust these"}
          </button>
        </p>
      ) : null}

      <section className="set-group">
        <h3 className="set-label">Tools</h3>
        {c.tools.length === 0 ? <p className="fine conn-empty">No tools yet. Sign in or refresh to load them.</p> : null}
        <ul className="set-rows conn-tools" aria-label={`Tools of ${name}`}>
          {c.tools.map((t) => (
            <ToolRow key={t.name} connectorId={c.id} tool={t} offline={offline} change={change} ask={ask} />
          ))}
        </ul>
      </section>

      <Group>
        <PressRow icon="rotate-ccw" label="Refresh tools" chevron={false} disabled={offline} onClick={() => refreshTools(backend, c, change)} />
        <PressRow label="Remove" danger chevron={false} disabled={offline} onClick={onRemove} />
      </Group>

      <Activity calls={calls} failed={callsFailed} withConnection={false} />
    </>
  );
}

function ToolRow({ connectorId, tool: t, offline, change, ask }: { connectorId: string; tool: ConnectionTool; offline: boolean; change: (p: Promise<unknown>, f: string) => void; ask: (r: ConfirmRequest) => void }) {
  const backend = useBackend();
  const name = plainText(t.name);
  const description = plainText(t.description).trim();
  const isRead = t.effectiveKind === "read";
  return (
    <li className="set-row conn-tool">
      <span className="set-row-text">
        <span className="set-row-label">{toolLabel(t.name)}</span>
        <span className="conn-tool-kind">
          {toolKindLabel(t.effectiveKind)}
          {t.overridden ? ", set by you" : ""}
        </span>
        {t.schemaChanged ? <span className="set-row-detail">Changed since you trusted it</span> : null}
        {description ? <span className="conn-tool-desc">{description}</span> : null}
      </span>
      <span className="conn-tool-ctl">
        {isRead ? (
          // Drawn as a switch; it stays a checkbox ("may run without asking"), as built.
          <button
            type="button"
            role="checkbox"
            aria-checked={t.trusted}
            aria-label={`Trust ${name}`}
            className="switch"
            disabled={offline}
            onClick={() =>
              change(
                t.trusted ? backend.setConnectionToolMode(connectorId, t.name, "auto") : backend.trustConnectionTools(connectorId, [t.name]),
                "Couldn't change that tool.",
              )
            }
          >
            <span className="switch-thumb" aria-hidden="true" />
          </button>
        ) : (
          <span className="switch-spacer" aria-hidden="true" />
        )}
        <Menu.Root>
          <Menu.Trigger className="icon-btn icon-btn-compact" aria-label={`More for ${name}`} disabled={offline}>
            <Icon name="more" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                {isRead ? (
                  <Menu.Item className="menu-row" onClick={() => change(backend.setConnectionToolMode(connectorId, t.name, "write"), "Couldn't change that tool.")}>
                    Treat as changes things
                  </Menu.Item>
                ) : (
                  <Menu.Item
                    className="menu-row"
                    onClick={() =>
                      // A look-up override also trusts the tool, so it needs the owner's word: from then on it runs without a card.
                      ask({
                        title: `Run ${toolLabel(t.name)} without asking?`,
                        description: `${toolLabel(t.name)} will run without asking you. Treat it as a look-up?`,
                        confirmLabel: "Treat as look-up",
                        failure: "Couldn't change that tool.",
                        run: () => change(backend.setConnectionToolMode(connectorId, t.name, "read", t.contentHash), "Couldn't change that tool."),
                      })
                    }
                  >
                    Treat as look-up
                  </Menu.Item>
                )}
                {t.overridden ? (
                  <Menu.Item className="menu-row" onClick={() => change(backend.setConnectionToolMode(connectorId, t.name, "auto"), "Couldn't change that tool.")}>
                    Use the server's label
                  </Menu.Item>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </span>
    </li>
  );
}

const SIGN_IN_OPTIONS: ReadonlyArray<{ value: ConnectionAuthKind; label: string }> = [
  { value: "oauth", label: "Automatic" },
  { value: "bearer", label: "Key" },
  { value: "none", label: "None" },
];

export function AddConnectionSheet({ overview, offline, reload }: { overview: ConnectionsOverview; offline: boolean; reload: () => void }) {
  const add = useUi((u) => u.connectionAdd);
  const open = add !== null;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && uiActions.setConnectionAdd(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup
          className="sheet conn-sheet"
          // Fixed to the Name field, so focus can't land on Close a moment after the owner starts typing.
          initialFocus={() => document.querySelector<HTMLElement>(".conn-sheet [data-first-field]")}
        >
          {add ? <AddConnectionBody presetId={add.presetId} overview={overview} offline={offline} reload={reload} /> : null}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AddConnectionBody({ presetId, overview, offline, reload }: { presetId: string; overview: ConnectionsOverview; offline: boolean; reload: () => void }) {
  const backend = useBackend();
  const preset = overview.presets.find((p) => p.id === presetId) ?? null;
  const [name, setName] = useState(preset?.name ?? "");
  const [url, setUrl] = useState(preset?.url ?? "");
  const [authKind, setAuthKind] = useState<ConnectionAuthKind>(preset?.authKind ?? "oauth");
  // The key and client secret live only here, are sent once, and are cleared the moment they are.
  const [key, setKey] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const flow = useSignInFlow(backend, offline, reload);
  const addressProblemId = useId();
  const presetOptions = [...overview.presets.map((p) => ({ id: p.id, label: p.name })), { id: CUSTOM_PRESET, label: "Any MCP server" }];

  // Choosing another preset starts the form over. The body stays mounted (so focus stays on the rows the owner is arrowing through).
  const [shownPreset, setShownPreset] = useState(presetId);
  if (shownPreset !== presetId) {
    setShownPreset(presetId);
    setName(preset?.name ?? "");
    setUrl(preset?.url ?? "");
    setAuthKind(preset?.authKind ?? "oauth");
    setKey("");
    setClientId("");
    setClientSecret("");
    setProblem(null);
  }

  const pick = (id: string) => {
    if (id === presetId) return;
    uiActions.setConnectionAdd(id);
  };

  const urlProblem = addressProblem(url, checkConnectorUrl);
  const valid =
    name.trim().length > 0 &&
    name.trim().length <= 40 &&
    url.trim().length > 0 &&
    urlProblem === null &&
    (authKind !== "bearer" || key.trim().length > 0) &&
    (!preset || clientId.trim().length > 0);

  const close = () => {
    flow.cancel();
    uiActions.setConnectionAdd(null);
  };

  const connect = async () => {
    if (!valid || busy) return;
    if (offline) return setProblem("You're offline. Try again when you're back.");
    setBusy(true);
    setProblem(null);
    const sentKey = authKind === "bearer" ? key : undefined;
    const signIn = signInInput(preset, clientId, clientSecret);
    setKey("");
    setClientSecret("");
    try {
      const r = await backend.addConnection({ name: name.trim(), url: url.trim(), authKind, ...(sentKey !== undefined ? { bearerToken: sentKey } : {}) });
      reload();
      if (authKind === "oauth") {
        setAddedId(r.connectorId);
        flow.start(r.connectorId, url.trim(), signIn);
        return;
      }
      if (r.lastError) toast(plainText(r.lastError));
      uiActions.setConnectionAdd(null);
      uiActions.openConnectionDetail(r.connectorId);
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : "Couldn't add that connection.");
    } finally {
      setBusy(false);
    }
  };

  const signingIn = addedId !== null;

  return (
    <form
      className="sheet-form conn-form"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <div className="sheet-in">
        <div className="sheet-head">
          <div className="sheet-head-text">
            <Dialog.Title className="sheet-title">Add a connection</Dialog.Title>
            <Dialog.Description className="sheet-sub">Host looks things up here. Anything that changes something asks you first.</Dialog.Description>
          </div>
          <Dialog.Close className="icon-btn" aria-label="Close add a connection">
            <Icon name="x" size={16} />
          </Dialog.Close>
        </div>
        {signingIn ? (
          <div className="conn-signin conn-signing">
            <p className="setting-detail">
              {plainText(name.trim())} is added. Sign in to finish.
            </p>
            {flow.clientRequired && (flow.step.kind === "error" || flow.step.kind === "idle") ? (
              <>
                <ClientFields clientId={clientId} setClientId={setClientId} clientSecret={clientSecret} setClientSecret={setClientSecret} google={preset !== null} />
                <div className="sheet-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={offline || !clientId.trim()}
                    onClick={() => {
                      const input = signInInput(preset, clientId, clientSecret);
                      setClientSecret("");
                      if (addedId) flow.start(addedId, url.trim(), input);
                    }}
                  >
                    Sign in
                  </button>
                </div>
              </>
            ) : null}
            <SignInSteps step={flow.step} onContinue={flow.confirm} onCancel={close} offline={offline} />
            {flow.step.kind === "opened" || flow.step.kind === "error" ? (
              <div className="sheet-actions">
                <button type="button" className="btn-well" onClick={close}>
                  Done
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <ul className="set-rows conn-presets" role="radiogroup" aria-label="Start from">
              {presetOptions.map((p, i) => (
                <li key={p.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={p.id === presetId}
                    tabIndex={p.id === presetId ? 0 : -1}
                    className="set-row conn-preset"
                    onClick={() => pick(p.id)}
                    onKeyDown={(e) => {
                      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
                      if (step === 0) return;
                      e.preventDefault();
                      const next = presetOptions[(i + step + presetOptions.length) % presetOptions.length];
                      if (!next) return;
                      pick(next.id);
                      (e.currentTarget.closest("ul")?.querySelectorAll<HTMLElement>('[role="radio"]')[(i + step + presetOptions.length) % presetOptions.length])?.focus();
                    }}
                  >
                    <span className="set-row-text">
                      <span className="set-row-label">{p.label}</span>
                    </span>
                    {p.id === presetId ? <Icon name="check" size={16} /> : null}
                  </button>
                </li>
              ))}
            </ul>
            <label className="field-block">
              <span className="field-label">Name</span>
              <input className="text-field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Notes" autoFocus data-first-field="" />
            </label>
            <div className="field-block">
              <label className="field-label" htmlFor="conn-address">
                Address
              </label>
              <input
                id="conn-address"
                className="text-field"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://…"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                // A preset's address is fixed: its sign-in details are sent to that server and no other.
                readOnly={preset !== null}
                aria-invalid={urlProblem !== null}
                aria-describedby={urlProblem ? addressProblemId : undefined}
              />
              {urlProblem ? (
                <span className="sheet-error" id={addressProblemId}>
                  {urlProblem}
                </span>
              ) : null}
            </div>
            {preset ? null : (
              <div className="field-block">
                <span className="field-label">Sign-in</span>
                <Segmented<ConnectionAuthKind> label="Sign-in" value={authKind} options={SIGN_IN_OPTIONS} onChange={setAuthKind} />
              </div>
            )}
            {authKind === "bearer" ? (
              <div className="field-block">
                <label className="field-label" htmlFor="conn-key">
                  Key
                </label>
                <input
                  id="conn-key"
                  className="text-field"
                  type="password"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="fine">Sent once and kept encrypted on Parley's server. It's never shown again.</span>
              </div>
            ) : null}
            {preset ? (
              <div className="field-block conn-client">
                <ClientFields clientId={clientId} setClientId={setClientId} clientSecret={clientSecret} setClientSecret={setClientSecret} google />
              </div>
            ) : null}
            {problem ? (
              <p className="sheet-error" role="alert">
                {plainText(problem)}
              </p>
            ) : null}
            {offline ? <p className="setting-detail" style={{ marginTop: 12 }}>{OFFLINE_SENTENCE}</p> : null}
          </>
        )}
      </div>
      {signingIn ? null : (
        <div className="sheet-foot">
          <button type="button" className="btn-well" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!valid || busy || offline}>
            Connect
          </button>
        </div>
      )}
    </form>
  );
}
