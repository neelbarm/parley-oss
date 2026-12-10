// Ownership: Two floating layers the room opens from a message — the reaction-note popover (surface overlay,
// radius 12, padding 12) and the iPhone long-press layer (after 350 ms the rest of the thread dims under the scrim, no blur;
// the message stays at full strength with `state.pressed` behind it, one `caption` line above it, one menu 262 wide below it
// whose first row is the reaction picker). Both are Modals (context carries through), close on a backdrop tap, and add no
// lift, scale or blur.
import { Fragment, useMemo, type ReactNode } from "react";
import { Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ReactionGlyph } from "@parley/core";
import { PICKER_GLYPHS } from "../../room/reactions";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { ReactionPickerCells } from "../room/ReactionPicker";
import { Icon, type AnyIconName } from "../icons/Icon";
import { Enter } from "./Enter";
import { PressableScale } from "./PressableScale";
import { Txt } from "./Txt";
import { elev, type MenuItem } from "./UiProvider";

export type Anchor = { x: number; y: number; width: number; height: number };

export type PopoverRequest = {
  anchor: Anchor;
  width?: number;
  content: ReactNode;
  label?: string;
  /** The content brings its own surface (the picker overlay), so the popover adds none. */
  bare?: boolean;
  /** The popover takes the anchor's place (the picker swaps the hover button): its bottom edge sits on the anchor's, right edges aligned. */
  replace?: boolean;
  onClose?: () => void;
};

export type PressRequest = {
  anchor: Anchor;
  side: "left" | "right";
  /** "Instinct, 10:37 PM": one line of ink 2 above the message (your own carry the read line too). */
  line: string;
  /** The message itself, drawn again at its place. */
  lifted: ReactNode;
  /** The glyphs you have already set (the cell sits on `state.selected`). */
  active: ReadonlySet<ReactionGlyph>;
  onPick: (glyph: ReactionGlyph) => void;
  /** No glyph row: an aside takes no reaction. */
  noGlyphs?: boolean;
  items: MenuItem[];
  onSelect: (id: string) => void;
  onClose?: () => void;
};

const POPOVER_WIDTH = 292;
const MENU_WIDTH = 262;
const MENU_PAD = 4;
const MENU_ROW = 44;
const PICKER_ROW = 52;

/** The popover under a chip or bar; flips above when the anchor sits in the lower half. */
export function PopoverLayer({ req, onClose }: { req: PopoverRequest | null; onClose: () => void }) {
  const t = useTheme();
  const win = useWindowDimensions();
  const width = Math.min(req?.width ?? POPOVER_WIDTH, win.width - 24);
  const left = req ? Math.min(Math.max(12, req.replace ? req.anchor.x + req.anchor.width - width : req.anchor.x), win.width - width - 12) : 0;
  const up = req ? req.replace === true || req.anchor.y > win.height / 2 : false;
  return (
    <Modal transparent visible={req !== null} animationType="none" onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <Pressable accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
        {req ? (
          <Enter
            kind="pop"
            style={{
              position: "absolute",
              left,
              width,
              ...(req.replace ? { bottom: win.height - (req.anchor.y + req.anchor.height) } : up ? { bottom: win.height - req.anchor.y + 6 } : { top: req.anchor.y + req.anchor.height + 6 }),
              transformOrigin: req.replace ? "bottom right" : up ? "bottom left" : "top left",
            }}
          >
            {req.bare ? (
              req.content
            ) : (
              <View testID="popover" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, padding: 12, overflow: "hidden", ...elev(t.c.elev.overlay, t.c.line2) }}>
                {req.content}
              </View>
            )}
          </Enter>
        ) : null}
      </View>
    </Modal>
  );
}

const PRESS_LINE_H = 16;
const PRESS_LINE_GAP = 8;
const MENU_GAP = 8;

/** Height of the press menu for `rows` action rows: padding, the picker row, a hairline, then 44-high rows. */
export function pressMenuHeight(rows: number): number {
  return MENU_PAD * 2 + PICKER_ROW + 1 + 4 + rows * MENU_ROW;
}

/** Where the message and its menu sit: if the menu would leave the screen, both move up together. */
export function placePress(anchor: Anchor, rows: number, win: { width: number; height: number }, insets: { top: number; bottom: number }): { slipTop: number; menuTop: number; menuLeft: number } {
  const menuH = pressMenuHeight(rows);
  const lineBlock = PRESS_LINE_H + PRESS_LINE_GAP;
  let slipTop = anchor.y;
  const bottom = win.height - insets.bottom - 8;
  const overflow = slipTop + anchor.height + MENU_GAP + menuH - bottom;
  if (overflow > 0) slipTop = Math.max(insets.top + 8 + lineBlock, slipTop - overflow);
  return { slipTop, menuTop: slipTop + anchor.height + MENU_GAP, menuLeft: 0 };
}

