// Ownership: the document's version switcher. A capsule in the pane's foot says which version is in view and opens a
// menu with one row per kept version: who made it, when, and a tick on the one shown. Choosing an older one opens it read-only. The
// list is the versions the artifact read already holds, so it costs no read of its own.
import { Menu } from "@base-ui/react/menu";
import { MAX_ARTIFACT_VERSIONS_KEPT, PARTICIPANT_DEFAULTS, type ParticipantHandle } from "@parley/core";
import type { ArtifactVersion } from "../../data/types";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";

const nameOf = (h: ParticipantHandle | string): string => (h === "owner" ? "you" : ((PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[h]?.displayName ?? h));

export function VersionSwitcher({
  versions,
  shown,
  head,
  byLabel,
  onPick,
}: {
  versions: readonly ArtifactVersion[];
  shown: number;
  head: number;
  /** Replaces the name under a version ("Parley" for a result card). */
  byLabel?: string;
  onPick: (n: number) => void;
}) {
  const list = [...versions].sort((a, b) => b.n - a.n);
  return (
    <Menu.Root>
      <Menu.Trigger className="version-capsule" aria-label={`Version ${shown} of ${head}. Choose a version`} data-testid="version-capsule">
        <span className="tabular">Version {shown}</span>
        <Icon name="updown" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" side="top" align="start" sideOffset={6}>
          <Menu.Popup className="menu-surface version-menu" aria-label="Versions">
            {list.map((v) => (
              <Menu.Item key={v.id} className="menu-row version-row" aria-label={`Version ${v.n}, by ${byLabel ?? nameOf(v.madeBy)}, ${formatClock(v.createdAt)}${v.n === shown ? ", shown" : ""}`} onClick={() => onPick(v.n)}>
                <Dot handle={v.madeBy} small />
                <span className="version-row-text">
                  <span className="tabular">Version {v.n}</span>
                  <span className="version-row-by tabular">
                    {byLabel ?? nameOf(v.madeBy)}, {formatClock(v.createdAt)}
                  </span>
                </span>
                <span className="menu-row-hint">{v.n === shown ? <Icon name="check" size={14} /> : null}</span>
              </Menu.Item>
            ))}
            <div className="menu-sep" />
            <p className="version-foot">The last {MAX_ARTIFACT_VERSIONS_KEPT} versions are kept.</p>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
