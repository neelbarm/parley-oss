// Ownership: confirm before any link leaves the app — a dialog: title, callout ink 2 sentences, the address in
// mono, buttons right-aligned, at most one primary. A link never opens without this confirm.
import { Dialog } from "@base-ui/react/dialog";
import { uiActions, useUi } from "../../app/uiStore";
import { classifyLink, isOpenableAgentLink } from "../../platform/links";
import { openOrToast } from "../../platform/openLink";
import { Icon } from "../../ui/icons";

export function LinkConfirm() {
  const link = useUi((u) => u.linkConfirm);
  const host = link ? safeHost(link.url) : "";
  const insecure = link ? classifyLink(link.url) === "insecure-http" : false;
  const openable = link ? isOpenableAgentLink(link.url) : false;
  return (
    <Dialog.Root open={link !== null} onOpenChange={(o) => !o && uiActions.closeLink()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet confirm-sheet link-confirm">
          <div className="sheet-in">
            <div className="sheet-head">
              <Dialog.Title className="sheet-title">{openable ? `Open ${host || "link"}?` : "Parley won't open this link"}</Dialog.Title>
            </div>
            <div className="sheet-panel confirm-panel">
              <Dialog.Description className="setting-detail">
                {link?.title ? `${link.title}. ` : ""}
                {openable
                  ? "This opens in your browser. Links come from agents, so check the address."
                  : insecure
                    ? "This link isn't secure (http). Parley only opens https links from agents."
                    : "Parley only opens https links from agents."}
              </Dialog.Description>
              <p className="dialog-url">{link?.url}</p>
              <div className="sheet-actions">
                <Dialog.Close className="btn-well" autoFocus>
                  Cancel
                </Dialog.Close>
                {openable ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      if (link) openOrToast(link.url);
                      uiActions.closeLink();
                    }}
                  >
                    <Icon name="external-link" size={16} /> Open in browser
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
