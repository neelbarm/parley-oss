// Ownership: Add a connection (DESIGN-V4 §9.18): presets as plain text rows, then Name, Address (validated before
// anything is sent; read-only for a preset), Sign-in (Automatic / Key / None), the key in a secure field, client ID and
// secret when Google (or the server) needs them, and Connect. The key and client secret live only in this component's
// state, go to the server once, and are cleared the moment Connect is pressed, whether or not the server takes them.
import { useState } from "react";
import { View } from "react-native";
import { Field, Segments } from "../../components/connections/Controls";
import { Button } from "../../components/ui/Buttons";
import { PressableScale } from "../../components/ui/PressableScale";
import { Group, Row } from "../../components/ui/Sheet";
import { Txt } from "../../components/ui/Txt";
import { addressProblem, plainText } from "../../data/connections/copy";
import type { ConnectionAuthKind, ConnectionPreset, ConnectionsBackend } from "../../data/connections/types";
import { useSignInFlow } from "../../data/connections/useSignInFlow";
import { OFFLINE_TRY_AGAIN } from "../../data/rooms";
import { useTheme } from "../../theme/ThemeProvider";
import { SignInSteps } from "./SignInSteps";

export const ANY_SERVER = "any";
const SIGN_IN: readonly { id: ConnectionAuthKind; label: string }[] = [
  { id: "oauth", label: "Automatic" },
  { id: "bearer", label: "Key" },
  { id: "none", label: "None" },
];
export const CLIENT_FINE = "From the OAuth client you made in Google Cloud Console. The steps are in Parley's setup notes.";

type Props = {
  backend: ConnectionsBackend;
  presets: ConnectionPreset[];
  initialPreset: string | null;
  offline: boolean;
  /** The list changed (a connection was added, or a sign-in came back). */
  onChanged: () => void;
  /** Show the new connection (after a key/none connect, or once the sign-in sheet closes). */
  onOpen: (connectorId: string) => void;
};

