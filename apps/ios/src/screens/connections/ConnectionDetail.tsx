// Ownership: One connection (DESIGN-V4 §9.18): its host and status sentence, sign-in when it needs one, the mode as three
// segments, the trust prompt ("Trust these" sends only unconfirmed look-up tools that haven't changed, each with the hash
// the owner was shown), the tools with their kind, full description and round "Trusted" box, the per-tool menu, its activity,
// Refresh tools and Remove. Every control that writes is off while offline.
import { useState } from "react";
import { View } from "react-native";
import { MoreMenu, RoundCheck, Segments, Field } from "../../components/connections/Controls";
import { Button, TextButton } from "../../components/ui/Buttons";
import { PressableScale } from "../../components/ui/PressableScale";
import { Group, Row } from "../../components/ui/Sheet";
import { Txt } from "../../components/ui/Txt";
import { useUi } from "../../components/ui/UiProvider";
import type { MenuItem } from "../../components/ui/UiProvider";
import {
  activitySentence,
  bulkTrustSet,
  connectionStatusSentence,
  hostOf,
  plainText,
  presetFor,
  toolKindLabel,
  trustPrompt,
} from "../../data/connections/copy";
import type { ConnectionMode, ConnectionPreset, ConnectionTool, ConnectionView, ConnectionsBackend, ToolCallView } from "../../data/connections/types";
import { useSignInFlow } from "../../data/connections/useSignInFlow";
import { OFFLINE_TRY_AGAIN } from "../../data/rooms";
import { CLIENT_FINE } from "./AddConnection";
import { SignInSteps } from "./SignInSteps";

const MODES: readonly { id: ConnectionMode; label: string }[] = [
  { id: "read", label: "Read" },
  { id: "ask", label: "Ask before acting" },
  { id: "off", label: "Off" },
];

type Props = {
  backend: ConnectionsBackend;
  connection: ConnectionView;
  presets: ConnectionPreset[];
  calls: ToolCallView[] | null;
  activityFailed: boolean;
  offline: boolean;
  onChanged: () => void;
  onRemoved: () => void;
};

