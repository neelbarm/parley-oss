// Ownership: The overlays of a live object on iPhone and web: the Loose tray (a solid
// sheet that carries a sentence), "Move under…", "Move to…" and "Re-attach under" as radio lists over one primary button that names the choice, the
// proposals' review with per-item picks sent as ONE write, Changes (a row per version; a request is a row too), the version stepper with
// Back to now and Restore this, and the question field of "Ask about it". Agent text is plain text everywhere here.
import { liveName, type LiveAgentOp, type LiveNode } from "@parley/core";
import { useEffect, useMemo, useState } from "react";
import { TextInput, View } from "react-native";
import { applyPick, placesFor, nodeById, type Place } from "../../live/model";
import { pastDateline, proposalItems, type ProposalItem } from "../../live/words";
import type { LiveController } from "../../live/useLiveController";
import type { LiveChangeRow, LiveProposalRow } from "../../data/live/types";
import { formatShortTime } from "../../lib/format";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, type } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { TaskOverlay as Overlay } from "../tasks/TaskOverlay";
import { Button, IconButton, TextButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { hueFor } from "../../theme/theme";
import { Mark, NewLine, UndoSentence } from "./LiveParts";
import { Avatar } from "../ui/Avatar";

// ---------------------------------------------------------------------------------------------- Loose

/** The tray of an agent's adds whose parent the owner removed: kept, not dropped. A solid sheet, never glass. */
export function LooseTray({ c, onReattach, bare = false }: { c: LiveController; onReattach: (nodeId: string) => void; /** Inside the Loose sheet: no card and no head (the sheet has them). */ bare?: boolean }) {
  const t = useTheme();
  const view = c.view!;
  if (c.readOnly || view.doc.loose.length === 0) return null;
  const byId = new Map(view.doc.nodes.map((n) => [n.id, n]));
  const items = view.doc.loose.map((l) => byId.get(l.nodeId)).filter((n): n is LiveNode => Boolean(n));
  const unseen = new Set(view.doc.unseen);
  const ids = items.map((n) => n.id);
  const many = items.length >= 2;
  return (
    <View testID="loose-tray" accessibilityRole="summary" style={bare ? { gap: 10, paddingHorizontal: 8, paddingBottom: 8 } : { marginHorizontal: 16, marginTop: 12, backgroundColor: t.c.s1, borderRadius: radius.sheet, borderWidth: 1, borderColor: t.c.hairline, padding: 14, gap: 10 }}>
      {bare ? null : (
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Txt variant="label" tone="ink2" weight={600} accessibilityRole="header">
            LOOSE
          </Txt>
          <Txt variant="caption" tone="ink3" tabularNums>
            {items.length}
          </Txt>
        </View>
      )}
      {view.looseSentences.map((s) => (
        <Txt key={s} variant="callout" tone="ink2">
          {s}
        </Txt>
      ))}
      {items.map((n) => (
        <View key={n.id} testID={`loose-${n.text}`} style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: t.c.hairline, gap: 6 }}>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingLeft: unseen.has(n.id) ? 10 : 0 }}>
            {unseen.has(n.id) ? <NewLine author={n.author} /> : null}
            <View style={{ paddingTop: 7 }}>
              <Mark author={n.author} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt variant="body">{n.text}</Txt>
              {unseen.has(n.id) ? (
                <Txt variant="caption" tone="ink3">
                  New.
                </Txt>
              ) : null}
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 16, paddingLeft: 17 }}>
            <TextButton testID={`reattach-${n.text}`} label="Re-attach" accessibilityLabel={`Re-attach ${n.text}`} onPress={() => onReattach(n.id)} />
            <TextButton testID={`discard-${n.text}`} quiet label="Discard" accessibilityLabel={`Discard ${n.text}`} disabled={c.busy("discard", n.id) || c.busy("discard", "all")} onPress={() => void c.discard([n.id])} />
          </View>
        </View>
      ))}
      {many ? (
        <TextButton testID="discard-all" quiet label={items.length === 2 ? "Discard both" : `Discard all ${items.length}`} disabled={c.busy("discard", ids.join(",")) || c.busy("discard", "all")} onPress={() => void c.discard(undefined)} />
      ) : null}
    </View>
  );
}

