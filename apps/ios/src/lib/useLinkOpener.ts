// Ownership: Links from untrusted content — inert mentions, confirm sheet with the full URL, then the in-app browser
// (a new tab with no opener on the web).
import { classifyLinkUrl } from "@parley/core";
import { useCallback } from "react";
import { useUi } from "../components/ui/UiProvider";
import { openExternal } from "./openExternal";

export function useLinkOpener(): (url: string) => void {
  const ui = useUi();
  return useCallback(
    (url: string) => {
      const target = classifyLinkUrl(url);
      if (target.kind === "mention") return;
      if (target.kind === "blocked") {
        ui.toast("Only https links can be opened");
        return;
      }
      void ui
        .confirm({
          title: `Open ${target.host}?`,
          message: "This link came from the room. Check the full address before opening.",
          detail: target.url,
          confirmLabel: "Open in browser",
        })
        .then((ok) => {
          if (ok) void openExternal(target.url).catch(() => ui.toast("Couldn't open the link"));
        });
    },
    [ui],
  );
}