export function AddConnection({ backend, presets, initialPreset, offline, onChanged, onOpen }: Props) {
  const t = useTheme();
  const [presetId, setPresetId] = useState<string>(initialPreset && presets.some((p) => p.id === initialPreset) ? initialPreset : ANY_SERVER);
  const preset = presets.find((p) => p.id === presetId) ?? null;
  const [name, setName] = useState(preset?.name ?? "");
  const [url, setUrl] = useState(preset?.url ?? "");
  const [authKind, setAuthKind] = useState<ConnectionAuthKind>(preset?.authKind ?? "oauth");
  const [bearer, setBearer] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once added, an OAuth connection exists; another try signs in to it rather than adding it again.
  const [added, setAdded] = useState<{ id: string; url: string } | null>(null);
  const flow = useSignInFlow(backend, offline, () => {
    onChanged();
    if (added) onOpen(added.id);
  });

  const choose = (id: string) => {
    if (added || id === presetId) return;
    const p = presets.find((x) => x.id === id) ?? null;
    setPresetId(id);
    setName(p?.name ?? "");
    setUrl(p?.url ?? "");
    setAuthKind(p?.authKind ?? "oauth");
    setBearer("");
    setClientId("");
    setClientSecret("");
    setError(null);
    flow.cancel();
  };

  const problem = addressProblem(url);
  const showClient = authKind === "oauth" && (preset !== null || flow.clientRequired);
  const ready = name.trim().length > 0 && url.trim().length > 0 && !problem && (authKind !== "bearer" || bearer.trim().length > 0) && (!preset || clientId.trim().length > 0);
  const working = busy || flow.step.kind === "working";
  // What was typed is what the server is holding or about to get: no edits while a sign-in is asked about or running.
  const locked = Boolean(added) || flow.step.kind === "confirm" || flow.step.kind === "working";

  const signIn = (connectorId: string, serverUrl: string, id: string, secret: string) => {
    flow.start(connectorId, serverUrl, {
      ...(id ? { clientId: id } : {}),
      ...(secret ? { clientSecret: secret } : {}),
      ...(preset ? { scopes: [...preset.scopes], authorizeParams: preset.authorizeParams.map((x) => ({ ...x })) } : {}),
    });
  };

  const connect = async () => {
    if (offline || working) return;
    // Take what was typed, then clear the secret fields at once: nothing secret waits on screen for the answer.
    const key = bearer;
    const id = clientId.trim();
    const secret = clientSecret;
    setBearer("");
    setClientSecret("");
    setError(null);
    if (added) {
      signIn(added.id, added.url, id, secret);
      return;
    }
    if (!ready) return;
    setBusy(true);
    try {
      const res = await backend.add({ name: name.trim(), url: url.trim(), authKind, ...(authKind === "bearer" ? { bearerToken: key } : {}) });
      onChanged();
      if (authKind === "oauth") {
        setAdded({ id: res.connectorId, url: url.trim() });
        signIn(res.connectorId, url.trim(), id, secret);
      } else {
        onOpen(res.connectorId);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't add that connection.");
    } finally {
      setBusy(false);
    }
  };

  const options = [...presets.map((p) => ({ id: p.id, label: plainText(p.name) })), { id: ANY_SERVER, label: "Any MCP server" }];
  return (
    <View style={{ gap: 14 }}>
      <Group>
        <View accessibilityRole="radiogroup" accessibilityLabel="Kind of connection">
          {options.map((o, i) => {
            const on = o.id === presetId;
            return (
              <PressableScale key={o.id} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: Boolean(added) }} accessibilityLabel={o.label} disabled={Boolean(added)} onPress={() => choose(o.id)}>
                <Row last={i === options.length - 1}>
                  <Txt variant="label" weight={on ? 600 : undefined} tone={on ? "ink1" : "ink2"} style={{ flex: 1 }}>
                    {o.label}
                  </Txt>
                  {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.c.ink1 }} /> : null}
                </Row>
              </PressableScale>
            );
          })}
        </View>
      </Group>

      <Group>
        <Field label="Name" value={name} onChange={setName} placeholder="Notes" readOnly={locked} />
        <Field
          label="Address"
          testID="address-field"
          value={url}
          onChange={setUrl}
          placeholder="https://…"
          keyboardType="url"
          // A preset's address is fixed: its scopes and client details only ever go to that server.
          readOnly={preset !== null || locked}
          note={problem}
          last={preset !== null}
        />
        {preset ? null : (
          <View style={{ paddingVertical: 12, gap: 10 }}>
            <Txt variant="caption" tone="ink2">
              Sign-in
            </Txt>
            <Segments label="Sign-in" options={SIGN_IN} value={authKind} onChange={setAuthKind} disabled={Boolean(added)} />
          </View>
        )}
      </Group>

      {authKind === "bearer" && !added ? (
        <Group footer="Sent once and never shown again.">
          <Field label="Key" testID="bearer-field" value={bearer} onChange={setBearer} secure last />
        </Group>
      ) : null}

      {showClient ? (
        <Group footer={preset ? CLIENT_FINE : "This server needs its own client ID. The secret is optional."}>
          <Field label="Client ID" testID="client-id-field" value={clientId} onChange={setClientId} readOnly={flow.step.kind === "confirm" || flow.step.kind === "working"} />
          <Field label="Client secret" testID="client-secret-field" value={clientSecret} onChange={setClientSecret} secure last readOnly={flow.step.kind === "confirm" || flow.step.kind === "working"} />
        </Group>
      ) : null}

      <View style={{ paddingHorizontal: 8, gap: 12 }}>
        <SignInSteps step={flow.step} offline={offline} onContinue={flow.confirm} onCancel={flow.cancel} />
        {error ? (
          <Txt variant="body" tone="ink2" accessibilityRole="alert">
            {error}
          </Txt>
        ) : null}
        {flow.step.kind === "confirm" ? null : (
          <Button
            label={added ? "Sign in" : "Connect"}
            busy={working}
            disabled={offline || working || (added ? Boolean(preset) && !clientId.trim() : !ready)}
            onPress={() => void connect()}
            style={{ opacity: offline || (!added && !ready) ? 0.45 : 1 }}
          />
        )}
        {offline ? (
          <Txt variant="caption" tone="ink3">
            {OFFLINE_TRY_AGAIN}
          </Txt>
        ) : null}
        {added ? (
          <Txt variant="caption" tone="ink3">
            {`${plainText(name)} is added. Sign in to finish.`}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}
