// Ownership: A room's ledger, the list the room keeps of what it agreed: five fixed sections, the owner's rows, and what agents propose.
// The owner is the only one who writes a row: an agent's change always arrives as a proposal, drawn as a dashed box in the proposer's hue under the row it
// would change (or at the end of the section it would add to), with the proposer's name in Parley's own head line and the agent's words as plain
// text on the ground (never in a filled card). Accept and Reject answer one proposal. The More sheet holds what the iPhone has no side column for:
// who is waiting, "Accept all", and the switch that says whether agents read the ledger. Every row is drawn from the same list the live screens use
// (`useLiveController`), so writing, Undo and Mark seen are the ones already proven.
import { liveName, stripControlAndBidiChars, type LiveNode, type ParticipantHandle } from "@parley/core";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, ScrollView, Switch, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/icons/Icon";
import { TaskOverlay } from "../components/tasks/TaskOverlay";
import { Bar } from "../components/ui/Bar";
import { Button, IconButton, TextButton } from "../components/ui/Buttons";
import { Dot } from "../components/ui/Dot";
import { PressableScale } from "../components/ui/PressableScale";
import { Txt } from "../components/ui/Txt";
import { useUi } from "../components/ui/UiProvider";
import { useSuggestBackend } from "../data/suggest/SuggestContext";
import { haptics } from "../lib/haptics";
import { useLiveController } from "../live/useLiveController";
import { proposalItems, type ProposalItem } from "../live/words";
import { clampDiffText, ledgerDateline, ledgerProposalHead, ledgerSwitchLine, waitingWords } from "../suggest/model";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor, radius, type } from "../theme/theme";
import { Avatar } from "../components/ui/Avatar";

const DASH = 1.25;
const web = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
type Proposal = ReturnType<typeof useLiveController>["view"] extends infer V ? (V extends { proposals: infer P } ? (P extends Array<infer R> ? R : never) : never) : never;

function Mark({ who }: { who: ParticipantHandle }) {
  const t = useTheme();
  if (who === "owner") return <View accessibilityLabel="You" style={{ width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderColor: t.c.ink2 }} />;
  return <Avatar handle={who} px={18} />;
}

/** The agent's own words in one op (an add's row, a reword's new text), or null for a move, a removal or a change of details. */
function itemText(it: ProposalItem): string | null {
  const op = it.op;
  if (op.op === "add") return op.text;
  if (op.op === "edit" && op.text !== undefined) return op.text;
  return null;
}

/** What one op changes, in Parley's verb, naming the row or section it touches as it stands now (plain text, clamped). */
export function itemWhat(it: ProposalItem, nameOf: (id: string | null) => string): string {
  const q = (id: string | null) => `“${clampDiffText(nameOf(id), 120)}”`;
  const op = it.op;
  if (op.op === "add") return `Adds under ${q(op.parent_id)}`;
  if (op.op === "edit") return op.text !== undefined ? `Rewords ${q(op.id)}` : `Changes ${q(op.id)}`;
  if (op.op === "move") return `Moves ${q(op.id)} under ${q(op.parent_id)}`;
  return `Removes ${q(op.id)}`;
}

/**
 * One agent's proposal, drawn ONCE, with EVERY change it holds: Accept writes all of them, so all of them are on screen (B10 UI review). The
 * head line is Parley's; when it cannot say alone what is touched (several changes, or a proposal drawn under "Elsewhere"), each change gets a
 * line naming its target. The agent's words (each change's text, the note) are plain text beside a rule in the proposer's hue, never in a fill.
 */
