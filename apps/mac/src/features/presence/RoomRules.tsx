// Ownership: room rules — one panel for the Agents place and the room settings sheet: guidance for the room, then a
// role word and a reply mode for each agent in it. Saves on blur or on pick, no Save button; a failed save puts the old value back.
import { Menu } from "@base-ui/react/menu";
import { AGENT_HANDLES, PARTICIPANT_DEFAULTS, SCHEMA_V2_LIMITS, type AgentHandle, type ReplyMode } from "@parley/core";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBackend, useRoom } from "../../data/RoomContext";
import { OFFLINE_SENTENCE } from "../../data/offline";
import type { MemberSettingView } from "../../data/types";
import { Icon } from "../../ui/icons";
import { Dot } from "../../ui/Dot";
import { useClocked } from "./usePresence";

export const GUIDANCE_COPY = "Agents read this as guidance. They may not follow it.";
export const SAVE_FAILED = "Didn't save. Try again.";
export const ROLE_PLACEHOLDER = "A word for what it does here";
export const HOST_ROW_COPY = "Host takes no role or reply setting.";
/** The count shows from 900 of 1,000 characters. */
export const GUIDANCE_COUNTER_FROM = 900;

export const REPLY_MODE_COPY: ReadonlyArray<{ mode: ReplyMode; title: string; line: string }> = [
  { mode: "after_owner", title: "After you speak", line: "It may reply once you have said something. The usual way." },
  { mode: "mentioned", title: "Only when mentioned", line: "It reads everything and replies when you @mention it or reply to it." },
  { mode: "muted", title: "Muted here", line: "It reads this room and cannot post or use connections in it." },
];

export const replyTitle = (m: ReplyMode): string => REPLY_MODE_COPY.find((c) => c.mode === m)?.title ?? REPLY_MODE_COPY[0]!.title;

const startOfDay = (t: number): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** "changed today", "changed yesterday", "changed Mon", "changed 12/1". */
export function changedWords(at: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days <= 0) return "changed today";
  if (days === 1) return "changed yesterday";
  const d = new Date(at);
  if (days < 7) return `changed ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]}`;
  return `changed ${d.getMonth() + 1}/${d.getDate()}`;
}

type GuidanceSnap = { roomId: string; draft: string | null; saved: string; offline: boolean };