/**
 * Loose on the drawn map: one line above the map ("2 loose", the authors' marks, Review) so the tree keeps the screen. Review opens the
 * same tray as a sheet. The Outline keeps the tray inline (13.3).
 */
export function LooseBar({ c, onOpen }: { c: LiveController; onOpen: () => void }) {
  const t = useTheme();
  const view = c.view!;
  const byId = new Map(view.doc.nodes.map((n) => [n.id, n]));
  const items = view.doc.loose.map((l) => byId.get(l.nodeId)).filter((n): n is LiveNode => Boolean(n));
  if (c.readOnly || items.length === 0) return null;
  const authors = [...new Set(items.map((n) => n.author))];
  return (
    <PressableScale
      testID="loose-bar"
      accessibilityRole="button"
      accessibilityLabel={`${items.length} loose. ${view.looseSentences.join(" ")} Review`}
      onPress={onOpen}
      visualSize={{ height: 44 }}
      style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}
    >
      <View style={{ flexDirection: "row", gap: 3 }}>
        {authors.map((a) => (
          <Dot key={a} color={hueFor(t, a)} px={6} />
        ))}
      </View>
      <Txt variant="label" tone="ink2" tabularNums style={{ flex: 1 }} numberOfLines={1}>
        {`${items.length} loose`}
      </Txt>
      <Txt variant="labelStrong">Review</Txt>
    </PressableScale>
  );
}

/** The Loose tray as a sheet, from the drawn map's one-line bar. It closes itself when the last item is re-attached or discarded. */
export function LooseSheet({ c, onClose, onReattach }: { c: LiveController; onClose: () => void; onReattach: (nodeId: string) => void }) {
  const view = c.view!;
  const count = view.doc.loose.length;
  useEffect(() => {
    if (count === 0 || c.readOnly) onClose();
  }, [count, c.readOnly, onClose]);
  return (
    <Overlay testID="loose-sheet" title={`Loose ${count}`} onClose={onClose}>
      <LooseTray c={c} onReattach={onReattach} bare />
      {/* "Discarded. Undo" lives in the screen behind this sheet's scrim: shown here too while the sheet is open. */}
      {c.undo ? <UndoSentence text={c.undo.text} busy={c.busy("undo")} onUndo={() => void c.doUndo(c.undo!)} onGone={() => c.setUndo(null)} /> : null}
    </Overlay>
  );
}

// ---------------------------------------------------------------------------------------------- places

export type PickerSpec =
  | { kind: "reattach"; ids: string[] }
  | { kind: "move-under"; id: string }
  | { kind: "move-to"; id: string };

/**
 * "Re-attach under", "Move under" and "Move to": a radio list of places with child counts, and one primary button that names the choice.
 * A card or a row also picks Top or Bottom of where it goes.
 */
