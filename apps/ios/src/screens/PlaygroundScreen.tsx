// Ownership: Playground — the shelf as a ruled list, newest first: a title with Search and New, one
// row of kind segments, a compact filter row (an agent's work by its dot, one room well) and rows of a 72 x 48 miniature, the
// title, the kind with the author's dot, and the time. An object opens in its own room (that room becomes current, then the
// viewer is pushed). "On the table" and maps/boards wait for later milestones.
import { COPY, PARTICIPANT_DEFAULTS, type ParticipantHandle } from "@parley/core";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TextInput, View } from "react-native";
import { EmptyState } from "../components/places/EmptyState";
import { PlacePage, RoundButton } from "../components/places/PlacePage";
import { OnTheTable } from "../components/places/OnTheTable";
import { ShelfRow } from "../components/places/ShelfRow";
import { TaskShelfRow } from "../components/places/TaskShelfRow";
import { useLiveEnabled } from "../data/live/LiveContext";
import { useTodayBriefId } from "../data/todayData";
import { useTaskList, useTasksEnabled } from "../data/tasks/TasksContext";
import { newTaskHref, taskHref } from "../room/taskHref";
import { AppMenu } from "../components/ui/AppMenu";
import { Dot } from "../components/ui/Dot";
import { PressableScale } from "../components/ui/PressableScale";
import { Segments } from "../components/ui/Segment";
import { TextButton } from "../components/ui/Buttons";
import { Txt } from "../components/ui/Txt";
import { Icon } from "../components/icons/Icon";
import { useShelf } from "../data/placesData";
import { useRooms } from "../data/RoomsContext";
import { roomStamp, applyShelfFilter, KIND_SEGMENTS, NO_FILTER, type KindSegment, type ShelfFilter, type ShelfItem } from "../places/shelf";
import { haptics } from "../lib/haptics";
import { useTheme } from "../theme/ThemeProvider";
import { hueFor, radius, type } from "../theme/theme";
import { fontFamily } from "../theme/fonts";
import { useAskInMain } from "./TodayScreen";

const AGENTS: readonly ParticipantHandle[] = ["muse", "instinct", "duet", "dots", "host"];

/** An agent's work, filtered by its dot: 28 px circles with the 7 px dot; the chosen one sits on `state.selected`. */
function AgentFilter({ agent, onPick }: { agent: ParticipantHandle | null; onPick: (a: ParticipantHandle | null) => void }) {
  const t = useTheme();
  return (
    <View testID="key-filter" style={{ flexDirection: "row", alignItems: "center", gap: 2, marginLeft: -6 }}>
      {AGENTS.map((k) => (
        <PressableScale
          key={k}
          testID={`filter-${k}`}
          accessibilityRole="button"
          accessibilityLabel={`${PARTICIPANT_DEFAULTS[k].displayName}'s work`}
          accessibilityState={{ selected: agent === k }}
          onPress={() => {
            haptics.selection();
            onPick(agent === k ? null : k);
          }}
          visualSize={{ width: 32, height: 32 }}
          style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: agent === k ? t.c.selected : "transparent", opacity: agent === null || agent === k ? 1 : 0.4 }}
        >
          <Dot color={hueFor(t, k)} />
        </PressableScale>
      ))}
    </View>
  );
}