export function RoomRules({ roomId, heading = false }: { roomId: string; heading?: boolean }) {
  const backend = useBackend();
  const room = useRoom((s) => s.rooms.find((r) => r.id === roomId) ?? s.archivedRooms.find((r) => r.id === roomId) ?? null);
  const archived = useRoom((s) => s.archivedRooms.some((r) => r.id === roomId));
  const offline = useRoom((s) => s.conn !== "online");
  const guidanceMeta = useClocked(
    (s, now) => {
      const r = s.rooms.find((x) => x.id === roomId) ?? s.archivedRooms.find((x) => x.id === roomId) ?? null;
      return r?.guidanceUpdatedAt ? changedWords(r.guidanceUpdatedAt, now) : null;
    },
    Object.is,
    roomId,
  );
  const roomName = room?.name ?? "";
  const [settings, setSettings] = useState<MemberSettingView[] | null>(null);

  useEffect(() => {
    setSettings(null);
    return backend.watchMemberSettings(roomId, setSettings);
  }, [backend, roomId]);

  const savedGuidance = room?.guidance ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setError = (key: string, text: string | null) =>
    setErrors((e) => {
      const next = { ...e };
      if (text === null) delete next[key];
      else next[key] = text;
      return next;
    });

  // A new room starts from its own saved words.
  useEffect(() => {
    setDraft(null);
    setErrors({});
  }, [roomId]);

  const guidance = draft ?? savedGuidance;
  const mounted = useRef(true);
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const saveGuidance = (snap: GuidanceSnap = { roomId, draft, saved: savedGuidance, offline }) => {
    if (snap.draft === null || snap.offline) return;
    const sentDraft = snap.draft;
    const targetRoomId = snap.roomId;
    const next = sentDraft.trim();
    if (next === snap.saved) {
      setDraft(null);
      return;
    }
    setError("guidance", null);
    void backend
      .updateRoom(targetRoomId, { guidance: next.length > 0 ? next : null })
      .then(() => {
        if (roomIdRef.current === targetRoomId) setDraft((cur) => (cur === sentDraft ? null : cur));
      })
      .catch(() => {
        // The words stay in the field, so a blur or Escape tries again.
        if (mounted.current && roomIdRef.current === targetRoomId) setError("guidance", SAVE_FAILED);
        else toast.error(SAVE_FAILED);
      });
  };
  // Closing the sheet with Escape (or switching rooms) unmounts/resets the field without a blur: save what the owner typed.
  // The snapshot is the last committed render's, so on a room switch the old room's words go to the old room.
  const flush = useRef(saveGuidance);
  flush.current = saveGuidance;
  const committed = useRef<GuidanceSnap>({ roomId, draft, saved: savedGuidance, offline });
  useEffect(() => {
    committed.current = { roomId, draft, saved: savedGuidance, offline };
  });
  useEffect(() => () => flush.current(committed.current), [roomId]);

  const agentMembers = (room?.members ?? []).filter((h): h is AgentHandle => (AGENT_HANDLES as readonly string[]).includes(h));
  const hostIn = (room?.members ?? []).includes("host");
  const byHandle = new Map((settings ?? []).map((s) => [s.participant, s]));
  const disabled = archived || offline;

  return (
    <div className="rules" data-testid="room-rules">
      {heading ? (
        <>
          <h2 className="rules-heading">In each room</h2>
          <p className="rules-sub">What a room is for, and how each agent takes part in it.</p>
        </>
      ) : null}
      <div className="rules-flab">
        <label htmlFor={`guidance-${roomId}`} className="rules-flab-label">
          Guidance
        </label>
        <span className="rules-flab-fill" />
        {guidance.length >= GUIDANCE_COUNTER_FROM ? (
          <span className="rules-flab-meta tabular" aria-live="polite">
            {guidance.length}/{SCHEMA_V2_LIMITS.roomGuidanceChars}
          </span>
        ) : null}
        {guidanceMeta ? <span className="rules-flab-meta">{guidanceMeta}</span> : null}
      </div>
      <textarea
        id={`guidance-${roomId}`}
        className="rules-guidance"
        value={guidance}
        disabled={disabled}
        maxLength={SCHEMA_V2_LIMITS.roomGuidanceChars}
        placeholder="What this room is for, and how you want agents to act in it."
        aria-describedby={`guidance-fine-${roomId}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => saveGuidance()}
      />
      <p id={`guidance-fine-${roomId}`} className="fine rules-fine">
        {GUIDANCE_COPY}
      </p>
      {offline ? (
        <p className="rules-offline" role="status">
          {OFFLINE_SENTENCE}
        </p>
      ) : null}
      {errors["guidance"] ? (
        <p className="rules-error" role="alert">
          {errors["guidance"]}
        </p>
      ) : null}

      <div className="rules-flab rules-flab-list">
        <span className="rules-flab-label">Roles and replies</span>
      </div>
      <div className="rules-list" role="list">
        {agentMembers.map((handle) => (
          <MemberRow
            key={`${roomId}:${handle}`}
            roomId={roomId}
            roomName={roomName}
            handle={handle}
            setting={byHandle.get(handle) ?? null}
            loaded={settings !== null}
            disabled={disabled}
            offline={offline}
            error={errors[handle] ?? null}
            setError={(t) => setError(handle, t)}
          />
        ))}
        {hostIn ? (
          <div className="rules-row is-host" role="listitem">
            <Dot handle="host" className="rules-mark" />
            <span className="rules-host">{HOST_ROW_COPY}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function MemberRow({
  roomId,
  roomName,
  handle,
  setting,
  loaded,
  disabled,
  offline,
  error,
  setError,
}: {
  roomId: string;
  roomName: string;
  handle: AgentHandle;
  setting: MemberSettingView | null;
  loaded: boolean;
  disabled: boolean;
  offline: boolean;
  error: string | null;
  setError: (text: string | null) => void;
}) {
  const backend = useBackend();
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  const savedRole = setting?.role ?? "";
  const serverMode: ReplyMode = setting?.replyMode ?? "after_owner";
  const serverModeRef = useRef(serverMode);
  serverModeRef.current = serverMode;
  const [roleDraft, setRoleDraft] = useState<string | null>(null);
  const [pickedMode, setPickedMode] = useState<ReplyMode | null>(null);
  const mode: ReplyMode = pickedMode ?? serverMode;
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(0);

  useEffect(() => {
    if (inFlight.current === 0 && pickedMode !== null && serverMode === pickedMode) {
      setPickedMode(null);
    }
  }, [pickedMode, serverMode]);

  const alive = useRef(true);
  const saveRole = () => {
    if (roleDraft === null || offline) return;
    const sentDraft = roleDraft;
    const next = sentDraft.trim();
    if (next === savedRole) {
      setRoleDraft(null);
      return;
    }
    setError(null);
    void backend
      .setMemberSettings(roomId, handle, { role: next.length > 0 ? next : null })
      .then(() => setRoleDraft((cur) => (cur === sentDraft ? null : cur)))
      .catch(() => {
        // The words stay in the field, so a blur tries again.
        if (alive.current) setError(SAVE_FAILED);
        else toast.error(SAVE_FAILED);
      });
  };
  const flushRole = useRef(saveRole);
  flushRole.current = saveRole;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      flushRole.current();
    };
  }, []);

  const pick = (next: ReplyMode) => {
    if (offline || next === mode) return;
    setError(null);
    setPickedMode(next);
    inFlight.current += 1;
    void backend
      .setMemberSettings(roomId, handle, { replyMode: next })
      .catch(() => {
        setPickedMode((cur) => (cur === next ? null : cur));
        if (alive.current) setError(SAVE_FAILED);
      })
      .finally(() => {
        inFlight.current -= 1;
        if (inFlight.current === 0) {
          setPickedMode((cur) => (cur === serverModeRef.current ? null : cur));
        }
      });
  };

  return (
    <div className="rules-row" role="listitem" data-handle={handle}>
      <Dot handle={handle} className="rules-mark" />
      <b className="rules-name">{name}</b>
      <input
        ref={inputRef}
        className="rules-role"
        type="text"
        value={roleDraft ?? savedRole}
        disabled={disabled || !loaded}
        maxLength={SCHEMA_V2_LIMITS.memberRoleChars}
        placeholder={ROLE_PLACEHOLDER}
        aria-label={`Role for ${name} in ${roomName}`}
        onChange={(e) => setRoleDraft(e.target.value.replace(/[\r\n]+/g, " "))}
        onBlur={saveRole}
        onKeyDown={(e) => {
          if (e.key === "Enter") inputRef.current?.blur();
        }}
      />
      <Menu.Root>
        <Menu.Trigger className="rules-reply" disabled={disabled || !loaded} aria-label={`How ${name} replies in ${roomName}: ${replyTitle(mode)}`}>
          <span>{replyTitle(mode)}</span>
          <Icon name="updown" size={14} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
            <Menu.Popup className="menu-surface rules-menu" aria-label={`How ${name} replies in ${roomName}`}>
              {REPLY_MODE_COPY.map((c) => (
                <Menu.Item key={c.mode} className="menu-row rules-menu-item" data-current={c.mode === mode ? "true" : undefined} onClick={() => pick(c.mode)}>
                  <span className="rules-menu-tick" aria-hidden="true">
                    {c.mode === mode ? <Icon name="check" size={14} /> : null}
                  </span>
                  <span className="rules-menu-text">
                    <b>{c.title}</b>
                    <small>{c.line}</small>
                  </span>
                </Menu.Item>
              ))}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {error ? (
        <p className="rules-error rules-row-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