/**
 * The height the menu can use: with the keyboard up Safari shrinks the visual viewport but the fixed layer keeps the layout
 * viewport's height, so a menu placed from the window height would land partly under the keyboard (WebKit risk 6).
 */
export function visibleHeight(windowHeight: number, vv?: { height: number } | null): number {
  return vv && vv.height > 0 ? Math.min(windowHeight, Math.round(vv.height)) : windowHeight;
}

export function PressLayer({ req, onClose }: { req: PressRequest | null; onClose: () => void }) {
  const t = useTheme();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const place = useMemo(() => {
    if (!req) return null;
    const vv = Platform.OS === "web" && typeof window !== "undefined" ? window.visualViewport : null;
    return placePress(req.anchor, req.items.length, { width: win.width, height: visibleHeight(win.height, vv) }, insets);
  }, [req, win, insets]);
  const menuLeft = req ? Math.min(Math.max(12, req.side === "right" ? req.anchor.x + req.anchor.width - MENU_WIDTH : req.anchor.x - 12), win.width - MENU_WIDTH - 12) : 0;
  return (
    <Modal transparent visible={req !== null} animationType="none" onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <Pressable testID="press-backdrop" accessibilityLabel="Close menu" style={[StyleSheet.absoluteFill, { backgroundColor: t.c.scrim }]} onPress={onClose} />
        {req && place ? (
          <Fragment>
            <Enter kind="fade" pointerEvents="none" style={{ position: "absolute", left: req.anchor.x, top: place.slipTop - PRESS_LINE_GAP - PRESS_LINE_H, width: req.anchor.width, alignItems: req.side === "right" ? "flex-end" : "flex-start" }}>
              <View style={{ width: Math.max(req.anchor.width, 296) }}>
                <Txt variant="caption" tone="ink2" style={{ textAlign: req.side === "right" ? "right" : "left" }}>
                  {req.line}
                </Txt>
              </View>
            </Enter>
            <View pointerEvents="none" style={{ position: "absolute", left: req.anchor.x - (req.side === "left" ? 12 : 0), top: place.slipTop - (req.side === "left" ? 8 : 0), width: req.anchor.width + (req.side === "left" ? 24 : 0), borderRadius: radius.small, backgroundColor: req.side === "left" ? t.c.pressed : "transparent", paddingHorizontal: req.side === "left" ? 12 : 0, paddingVertical: req.side === "left" ? 8 : 0 }}>
              {req.lifted}
            </View>
            <Enter kind="pop" style={{ position: "absolute", left: menuLeft, top: place.menuTop + (req.side === "left" ? 8 : 0), width: MENU_WIDTH, transformOrigin: req.side === "right" ? "top right" : "top left" }}>
              <View testID="press-menu" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, padding: MENU_PAD, overflow: "hidden", ...elev(t.c.elev.overlay, t.c.line2) }}>
                <View accessibilityRole="menu">
                  {req.noGlyphs ? null : (
                    <>
                      <ReactionPickerCells
                        glyphs={PICKER_GLYPHS}
                        active={req.active}
                        onPick={(g) => {
                          onClose();
                          req.onPick(g);
                        }}
                      />
                      <View style={{ height: 1, backgroundColor: t.c.hairline, marginTop: 0, marginBottom: 4 }} />
                    </>
                  )}
                  {req.items.map((item) => (
                    <PressableScale
                      key={item.id}
                      accessibilityRole="menuitem"
                      accessibilityLabel={item.title}
                      onPress={() => {
                        onClose();
                        // iOS drops a presentation that starts while this Modal is still dismissing (Ping opens Messages).
                        if (Platform.OS === "ios") setTimeout(() => req.onSelect(item.id), 120);
                        else req.onSelect(item.id);
                      }}
                      style={{ height: MENU_ROW, borderRadius: radius.small, paddingHorizontal: 10, flexDirection: "row", alignItems: "center" }}
                      pressedStyle={{ backgroundColor: t.c.pressed }}
                    >
                      <Txt variant="body" tone={item.destructive ? "danger" : "ink1"} style={{ flex: 1 }} numberOfLines={1}>
                        {item.title}
                      </Txt>
                      {item.icon ? <Icon name={item.icon as AnyIconName} size={18} color={t.c.ink2} /> : null}
                    </PressableScale>
                  ))}
                </View>
              </View>
            </Enter>
          </Fragment>
        ) : null}
      </View>
    </Modal>
  );
}