function ProposalBox({ p, items, head, explain, nameOf, busy, onAnswer }: { p: Proposal; items: ProposalItem[]; head: string; explain: boolean; nameOf: (id: string | null) => string; busy: boolean; onAnswer: (d: "accept" | "reject") => void }) {
  const t = useTheme();
  const hue = hueFor(t, p.author);
  const name = liveName(p.author);
  const what = explain || items.length > 1;
  const drawn = items.map((it) => ({ it, text: itemText(it), line: itemWhat(it, nameOf) }));
  const note = clampDiffText(p.note);
  const said = drawn.map((d) => [what ? d.line : null, d.text !== null ? clampDiffText(d.text) : null].filter(Boolean).join(": ")).join(". ");
  return (
    <View testID={`ledger-proposal-${p.author}`} accessibilityLabel={`${name} ${head}. ${said}`} style={{ borderRadius: radius.card, borderWidth: DASH, borderStyle: "dashed", borderColor: hue, padding: 12, gap: 8, marginTop: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Dot color={hue} px={7} />
        <Txt variant="label" weight={600}>
          {name}
        </Txt>
        <Txt variant="label" tone="ink2" style={{ flex: 1 }} numberOfLines={1}>
          {head}
        </Txt>
      </View>
      {drawn.map((d) => (
        <View key={d.it.index} style={{ gap: 4 }}>
          {what ? (
            <Txt testID={`ledger-proposal-${p.author}-what`} variant="caption" tone="ink2">
              {d.line}
            </Txt>
          ) : null}
          {d.text !== null ? (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ width: 2, borderRadius: 1, backgroundColor: hue }} />
              <Txt testID={`ledger-proposal-${p.author}-text`} variant="read" style={{ flex: 1 }}>
                {clampDiffText(d.text)}
              </Txt>
            </View>
          ) : null}
        </View>
      ))}
      {note ? (
        <View testID={`ledger-proposal-${p.author}-note`} accessibilityLabel={`${name}'s note: ${note}`} style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ width: 2, borderRadius: 1, backgroundColor: hue }} />
          <Txt variant="callout" tone="ink2" style={{ flex: 1 }}>
            {note}
          </Txt>
        </View>
      ) : null}
      {items.length > 1 ? (
        <Txt variant="caption" tone="ink3">{`${items.length} changes together. Accept takes all of them.`}</Txt>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button testID={`ledger-accept-${p.author}`} small label="Accept" accessibilityLabel={`Accept ${name}'s proposal`} disabled={busy} onPress={() => onAnswer("accept")} />
        <Button testID={`ledger-reject-${p.author}`} small label="Reject" accessibilityLabel={`Reject ${name}'s proposal`} disabled={busy} onPress={() => onAnswer("reject")} />
      </View>
    </View>
  );
}

type Placed = { p: Proposal; items: ProposalItem[] };

/**
 * Where each proposal is drawn, exactly once: under the row its first change touches, at the end of the section its first add lands in, or, when it
 * lands on neither (a section head, a row that is gone, a nested parent), in "Elsewhere" after the sections. Nothing waiting is ever undrawn.
 */
export function placeProposals(parsed: readonly Placed[], sectionIds: ReadonlySet<string>, rowIds: ReadonlySet<string>): { underRow: Map<string, Placed[]>; atSection: Map<string, Placed[]>; elsewhere: Placed[] } {
  const underRow = new Map<string, Placed[]>();
  const atSection = new Map<string, Placed[]>();
  const elsewhere: Placed[] = [];
  const put = (m: Map<string, Placed[]>, k: string, v: Placed) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const x of parsed) {
    const first = x.items[0];
    if (first && first.op.op === "add" && first.op.parent_id !== null && sectionIds.has(first.op.parent_id)) put(atSection, first.op.parent_id, x);
    else if (first && first.op.op !== "add" && first.targetId !== null && rowIds.has(first.targetId)) put(underRow, first.targetId, x);
    else elsewhere.push(x);
  }
  return { underRow, atSection, elsewhere };
}

function RowText({ node, onSave }: { node: LiveNode; onSave: (text: string) => void }) {
  const t = useTheme();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(node.text);
  const plain = stripControlAndBidiChars(node.text);
  if (editing) {
    return (
      <TextInput
        testID={`ledger-edit-${node.id}`}
        autoFocus
        multiline
        value={draft}
        onChangeText={setDraft}
        onBlur={() => {
          setEditing(false);
          if (draft.trim() && draft.trim() !== node.text) onSave(draft);
          else setDraft(node.text);
        }}
        accessibilityLabel="Edit this row"
        style={[type.read, { flex: 1, color: t.c.ink1, padding: 0, minHeight: 44 }, web]}
      />
    );
  }
  return (
    <PressableScale testID={`ledger-row-${node.id}`} accessibilityRole="button" accessibilityLabel={`${plain}. By ${node.author === "owner" ? "you" : liveName(node.author)}. Tap to edit`} onPress={() => { setDraft(node.text); setEditing(true); }} visualSize={{ height: 44 }} style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
      <Txt variant="read">{plain}</Txt>
    </PressableScale>
  );
}

