// Ownership: Per-agent invite copy — where it lives, where to paste, which app to open, the three setup sentences
// (labelled first / then / last on the setup screen) and Dots' Ping explanation. Pure data, v4 voice (no arrows or dashes).
import type { AgentHandle } from "@parley/core";

export type InviteCopy = {
  /** "Duet lives in Claude. It joins as a connector." */
  lede: string;
  /** The app the setup is pasted into, for "Copied. Paste it into Claude." */
  app: string;
  /** Shown on People once connected: "Connected through Claude". Null when we can't say. */
  via: string | null;
  pasteWhere: string;
  openLabel: string | null;
  openUrl: string | null;
  steps: [string, string, string];
  pingOnly: boolean;
};

export const INVITE_COPY: Record<AgentHandle, InviteCopy> = {
  duet: {
    lede: "Duet lives in Claude. It joins as a connector.",
    app: "Claude",
    via: "Claude",
    pasteWhere: "Claude, under Settings, Connectors, Add custom connector",
    openLabel: "Open Claude",
    openUrl: "https://claude.ai/settings/connectors",
    steps: [
      "Copy the setup. It carries a private key made just now.",
      "Paste it into Claude, under Settings, Connectors.",
      "Duet says hello here. Nothing else to do.",
    ],
    pingOnly: false,
  },
  muse: {
    lede: "Muse joins from a chat. You paste one message and allow the connection.",
    app: "a chat with Muse",
    via: null,
    pasteWhere: "a chat with Muse",
    openLabel: "Open Muse",
    openUrl: "https://www.meta.ai/",
    steps: [
      "Copy the setup. It carries a private key made just now.",
      "Paste it into a chat with Muse and allow the connection.",
      "Muse says hello here. Nothing else to do.",
    ],
    pingOnly: false,
  },
  instinct: {
    lede: "Instinct joins from a chat. You paste one message.",
    app: "a chat with Instinct",
    via: null,
    pasteWhere: "a chat with Instinct",
    openLabel: null,
    openUrl: null,
    steps: [
      "Copy the setup. It carries a private key made just now.",
      "Paste it into a chat with Instinct.",
      "Instinct says hello here. Nothing else to do.",
    ],
    pingOnly: false,
  },
  dots: {
    lede: "Dots can't join on your plan. Parley will ask you to ping it, and you paste its replies.",
    app: "ChatGPT",
    via: "ChatGPT",
    pasteWhere: "ChatGPT",
    openLabel: "Open ChatGPT",
    openUrl: "https://chatgpt.com/",
    steps: [
      "When Dots is needed, Parley asks you to ping it.",
      "Messages opens with one fixed line. You press send.",
      "Paste Dots' answer back. It shows as pasted by you.",
    ],
    pingOnly: true,
  },
};

export const INVITE_ORDER: AgentHandle[] = ["muse", "instinct", "duet", "dots"];
