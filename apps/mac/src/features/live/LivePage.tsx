// Ownership: one open map, board or list in the main pane — the bar (back, title and dateline, the view
// segments, Changes, More), the notice row, the object, the Changes pane and the version bar. Escape closes one thing at a time: a menu,
// then an edit or draft, then the past (Back to now), then the page. [ and ] step through versions; ⌘Z undoes the owner's last act while it is
// still the newest. Everything the server or an agent wrote is drawn as plain text.
import { Menu } from "@base-ui/react/menu";
import { useEffect, useState } from "react";
import { ContextMenu } from "../../ui/ContextMenu";
import { IconButton, Segmented } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { KeptMark, useKeepToggle } from "../tasks/keepFromAgents";
import { BoardView } from "./BoardView";
import { ChangesPane, KeptWordsRow, NoticeRow, VersionBar } from "./LiveChrome";
import { LiveSessionProvider, useLiveSession } from "./LiveSession";
import { ListView } from "./ListView";
import { MapCanvas } from "./MapCanvas";
import { OutlineView } from "./OutlineView";
import { datelineAt, dateline, nameOf, plain, escapeStep } from "./liveModel";
import { useLiveObject } from "./useLiveObject";

type ViewMode = "visual" | "outline";

export function LivePage({ artifactId }: { artifactId: string }) {
  const ctl = useLiveObject(artifactId);
  if (ctl.data === undefined) {
    return (
      <aside className="artifact-pane lv-page" aria-label="Opening">
        <header className="pane-head">
          <span className="pane-title">Opening…</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        </header>
      </aside>
    );
  }
  if (ctl.data === null) {
    return (
      <aside className="artifact-pane lv-page" aria-label="Unavailable">
        <header className="pane-head">
          <span className="pane-title">Unavailable</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        </header>
        <div className="pane-body">
          <p className="pane-note">This isn't available.</p>
        </div>
      </aside>
    );
  }
  return (
    <LiveSessionProvider ctl={ctl}>
      <LiveBody artifactId={artifactId} />
    </LiveSessionProvider>
  );
}

function LiveBody({ artifactId }: { artifactId: string }) {
  const s = useLiveSession();
  const { ctl, kind } = s;
  const data = ctl.data!;
  const [mode, setMode] = useState<ViewMode>("visual");
  const [changes, setChanges] = useState(false);
  const keep = useKeepToggle(artifactId, kind, data.artifact.ownerOnly);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      const typing = Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable));
      if (e.key === "Escape") {
        const step = escapeStep({
          menuOpen: Boolean(document.querySelector("[role=dialog],[role=menu]")),
          editing: s.editing !== null || s.draft !== null,
          moving: false,
          inPast: ctl.readOnly,
        });
        if (step === "menu") return;
        e.preventDefault();
        if (step === "edit") s.cancelEdit();
        else if (step === "past") ctl.scrubTo(null);
        else openArtifactWithTransition(null);
        return;
      }
      if (typing) return;
      if (e.key === "[" || e.key === "]") {
        e.preventDefault();
        ctl.stepScrub(e.key === "[" ? -1 : 1);
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !ctl.readOnly) {
        e.preventDefault();
        void ctl.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s, ctl]);

  const segLabel = kind === "map" ? "Map" : "Board";
  const Body = kind === "list" ? ListView : mode === "outline" ? OutlineView : kind === "board" ? BoardView : MapCanvas;
  const meta = ctl.past ? datelineAt(ctl.past.author, ctl.past.at) : dateline(kind, data.artifact.roomName);
  const askable = !data.artifact.ownerOnly && s.agents.length > 0 && !ctl.readOnly;

  return (
    <aside className="artifact-pane lv-page" aria-labelledby="lv-title" data-kind={kind} data-testid="live-page">
      <header className="pane-head lv-head">
        <IconButton icon="back" label="Back" shortcut="Esc" onClick={() => openArtifactWithTransition(null)} />
        <div className="lv-titles">
          <h2 id="lv-title" className="pane-title">
            {plain(data.artifact.title)}
          </h2>
          <p className="lv-dateline" data-testid="dateline">
            {meta}
            {data.artifact.ownerOnly ? <KeptMark /> : null}
          </p>
        </div>
        <span className="pane-spacer" />
        {kind !== "list" ? (
          <Segmented<ViewMode>
            label="View"
            value={mode}
            onChange={setMode}
            options={[
              { value: "visual", label: segLabel },
              { value: "outline", label: "Outline" },
            ]}
          />
        ) : null}
        <IconButton icon="history" label="Changes" aria-pressed={changes} onClick={() => setChanges((v) => !v)} />
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="More">
            <Icon name="more" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                {!ctl.readOnly && kind === "board" ? (
                  <Menu.Item className="menu-row" onClick={() => s.startDraft({ parentId: null })}>
                    <Icon name="plus" size={16} /> Add a column
                  </Menu.Item>
                ) : null}
                {!ctl.readOnly && kind === "list" ? (
                  <Menu.Item className="menu-row" onClick={() => s.startDraft({ parentId: null, section: true })}>
                    <Icon name="plus" size={16} /> Add a section
                  </Menu.Item>
                ) : null}
                {askable
                  ? s.agents.flatMap((a) => [
                      <Menu.Item key={`${a}-x`} className="menu-row" onClick={() => s.ask(a, "expand")}>
                        Ask {nameOf(a)} to expand it
                      </Menu.Item>,
                      <Menu.Item key={`${a}-c`} className="menu-row" onClick={() => s.ask(a, "critique")}>
                        Ask {nameOf(a)} for a critique
                      </Menu.Item>,
                    ])
                  : null}
                {!ctl.readOnly ? (
                  <Menu.Item className="menu-row" disabled={!ctl.canUndo()} onClick={() => void ctl.undo()}>
                    <Icon name="undo" size={16} /> Undo
                    <span className="menu-row-hint">⌘Z</span>
                  </Menu.Item>
                ) : null}
                {keep.offered && keep.known ? (
                  <Menu.Item className="menu-row" onClick={keep.toggle}>
                    <Icon name="eye-off" size={16} /> {keep.label}
                  </Menu.Item>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <IconButton icon="x" label="Close" onClick={() => openArtifactWithTransition(null)} />
      </header>

      <NoticeRow />
      <KeptWordsRow />
      <p className="sr-only" aria-live="polite" data-testid="announce">
        {ctl.announce}
      </p>

      <div className="lv-main">
        <div className="lv-stage" data-mode={mode} data-busy={ctl.busy || undefined}>
          <Body />
        </div>
        {changes ? <ChangesPane /> : null}
      </div>
      <VersionBar />

      {s.menu ? <ContextMenu anchor={s.menu.anchor} label={s.menu.label} items={s.menu.items} onClose={s.closeMenu} width={kind === "map" ? 260 : 232} /> : null}
    </aside>
  );
}