export function PlacePicker({ c, spec, onClose }: { c: LiveController; spec: PickerSpec; onClose: () => void }) {
  const t = useTheme();
  const doc = c.doc!;
  const moving = spec.kind === "reattach" ? undefined : spec.id;
  const places: Place[] = useMemo(() => {
    const all = placesFor(doc, moving);
    if (spec.kind === "move-to") {
      const node = nodeById(doc, spec.id);
      // A card moves between columns; a row between sections (and out to the top of the list).
      return all.filter((p) => (doc.kind === "board" ? p.id !== null : true) && p.id !== (node?.parentId ?? "§"));
    }
    return all;
  }, [doc, moving, spec]);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [where, setWhere] = useState<"bottom" | "top">("bottom");
  const place = places.find((p) => p.id === picked);
  const title = spec.kind === "reattach" ? "Re-attach under" : spec.kind === "move-under" ? "Move under" : "Move to";
  const label = place ? `${spec.kind === "reattach" ? "Re-attach under" : spec.kind === "move-under" ? "Move under" : "Move to"} ${place.id === null ? "the top level" : place.label}` : title;
  const busy = c.busy("reattach") || c.busy("move");
  const confirm = async () => {
    if (!place) return;
    onClose();
    if (spec.kind === "reattach") await c.reattach(spec.ids, place.id);
    else if (spec.kind === "move-under") await c.move({ op: "move", id: spec.id, parent_id: place.id });
    else await c.move({ op: "move", id: spec.id, parent_id: place.id, ...(where === "top" ? { after_id: null } : {}) });
  };
  return (
    <Overlay testID="place-picker" title={title} onClose={onClose}>
      <View accessibilityRole="radiogroup">
        {places.map((p) => {
          const on = picked === p.id;
          return (
            <PressableScale key={p.id ?? "top"} testID={`place-${p.label}`} accessibilityRole="radio" accessibilityLabel={`${p.label}, ${p.childCount} inside`} accessibilityState={{ checked: on }} onPress={() => setPicked(p.id)} visualSize={{ height: 48 }} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: Math.max(0, p.depth - 1) * 18, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: on ? t.c.ink1 : t.c.line2, alignItems: "center", justifyContent: "center" }}>{on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.c.ink1 }} /> : null}</View>
              <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}>
                {p.label}
              </Txt>
              <Txt variant="caption" tone="ink3" tabularNums>
                {p.childCount}
              </Txt>
            </PressableScale>
          );
        })}
        {places.length === 0 ? (
          <Txt variant="callout" tone="ink3" style={{ paddingVertical: 12 }}>
            There is nowhere else for it to go.
          </Txt>
        ) : null}
      </View>
      {spec.kind === "move-to" ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["top", "bottom"] as const).map((w) => (
            <PressableScale key={w} testID={`where-${w}`} accessibilityRole="radio" accessibilityState={{ checked: where === w }} accessibilityLabel={w === "top" ? "At the top" : "At the bottom"} onPress={() => setWhere(w)} visualSize={{ height: 36 }} style={{ height: 36, paddingHorizontal: 14, borderRadius: radius.small, justifyContent: "center", backgroundColor: where === w ? t.c.s2 : "transparent", borderWidth: 1, borderColor: where === w ? t.c.hairline : "transparent" }}>
              <Txt variant="label" tone={where === w ? "ink1" : "ink3"}>
                {w === "top" ? "At the top" : "At the bottom"}
              </Txt>
            </PressableScale>
          ))}
        </View>
      ) : null}
      <Button testID="place-confirm" kind="primary" align="stretch" label={label} disabled={!place || busy} onPress={() => void confirm()} />
    </Overlay>
  );
}

// ---------------------------------------------------------------------------------------------- proposals

type Pick = { accepted: ReadonlySet<number>; rejected: ReadonlySet<number> };