export function LedgerScreen({ id }: { id: string }) {
  const t = useTheme();
  const ui = useUi();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const c = useLiveController(id);
  const backend = useSuggestBackend();
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [text, setText] = useState("");
  const view = c.view;
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/playground"));

  const doc = view?.doc ?? null;
  const proposals = view?.proposals ?? [];
  const sections = useMemo(() => (doc ? doc.nodes.filter((n) => n.parentId === null).sort((a, b) => a.order - b.order) : []), [doc]);
  const rowsOf = (sid: string) => (doc ? doc.nodes.filter((n) => n.parentId === sid).sort((a, b) => a.order - b.order) : []);
  const parsed = useMemo(() => (doc ? proposals.map((p) => ({ p, items: proposalItems(p.ops, doc) })) : []), [proposals, doc]);
  const nameOf = useMemo(() => {
    const byId = new Map((doc?.nodes ?? []).map((n) => [n.id, n.text] as const));
    return (id: string | null) => (id === null ? "the top level" : (byId.get(id) ?? "a row that is gone"));
  }, [doc]);
  const placed = useMemo(() => {
    const nodes = doc?.nodes ?? [];
    return placeProposals(parsed, new Set(nodes.filter((n) => n.parentId === null).map((n) => n.id)), new Set(nodes.filter((n) => n.parentId !== null).map((n) => n.id)));
  }, [parsed, doc]);
  const rowCount = doc ? doc.nodes.filter((n) => n.parentId !== null).length : 0;

  if (view === undefined) {
    return (
      <View testID="ledger-loading" style={{ flex: 1, backgroundColor: t.c.ground, paddingTop: insets.top + 60, paddingHorizontal: 20, gap: 10 }}>
        {[100, 92, 60].map((w) => (
          <View key={w} style={{ height: 8, width: `${w}%`, borderRadius: 4, backgroundColor: t.c.s2 }} />
        ))}
      </View>
    );
  }
  if (view === null || !doc) {
    return (
      <View testID="ledger-missing" style={{ flex: 1, backgroundColor: t.c.ground, paddingTop: insets.top + 12, paddingHorizontal: 16, gap: 8 }}>
        <IconButton icon="chevron-left" label="Back" iconSize={24} active onPress={goBack} />
        <Txt variant="bodyStrong">This is not here any more.</Txt>
      </View>
    );
  }

  const room = view.artifact.roomName;
  const roomId = view.artifact.roomId;
  const answer = async (p: Proposal, d: "accept" | "reject") => {
    const ok = await c.resolve(p, d);
    if (ok) haptics.success();
  };
  const answerAll = async (d: "accept" | "reject") => {
    for (const { p } of parsed) await c.resolve(p, d);
    setMore(false);
  };
  const turnOff = async (on: boolean) => {
    if (!backend) return;
    try {
      await backend.setLedger(roomId, on);
      if (!on) {
        ui.toast("The ledger is off. The rows stay here.");
        goBack();
      }
    } catch (e) {
      ui.toast(e instanceof Error && e.message ? e.message : "That did not save. Try again.");
    }
  };
  const submitAdd = async (sid: string) => {
    const v = text.trim();
    if (!v) return;
    const got = await c.add(sid, v);
    if (got) {
      setText("");
      setAdding(null);
      haptics.success();
    }
  };

  return (
    <View testID="ledger" style={{ flex: 1, backgroundColor: t.c.ground }}>
      <ScrollView contentContainerStyle={{ paddingTop: (Platform.OS === "ios" ? 8 : insets.top) + 44 + 20, paddingHorizontal: 20, paddingBottom: insets.bottom + 48, gap: 26 }}>
        <View style={{ gap: 4 }}>
          <Txt accessibilityRole="header" variant="display">
            Ledger
          </Txt>
          <Txt testID="ledger-dateline" variant="callout" tone="ink2">
            {ledgerDateline(room, parsed.length)}
          </Txt>
        </View>
        {sections.map((s) => {
          const rows = rowsOf(s.id);
          const here = placed.atSection.get(s.id) ?? [];
          return (
            <View key={s.id} testID={`ledger-section-${s.id}`} accessibilityLabel={s.text} style={{ gap: 4 }}>
              <Txt accessibilityRole="header" variant="label" weight={600} tone="ink2" style={{ textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 4 }}>
                {stripControlAndBidiChars(s.text)}
              </Txt>
              {rows.length === 0 && here.length === 0 ? (
                <Txt variant="callout" tone="ink3">
                  Nothing here yet.
                </Txt>
              ) : null}
              {rows.map((r) => {
                const under = placed.underRow.get(r.id) ?? [];
                return (
                  <View key={r.id} style={{ gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                      <View style={{ paddingTop: 11 }}>
                        <Mark who={r.textBy ?? r.author} />
                      </View>
                      <RowText node={r} onSave={(v) => void c.reword(r.id, v, r.text)} />
                    </View>
                    {under.map(({ p, items }) => (
                      <ProposalBox key={p.id} p={p} items={items} head={ledgerProposalHead(items[0]!.op, s.text)} explain={false} nameOf={nameOf} busy={c.busy("resolve", p.id)} onAnswer={(d) => void answer(p, d)} />
                    ))}
                  </View>
                );
              })}
              {here.map(({ p, items }) => (
                <ProposalBox key={p.id} p={p} items={items} head={ledgerProposalHead(items[0]!.op, s.text)} explain={false} nameOf={nameOf} busy={c.busy("resolve", p.id)} onAnswer={(d) => void answer(p, d)} />
              ))}
              {adding === s.id ? (
                <TextInput
                  testID={`ledger-add-field-${s.id}`}
                  autoFocus
                  value={text}
                  onChangeText={setText}
                  onSubmitEditing={() => void submitAdd(s.id)}
                  onBlur={() => (text.trim() ? void submitAdd(s.id) : setAdding(null))}
                  placeholder={`Add to ${s.text}`}
                  placeholderTextColor={t.c.ink4}
                  returnKeyType="done"
                  accessibilityLabel={`Add to ${s.text}`}
                  style={[type.read, { color: t.c.ink1, minHeight: 44, paddingVertical: 8 }, web]}
                />
              ) : (
                <TextButton testID={`ledger-add-${s.id}`} quiet label={`Add to ${s.text}`} onPress={() => { setText(""); setAdding(s.id); }} style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }} />
              )}
            </View>
          );
        })}
        {placed.elsewhere.length ? (
          <View testID="ledger-elsewhere" style={{ gap: 4 }}>
            <Txt accessibilityRole="header" variant="label" weight={600} tone="ink2" style={{ textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 4 }}>
              Elsewhere in the ledger
            </Txt>
            {placed.elsewhere.map(({ p, items }) => (
              <ProposalBox key={p.id} p={p} items={items} head={items[0] && items[0].targetId !== null && sections.some((x) => x.id === items[0]!.targetId) ? "would change a section head" : "proposes a change"} explain nameOf={nameOf} busy={c.busy("resolve", p.id)} onAnswer={(d) => void answer(p, d)} />
            ))}
          </View>
        ) : null}
      </ScrollView>
      <Bar edge="top" style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: Platform.OS === "ios" ? 8 : insets.top }}>
        <View style={{ height: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 2 }}>
          <IconButton icon="chevron-left" label="Back" iconSize={24} active onPress={goBack} />
          <Txt variant="headline" numberOfLines={1} style={{ flex: 1, paddingLeft: 6 }}>
            Ledger
          </Txt>
          <PressableScale testID="ledger-more" accessibilityRole="button" accessibilityLabel={parsed.length ? `More. ${waitingWords(parsed.length)}` : "More"} onPress={() => setMore(true)} visualSize={{ width: 44, height: 44 }} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Icon name="more" size={20} color={t.c.ink2} />
          </PressableScale>
        </View>
      </Bar>
      {more ? (
        <TaskOverlay testID="ledger-more-sheet" title="Ledger" subtitle={`Kept for ${room}`} onClose={() => setMore(false)}>
          <View style={{ paddingHorizontal: 16, gap: 16, paddingBottom: 8 }}>
            <Txt testID="ledger-waiting" variant="callout" tone="ink2">
              {parsed.length ? waitingWords(parsed.length) : "Nothing is waiting for you."}
            </Txt>
            {parsed.length > 1 ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Button testID="ledger-accept-all" kind="primary" label={`Accept all ${parsed.length}`} onPress={() => void answerAll("accept")} />
                <Button testID="ledger-reject-all" label="Reject all" onPress={() => void answerAll("reject")} />
              </View>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
              <Txt variant="body" style={{ flex: 1 }}>
                Agents read the ledger
              </Txt>
              <Switch testID="ledger-switch" accessibilityLabel="Agents read the ledger" value onValueChange={(on) => void turnOff(on)} trackColor={{ true: t.c.ink1, false: t.c.s2 }} thumbColor={t.isDark ? t.c.ground : undefined} ios_backgroundColor={t.c.s2} />
            </View>
            <Txt testID="ledger-switch-line" variant="caption" tone="ink2">
              {ledgerSwitchLine(true, room, rowCount)}
            </Txt>
          </View>
        </TaskOverlay>
      ) : null}
    </View>
  );
}
