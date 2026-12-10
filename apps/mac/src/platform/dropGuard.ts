// Ownership: with Tauri's drag-drop handler off the webview gets WebKit's default drop, which would navigate to a dropped file.
// Everywhere outside a text field a drop is swallowed here; AppShell reads the ones it wants first (React runs before window).

/** True when the drag carries files or a link, the only things Parley takes. */
export function carriesFileOrLink(types: readonly string[] | DOMStringList | undefined): boolean {
  if (!types) return false;
  const list = Array.from(types as ArrayLike<string>);
  return list.includes("Files") || list.includes("text/uri-list");
}

function inTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("textarea, input, [contenteditable='true']") !== null;
}

/** Plain text dragged into a text field keeps working; everything else (files, links, text onto the page) is stopped here. */
export function installDropGuard(win: Pick<Window, "addEventListener"> = window): void {
  const guard = (e: Event) => {
    const dt = (e as DragEvent).dataTransfer;
    if (inTextField(e.target) && !carriesFileOrLink(dt?.types)) return;
    e.preventDefault();
  };
  win.addEventListener("dragover", guard);
  win.addEventListener("drop", guard);
}