function ProposalCard({ c, p, ops, items, onDone }: { c: LiveController; p: LiveProposalRow; ops: LiveAgentOp[]; items: ProposalItem[]; onDone: () => void }) {
  const t = useTheme();
  const [pick, setPick] = useState<Pick>({ accepted: new Set(), rejected: new Set() });
  const head = c.head?.version ?? 0;
  const left = items.length - pick.accepted.size - pick.rejected.size;
  const busy = c.busy("resolve", p.id);
  const toggleAccept = (i: number) =>
    setPick((cur) => {
      const accepted = applyPick(ops, cur.accepted, i, !cur.accepted.has(i));
      const rejected = new Set(cur.rejected);
      rejected.delete(i);
      return { accepted, rejected };
    });
  // Leaving an add out leaves what is under it out too (core's `excludedTempIds`); those are undecided, not rejected: nothing the owner did not choose is recorded as chosen.
  const toggleReject = (i: number) =>
    setPick((cur) => {
      const accepted = applyPick(ops, cur.accepted, i, false);
      const rejected = new Set(cur.rejected);
      if (rejected.has(i)) rejected.delete(i);
      else rejected.add(i);
      return { accepted, rejected };
    });
  const write = async () => {
    const r = await c.resolve(p, "accept", [...pick.accepted].sort((a, b) => a - b));
    if (r) onDone();
  };
  return (
    <View testID={`proposal-${p.author}`} style={{ borderWidth: 1, borderStyle: "dashed", borderColor: t.c.ink4, borderRadius: radius.card, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar handle={p.author} px={18} />
        <Txt variant="labelStrong">{liveName(p.author)} suggests</Txt>
        <Txt variant="caption" tone="ink3" style={{ marginLeft: "auto" }}>
          {items.length === 1 ? "1 change" : `${items.length} changes`}
        </Txt>
      </View>
      {p.note ? (
        <Txt variant="callout" tone="ink2">
          {p.note}
        </Txt>
      ) : null}
      {items.length === 0 ? (
        <Txt variant="callout" tone="ink3">
          The proposal could not be read. Reject it, or ask again.
        </Txt>
      ) : null}
      {items.map((it) => {
        const a = pick.accepted.has(it.index);
        const r = pick.rejected.has(it.index);
        return (
          <View key={it.index} testID={`item-${it.index}`} accessible accessibilityLabel={`Suggestion ${it.index + 1} of ${items.length} from ${liveName(p.author)}. ${it.line}. ${a ? "Accepted" : r ? "Rejected" : "Not decided"}`} style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: t.c.hairline }}>
            <Txt variant="body" style={r ? { textDecorationLine: "line-through" } : undefined}>
              {it.line}
            </Txt>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <PressableScale testID={`item-accept-${it.index}`} accessibilityRole="checkbox" accessibilityLabel={`Accept: ${it.line}`} accessibilityState={{ checked: a }} onPress={() => toggleAccept(it.index)} visualSize={{ height: 32 }} style={{ height: 32, paddingHorizontal: 14, borderRadius: radius.small, justifyContent: "center", backgroundColor: a ? t.c.primary : t.c.s3 }}>
                <Txt variant="labelStrong" color={a ? t.c.onPrimary : t.c.ink1}>
                  {a ? "Accepted" : "Accept"}
                </Txt>
              </PressableScale>
              <PressableScale testID={`item-reject-${it.index}`} accessibilityRole="checkbox" accessibilityLabel={`Reject: ${it.line}`} accessibilityState={{ checked: r }} onPress={() => toggleReject(it.index)} visualSize={{ height: 32 }} style={{ height: 32, paddingHorizontal: 14, borderRadius: radius.small, justifyContent: "center", backgroundColor: r ? t.c.s2 : t.c.s3, borderWidth: r ? 1 : 0, borderColor: t.c.line2 }}>
                <Txt variant="labelStrong" tone={r ? "ink2" : "ink1"}>
                  {r ? "Rejected" : "Reject"}
                </Txt>
              </PressableScale>
            </View>
          </View>
        );
      })}
      {items.length > 1 ? (
        <Txt testID="picks-sentence" variant="caption" tone="ink3">
          {pick.accepted.size} accepted, {pick.rejected.size} rejected{left > 0 ? `. ${left} left open: they are left out.` : "."}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Button testID="write-version" small kind="primary" label={`Write version ${head + 1}`} disabled={busy || pick.accepted.size === 0} onPress={() => void write()} />
        <Button testID="accept-all" small label="Accept all" disabled={busy || items.length === 0} onPress={async () => { if (await c.resolve(p, "accept")) onDone(); }} />
        <TextButton testID="reject-all" quiet label="Reject all" disabled={busy} onPress={async () => { if (await c.resolve(p, "reject")) onDone(); }} />
      </View>
    </View>
  );
}

/** Proposals that are more than one change (or not about a row on the page): per-item picks held here, one write. */
export function ProposalReview({ c, proposals, onClose }: { c: LiveController; proposals: LiveProposalRow[]; onClose: () => void }) {
  const doc = c.head!;
  return (
    <Overlay testID="proposal-review" title="Suggestions" subtitle="Nothing changes until you answer." onClose={onClose}>
      {proposals.length === 0 ? (
        <Txt variant="callout" tone="ink3">
          Nothing is waiting for you.
        </Txt>
      ) : null}
      {proposals.map((p) => {
        const items = proposalItems(p.ops, doc);
        const ops = items.map((it) => it.op);
        return <ProposalCard key={p.id} c={c} p={p} ops={ops} items={items} onDone={() => (proposals.length <= 1 ? onClose() : undefined)} />;
      })}
    </Overlay>
  );
}

// ---------------------------------------------------------------------------------------------- Changes

function ChangeRow({ row, current, viewing, onOpen }: { row: LiveChangeRow; current: boolean; viewing: boolean; onOpen?: () => void }) {
  const t = useTheme();
  const old = !row.hasOps;
  const body = (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: 8, borderRadius: radius.small, backgroundColor: viewing ? t.c.selected : "transparent" }}>
      <View style={{ paddingTop: 7, width: 8 }}>
        {row.author === "owner" ? <View style={{ width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderColor: t.c.ink2 }} /> : <Dot color={hueFor(t, row.author)} px={7} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="body" tone={old || (!viewing && !current) ? "ink2" : "ink1"}>
          {row.summary}
        </Txt>
        <Txt variant="caption" tone="ink3" tabularNums>
          {formatShortTime(row.createdAt)}, version {row.version}
          {current ? ", now" : ""}
        </Txt>
      </View>
    </View>
  );
  if (old || !onOpen) return <View accessible accessibilityLabel={`Version ${row.version}. ${row.summary}. Older than the versions kept.`}>{body}</View>;
  return (
    <PressableScale testID={`change-${row.version}`} accessibilityRole="button" accessibilityLabel={`Version ${row.version}. ${row.summary}`} accessibilityState={{ selected: viewing }} onPress={onOpen} pressedStyle={{ backgroundColor: t.c.pressed }} visualSize={{ height: 56 }}>
      {body}
    </PressableScale>
  );
}

/** One row per version, newest first; the one in view sits on the well. Waiting proposals and requests are here too. */
export function ChangesSheet({ c, onClose, onReview }: { c: LiveController; onClose: () => void; onReview: () => void }) {
  const t = useTheme();
  const view = c.view!;
  const rows = [...view.changes].sort((a, b) => b.version - a.version);
  const open = c.requests.filter((r) => r.status === "open");
  const nodeText = (id: string | null) => (id ? nodeById(view.doc, id)?.text ?? null : null);
  return (
    <Overlay testID="changes-sheet" title="Changes" subtitle={c.readOnly ? `You are reading version ${c.pastVersion}. Nothing here can be changed until you go back to now.` : undefined} onClose={onClose}>
      {c.readOnly ? null : view.proposals.length > 0 ? (
        <PressableScale testID="changes-review" accessibilityRole="button" accessibilityLabel={`${view.proposals.length} suggestions waiting. Review`} onPress={onReview} visualSize={{ height: 48 }} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
          <View style={{ flexDirection: "row", gap: 3 }}>
            {view.proposals.map((p) => (
              <Dot key={p.id} color={hueFor(t, p.author)} px={7} />
            ))}
          </View>
          <Txt variant="body" style={{ flex: 1 }}>
            {view.proposals.length === 1 ? "1 suggestion waits for you" : `${view.proposals.length} suggestions wait for you`}
          </Txt>
          <Icon name="chevron-right" size={16} color={t.c.ink3} />
        </PressableScale>
      ) : null}
      {c.readOnly
        ? null
        : open.map((r) => (
            <View key={r.requestId} testID="change-request" style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10, paddingHorizontal: 8 }}>
              <View style={{ paddingTop: 2, width: 18 }}>
                <Avatar handle={r.target} px={18} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="body" tone="ink2">
                  You asked {liveName(r.target as never)} to {r.kind === "critique" ? "critique" : "expand"} {nodeText(r.nodeId) ?? "this"}.
                </Txt>
                <Txt variant="caption" tone="ink3">
                  {formatShortTime(r.createdAt)}, waiting for {liveName(r.target as never)}
                </Txt>
              </View>
            </View>
          ))}
      {rows.map((row, i) => (
        <ChangeRow key={row.version} row={row} current={i === 0} viewing={(c.pastVersion ?? view.artifact.currentVersion) === row.version} onOpen={() => { void c.enterPast(row.version).then(onClose); }} />
      ))}
    </Overlay>
  );
}