export function PlaygroundScreen() {
  const t = useTheme();
  const router = useRouter();
  const shelfRaw = useShelf();
  // Today's brief is not something made: it leaves the shelf and the table by its id (the list's title test is only the fallback).
  const briefId = useTodayBriefId();
  const shelf = useMemo(() => (briefId ? { ...shelfRaw, items: shelfRaw.items.filter((i) => i.id !== briefId) } : shelfRaw), [shelfRaw, briefId]);
  const { rooms, actions } = useRooms();
  const ask = useAskInMain();
  const [filter, setFilter] = useState<ShelfFilter>(NO_FILTER);
  const tasksOn = useTasksEnabled();
  const liveOn = useLiveEnabled();
  const taskItems = useTaskList(null);
  // The segment is there while tasks are on, and while any task exists when they are off (the owner can still open, stop and read it).
  const showTasks = tasksOn || (taskItems?.length ?? 0) > 0;
  const params = useLocalSearchParams<{ find?: string }>();
  const [finding, setFinding] = useState(params.find === "1");
  // "Find in Playground" from a room arrives while this tab is already mounted: the param opens the search then too.
  useEffect(() => {
    if (params.find === "1") setFinding(true);
  }, [params.find]);
  const [q, setQ] = useState("");
  const sig = rooms.rooms.map((r) => `${r.id}:${roomStamp(r)}`).join("|");
  const { ensure } = shelf;
  useFocusEffect(useCallback(() => ensure(), [ensure, sig]));

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return applyShelfFilter(shelf.items, filter).filter((i) => !needle || i.title.toLowerCase().includes(needle));
  }, [shelf.items, filter, q]);
  const roomName = rooms.rooms.find((r) => r.id === filter.roomId)?.name ?? null;
  const open = (item: ShelfItem) => {
    haptics.selection();
    actions.open(item.roomId);
    // A map, board or list has its own screen.
    if (item.kind === "map" || item.kind === "board" || item.kind === "list") router.push({ pathname: "/live/[id]", params: { id: item.id, room: item.roomId } } as never);
    else router.push({ pathname: "/artifact/[id]", params: { id: item.id, room: item.roomId } });
  };
  // A task is something made here too: with tasks but no documents the page is not empty.
  const empty = shelf.status === "ready" && shelf.items.length === 0 && (taskItems?.length ?? 0) === 0;
  const filtered = filter.segment !== "all" || filter.agent !== null || filter.roomId !== null || q.trim() !== "";
  return (
    <PlacePage
      testID="place-playground"
      title="Playground"
      onRefresh={shelf.refresh}
      right={
        <>
          <RoundButton icon="search" label="Find in Playground" onPress={() => setFinding((f) => !f)} />
          <AppMenu
            accessibilityLabel="Start something"
            items={[
              // Labs: while maps, boards and lists are off there is no way to make one (the ones that exist still open).
              ...(liveOn
                ? [
                    { id: "map", title: "Map…", icon: "map" as const },
                    { id: "board", title: "Board…", icon: "board" as const },
                    { id: "list", title: "List…", icon: "list" as const },
                  ]
                : []),
              { id: "doc", title: "Document…", icon: "file-text" },
              ...(tasksOn ? [{ id: "task", title: "New task…", icon: "task" as const }] : []),
            ]}
            onSelect={(id) => (id === "doc" ? ask("/make ") : id === "task" ? router.push(newTaskHref()) : id === "map" || id === "board" || id === "list" ? router.push({ pathname: "/new-live", params: { kind: id } } as never) : undefined)}
          >
            <View style={{ width: 36, height: 36, borderRadius: radius.small, alignItems: "center", justifyContent: "center", backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline }}>
              <Icon name="plus" size={20} color={t.c.ink2} />
            </View>
          </AppMenu>
        </>
      }
    >
      {empty ? (
        <EmptyState testID="empty-playground" title={COPY.places.empty.playground.title} sentence={COPY.places.empty.playground.sentence} action={COPY.places.empty.playground.action} onAction={() => ask("@Muse Start a mini-project in the Playground.")} />
      ) : (
        <View style={{ marginTop: 12, gap: 4 }}>
          {finding ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 36, paddingHorizontal: 10, borderRadius: radius.button, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline, marginBottom: 8 }}>
              <Icon name="search" size={18} color={t.c.ink3} />
              <TextInput
                testID="shelf-find"
                autoFocus
                value={q}
                onChangeText={setQ}
                placeholder="Search titles"
                placeholderTextColor={t.c.ink3}
                accessibilityLabel="Search what the rooms have made"
                selectionColor={t.c.selection}
                style={{ flex: 1, color: t.c.ink1, fontFamily: fontFamily("sans", 400), fontSize: type.body.fontSize, outlineStyle: "none" } as object}
              />
            </View>
          ) : null}
          {filter.segment === "all" && !filter.roomId && !q.trim() ? <OnTheTable items={shelf.items} agent={filter.agent} onOpen={open} /> : null}
          <View style={{ marginHorizontal: -4 }}>
            <Segments
              items={[
                ...KIND_SEGMENTS.slice(0, 1).map((s) => ({ key: s.id as KindSegment, label: s.label })),
                ...(showTasks ? [{ key: "tasks" as KindSegment, label: "Tasks" }] : []),
                ...KIND_SEGMENTS.slice(1).map((s) => ({ key: s.id as KindSegment, label: s.label })),
              ]}
              value={filter.segment}
              onChange={(segment) => setFilter((f) => ({ ...f, segment }))}
            />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
            <AgentFilter agent={filter.agent} onPick={(agent) => setFilter((f) => ({ ...f, agent }))} />
            <AppMenu
              accessibilityLabel="Room"
              title="Room"
              items={[{ id: "any", title: "Any room", checked: filter.roomId === null }, ...rooms.rooms.map((r) => ({ id: r.id, title: r.name, checked: filter.roomId === r.id }))]}
              onSelect={(id) => setFilter((f) => ({ ...f, roomId: id === "any" ? null : id }))}
            >
              <View style={{ height: 32, paddingLeft: 10, paddingRight: 8, borderRadius: radius.button, borderWidth: 1, borderColor: t.c.line2, flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Txt variant="callout" weight={500}>
                  {roomName ?? "Any room"}
                </Txt>
                <Icon name="chevrons-up-down" size={14} color={t.c.ink3} />
              </View>
            </AppMenu>
          </View>
          {filter.agent ? (
            <View accessibilityLiveRegion="polite" style={{ gap: 2, marginTop: 2 }}>
              <Txt testID="key-dateline" variant="callout" tone="ink2">{`what ${PARTICIPANT_DEFAULTS[filter.agent].displayName} has made or changed`}</Txt>
              <Txt testID="key-count" variant="caption" tone="ink3">{`${shown.length} of ${shelf.items.length} have ${PARTICIPANT_DEFAULTS[filter.agent].displayName}'s hand in them`}</Txt>
            </View>
          ) : null}
          {filter.segment === "tasks" && showTasks ? (
            <View testID="task-shelf" accessibilityRole="list" style={{ marginTop: 2, gap: 6 }}>
              {(taskItems ?? [])
                .filter((i) => (!filter.roomId || i.roomId === filter.roomId) && (!q.trim() || i.title.toLowerCase().includes(q.trim().toLowerCase())))
                .map((item, i, all) => (
                  <TaskShelfRow
                    key={item.id}
                    item={item}
                    last={i === all.length - 1}
                    roomName={rooms.rooms.find((r) => r.id === item.roomId)?.name ?? "a room"}
                    onOpen={(it) => {
                      haptics.selection();
                      actions.open(it.roomId);
                      router.push(taskHref(it.id));
                    }}
                  />
                ))}
              {taskItems !== undefined && taskItems.length === 0 ? (
                <Txt variant="callout" tone="ink3" style={{ paddingTop: 6 }}>
                  {tasksOn ? "No tasks yet. Start one from the + beside a room's message field." : "No tasks yet."}
                </Txt>
              ) : null}
            </View>
          ) : shelf.status === "ready" ? (
            <View style={{ gap: 6 }}>
              <View testID="shelf" accessibilityRole="list" style={{ marginTop: 2 }}>
                {shown.map((item, i) => (
                  <ShelfRow key={item.key} item={item} last={i === shown.length - 1} onOpen={open} />
                ))}
              </View>
              {shown.length === 0 && filtered ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 6 }}>
                  <Txt variant="callout" tone="ink3">
                    Nothing here for these filters.
                  </Txt>
                  <TextButton label="Show everything" accessibilityLabel="Show everything" onPress={() => { setFilter(NO_FILTER); setQ(""); }} />
                </View>
              ) : null}
              {shelf.hasMore ? <TextButton testID="shelf-more" label="Show older" onPress={() => shelf.more?.()} style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }} /> : null}
              {shelf.failedRooms > 0 ? (
                <Txt variant="caption" tone="ink3">
                  {shelf.failedRooms === 1 ? "One room didn't load. Pull down to try again." : `${shelf.failedRooms} rooms didn't load. Pull down to try again.`}
                </Txt>
              ) : null}
            </View>
          ) : null}
        </View>
      )}
    </PlacePage>
  );
}