export function ConnectionDetail({ backend, connection: c, presets, calls, activityFailed, offline, onChanged, onRemoved }: Props) {
  const ui = useUi();
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const flow = useSignInFlow(backend, offline, onChanged);
  const preset = presetFor(c.url, presets);
  const name = plainText(c.name);

  /** Runs one change; a refusal is one sentence in a toast. The list reloads either way. */
  const write = async (fn: () => Promise<unknown>) => {
    if (offline || busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "Couldn't change that. Try again.");
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const trust = (tools: ConnectionTool[]) =>
    write(async () => {
      const r = await backend.trustTools(
        c.id,
        tools.map((x) => ({ name: x.name, contentHash: x.contentHash })),
      );
      if (r.refused.length > 0) ui.toast(plainText(r.refused[0]!.message));
    });

  const toolMenu = (tool: ConnectionTool): MenuItem[] => [
    tool.effectiveKind === "read" ? { id: "write", title: "Treat as changes things" } : { id: "read", title: "Treat as look-up" },
    ...(tool.overridden ? [{ id: "auto", title: "Use the server's label" }] : []),
  ];

  const onToolMenu = async (tool: ConnectionTool, id: string) => {
    const label = plainText(tool.name);
    if (id === "read") {
      // A look-up runs without a card: say so before it happens.
      const ok = await ui.confirm({ title: `Run ${label} without asking?`, message: `${label} will run without asking you. Treat it as a look-up?`, confirmLabel: "Treat as look-up" });
      if (!ok) return;
    }
    void write(() => backend.setToolMode(c.id, tool.name, id as "read" | "write" | "auto", id === "read" ? tool.contentHash : undefined));
  };

  const bulk = bulkTrustSet(c);
  const prompt = trustPrompt(bulk.length);
  const showClient = c.authKind === "oauth" && (preset !== null || flow.clientRequired);
  const signIn = () => {
    const id = clientId.trim();
    const secret = clientSecret;
    setClientSecret("");
    flow.start(c.id, c.url, {
      ...(id ? { clientId: id } : {}),
      ...(secret ? { clientSecret: secret } : {}),
      ...(preset ? { scopes: [...preset.scopes], authorizeParams: preset.authorizeParams.map((x) => ({ ...x })) } : {}),
    });
  };
  const mine = (calls ?? []).filter((x) => x.connectorId === c.id).slice(0, 20);

  return (
    <View style={{ gap: 14 }}>
      <View style={{ paddingHorizontal: 16, gap: 2 }}>
        <Txt variant="caption" tone="ink3" numberOfLines={1}>
          {hostOf(c.url)}
        </Txt>
        <Txt variant="body" tone="ink2">
          {connectionStatusSentence(c)}
        </Txt>
        {offline ? (
          <Txt variant="caption" tone="ink3">
            {OFFLINE_TRY_AGAIN}
          </Txt>
        ) : null}
      </View>

      {c.authKind === "oauth" && c.status === "needs_auth" ? (
        <Group>
          {showClient ? (
            <>
              <Field label="Client ID" testID="client-id-field" value={clientId} onChange={setClientId} readOnly={flow.step.kind === "confirm" || flow.step.kind === "working"} />
              <Field label="Client secret" testID="client-secret-field" value={clientSecret} onChange={setClientSecret} secure readOnly={flow.step.kind === "confirm" || flow.step.kind === "working"} note={preset ? CLIENT_FINE : "The secret is optional."} />
            </>
          ) : null}
          <View style={{ paddingVertical: 12, gap: 12 }}>
            <SignInSteps step={flow.step} offline={offline} onContinue={flow.confirm} onCancel={flow.cancel} />
            {flow.step.kind === "confirm" ? null : (
              <Button
                label="Sign in"
                busy={flow.step.kind === "working"}
                disabled={offline || flow.step.kind === "working" || (preset !== null && !clientId.trim())}
                onPress={signIn}
                style={{ height: 44, borderRadius: 22, paddingHorizontal: 20, opacity: offline ? 0.45 : 1 }}
              />
            )}
          </View>
        </Group>
      ) : null}

      <Group title="Mode">
        <View style={{ paddingVertical: 12 }}>
          <Segments label="Mode" options={MODES} value={c.mode} disabled={offline || busy} onChange={(m) => void write(() => backend.setMode(c.id, m))} />
        </View>
      </Group>

      {c.tools.length > 0 ? (
        <Group title="Tools">
          {bulk.length > 0 ? (
            <Row>
              <Txt variant="body" tone="ink1" style={{ flex: 1 }}>
                {prompt.sentence}
              </Txt>
              <TextButton label={prompt.button} disabled={offline || busy} onPress={() => void trust(bulk)} />
            </Row>
          ) : null}
          {c.tools.map((tool, i) => {
            const label = plainText(tool.name);
            const lookUp = tool.effectiveKind === "read";
            return (
              <Row key={tool.name} last={i === c.tools.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="body" weight={600}>
                    {label}
                  </Txt>
                  <Txt variant="caption" tone="ink3">
                    {toolKindLabel(tool.effectiveKind)}
                  </Txt>
                  {tool.description ? (
                    <Txt variant="caption" tone="ink2" selectable={false}>
                      {plainText(tool.description)}
                    </Txt>
                  ) : null}
                  {tool.schemaChanged ? (
                    <Txt variant="caption" tone="ink2">
                      Changed since you trusted it
                    </Txt>
                  ) : null}
                </View>
                {lookUp ? (
                  <RoundCheck
                    checked={tool.trusted}
                    label={`Trust ${label}`}
                    disabled={offline || busy}
                    // One tool at a time, as the owner sees it now; unchecking clears trust and any override.
                    onPress={() => void (tool.trusted ? write(() => backend.setToolMode(c.id, tool.name, "auto")) : trust([tool]))}
                  />
                ) : null}
                {offline ? null : <MoreMenu label={`${label} options`} items={toolMenu(tool)} onSelect={(id) => void onToolMenu(tool, id)} />}
              </Row>
            );
          })}
        </Group>
      ) : null}

      <Group title="Activity">
        {activityFailed ? (
          <Row last>
            <Txt variant="caption" tone="ink2">
              Couldn't load activity.
            </Txt>
          </Row>
        ) : mine.length === 0 ? (
          <Row last>
            <Txt variant="caption" tone="ink3">
              Nothing yet.
            </Txt>
          </Row>
        ) : (
          mine.map((call, i) => (
            <Row key={call.id} last={i === mine.length - 1} minHeight={40}>
              <Txt variant="caption" tone="ink2" style={{ flex: 1 }}>
                {activitySentence(call, Date.now(), false, calls ?? [])}
              </Txt>
            </Row>
          ))
        )}
      </Group>

      <Group>
        <PressableScale disabled={offline || busy} accessibilityState={{ disabled: offline || busy }} onPress={() => void write(() => backend.refreshTools(c.id))}>
          <Row>
            <Txt variant="label" style={{ flex: 1, opacity: offline ? 0.45 : 1 }}>
              Refresh tools
            </Txt>
          </Row>
        </PressableScale>
        <PressableScale
          disabled={offline || busy}
          accessibilityState={{ disabled: offline || busy }}
          onPress={async () => {
            const ok = await ui.confirm({ title: `Remove ${name}?`, message: "Parley forgets its sign-in and its tools.", confirmLabel: "Remove" });
            if (!ok) return;
            await write(() => backend.remove(c.id));
            onRemoved();
          }}
        >
          <Row last>
            <Txt variant="label" style={{ flex: 1, opacity: offline ? 0.45 : 1 }}>
              Remove
            </Txt>
          </Row>
        </PressableScale>
      </Group>
    </View>
  );
}