// ---------------------------------------------------------------------------------------------- the past

/** In the past: Back to now and Restore this in the one capsule slot, the dateline, and the stepper in the dock's place. */
export function PastBar({ c }: { c: LiveController }) {
  const t = useTheme();
  const past = c.past;
  const head = c.head!.version;
  return (
    <View testID="past-bar" style={{ borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 16 }}>
        <Txt testID="past-dateline" variant="callout" tone="ink2" style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {past ? pastDateline(past.author as never, past.at) : "Reading the past"}
        </Txt>
        <TextButton testID="back-to-now" label="Back to now" onPress={c.backToNow} />
        <TextButton testID="restore-this" label="Restore this" disabled={!past || c.busy("restore", String(c.pastVersion))} onPress={() => c.pastVersion !== null && void c.restore(c.pastVersion)} />
      </View>
      <Txt variant="caption" tone="ink3" style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        Version {c.pastVersion} of {head}. Read-only.
      </Txt>
    </View>
  );
}

export function VersionDock({ c, onChanges }: { c: LiveController; onChanges: () => void }) {
  const t = useTheme();
  const head = c.head!.version;
  const v = c.pastVersion ?? head;
  const author = c.past?.author;
  return (
    <View testID="version-dock" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
      <IconButton testID="open-changes" icon="history" label="Changes" onPress={onChanges} />
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 44, borderRadius: radius.button, borderWidth: 1, borderColor: t.c.line2, paddingHorizontal: 4 }}>
        <IconButton testID="version-back" icon="chevron-left" label="Earlier version" disabled={v <= c.oldest} onPress={() => void c.enterPast(v - 1)} />
        <View accessible accessibilityRole="adjustable" accessibilityLabel={`Version ${v} of ${head}${author ? `, by ${author === "owner" ? "you" : liveName(author as never)}` : ""}`} accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={(e) => void c.enterPast(e.nativeEvent.actionName === "increment" ? v + 1 : v - 1)}>
          <Txt variant="callout" tabularNums>
            Version <Txt variant="callout" weight={600} tabularNums>{v}</Txt> of {head}
          </Txt>
        </View>
        <IconButton testID="version-forward" icon="chevron-right" label="Later version" disabled={v >= head} onPress={() => void c.enterPast(v + 1)} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Ask about it

export function AskField({ c, nodeId, onClose }: { c: LiveController; nodeId: string | null; onClose: () => void }) {
  const t = useTheme();
  const [text, setText] = useState("");
  const node = nodeId ? nodeById(c.head!, nodeId) : undefined;
  const busy = c.busy("about", `${nodeId ?? ""}|${text}`);
  return (
    <Overlay testID="ask-about" title="Ask about it" subtitle={node ? "It goes to this room, about this thought. Agents answer by adding under it." : "It goes to this room, about this object."} onClose={onClose}>
      <TextInput
        testID="ask-field"
        autoFocus
        multiline
        value={text}
        onChangeText={setText}
        placeholder="What do you want to know?"
        placeholderTextColor={t.c.ink3}
        accessibilityLabel="Your question"
        selectionColor={t.c.selection}
        keyboardAppearance={t.isDark ? "dark" : "light"}
        style={{ ...type.body, color: t.c.ink1, minHeight: 88, padding: 12, textAlignVertical: "top", borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, backgroundColor: t.c.s1 }}
      />
      <Button
        testID="ask-send"
        kind="primary"
        align="stretch"
        label="Ask in the room"
        busy={busy}
        disabled={text.trim().length === 0}
        onPress={async () => {
          const r = await c.askAbout(nodeId, text);
          if (r.ok) onClose();
        }}
      />
    </Overlay>
  );
}

