// Ownership: App-wide transient UI — toasts (bottom centre, surface overlay, radius 12), confirm dialogs
// (centred over the scrim, radius 16, a destructive confirm has no primary) and the drawn menu (surface overlay, radius 12).
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import { Enter } from "./Enter";
import { PopoverLayer, PressLayer, type PopoverRequest, type PressRequest } from "./FloatingLayers";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Button } from "./Buttons";
import { Icon, type AnyIconName } from "../icons/Icon";
import { PressableScale } from "./PressableScale";
import { Txt } from "./Txt";

export type MenuItem = {
  id: string;
  title: string;
  icon?: AnyIconName;
  destructive?: boolean;
  /** Draws a hairline above this row (e.g. before "Invite an agent…"). */
  separatorBefore?: boolean;
  disabled?: boolean;
  checked?: boolean;
  children?: MenuItem[];
};

export type ConfirmOptions = {
  title: string;
  message?: string;
  detail?: string;
  confirmLabel: string;
  destructive?: boolean;
};

type Anchor = { x: number; y: number; width: number; height: number };
type MenuRequest = {
  items: MenuItem[];
  title?: string;
  anchor: Anchor;
  onSelect: (id: string) => void;
  /** `above-left` blooms up from a bottom-left trigger (the composer's +); default aligns to the trigger's right edge. */
  placement?: "auto" | "above-left";
  onClose?: () => void;
};

type UiApi = {
  toast: (text: string) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  openMenu: (req: MenuRequest) => void;
  /** A reaction-note popover or the picker capsule under a slip. */
  openPopover: (req: PopoverRequest) => void;
  closePopover: () => void;
  /** The iPhone long-press layer: lifted slip, one line, glyph row and actions (12.9). */
  openPress: (req: PressRequest) => void;
};

const UiContext = createContext<UiApi | null>(null);

export function useUi(): UiApi {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useUi outside UiProvider");
  return ctx;
}

export function UiProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [confirmState, setConfirm] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [menuPath, setMenuPath] = useState<MenuItem[]>([]);
  const [popover, setPopover] = useState<PopoverRequest | null>(null);
  const [press, setPress] = useState<PressRequest | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingConfirm = useRef<((v: boolean) => void) | null>(null);

  const api = useMemo<UiApi>(
    () => ({
      toast: (text) => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ id: Date.now(), text });
        toastTimer.current = setTimeout(() => setToast(null), 1800);
      },
      confirm: (opts) =>
        new Promise<boolean>((resolveRaw) => {
          // Every confirm resolves exactly once; a newer confirm cancels one still open on web.
          let settled = false;
          const resolve = (v: boolean) => {
            if (settled) return;
            settled = true;
            if (pendingConfirm.current === resolve) pendingConfirm.current = null;
            resolveRaw(v);
          };
          if (Platform.OS === "ios") {
            const body = [opts.message, opts.detail].filter(Boolean).join("\n\n");
            Alert.alert(
              opts.title,
              body || undefined,
              [
                { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
                { text: opts.confirmLabel, style: "default", onPress: () => resolve(true) },
              ],
              { cancelable: true, onDismiss: () => resolve(false) },
            );
            return;
          }
          pendingConfirm.current?.(false);
          pendingConfirm.current = resolve;
          setConfirm({ ...opts, resolve });
        }),
      openMenu: (req) => {
        setMenuPath([]);
        setMenu(req);
      },
      openPopover: (req) => setPopover(req),
      closePopover: () => setPopover(null),
      openPress: (req) => setPress(req),
    }),
    [],
  );

  useEffect(
    () => () => {
      pendingConfirm.current?.(false);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const closeConfirm = useCallback(
    (v: boolean) => {
      confirmState?.resolve(v);
      setConfirm(null);
    },
    [confirmState],
  );

  const level = menuPath.length ? menuPath[menuPath.length - 1]!.children ?? [] : menu?.items ?? [];
  const menuWidth = 260;
  const leftAligned = menu?.placement === "above-left";
  const menuLeft = menu
    ? leftAligned
      ? Math.max(12, menu.anchor.x)
      : Math.min(Math.max(12, menu.anchor.x + menu.anchor.width - menuWidth), win.width - menuWidth - 12)
    : 0;
  const openUp = menu ? leftAligned || menu.anchor.y > win.height / 2 : false;
  const menuRef = useRef<MenuRequest | null>(null);
  menuRef.current = menu;
  // A selection that opens another screen (Invite, Ping) must wait until the Modal has finished dismissing, or iOS can
  // drop the presentation. Run once, from the Modal's onDismiss, with a timer as a backstop.
  const afterDismiss = useRef<(() => void) | null>(null);
  const flushAfterDismiss = useCallback(() => {
    const fn = afterDismiss.current;
    afterDismiss.current = null;
    fn?.();
  }, []);
  const closeMenu = useCallback(() => {
    const m = menuRef.current;
    menuRef.current = null;
    setMenu(null);
    m?.onClose?.();
  }, []);

  return (
    <UiContext.Provider value={api}>
      {children}

      {toast ? (
        <ToastLayer>
          <Enter
            kind="toast"
            key={toast.id}
            pointerEvents="none"
            style={{ position: "absolute", bottom: insets.bottom + 72, alignSelf: "center", maxWidth: Math.min(360, win.width - 32) }}
            accessibilityLiveRegion="polite"
          >
            <View testID="toast" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, paddingHorizontal: 12, height: 40, flexDirection: "row", alignItems: "center", gap: 8, ...elev(t.c.elev.overlay, t.c.line2) }}>
              {toast.text.startsWith("Couldn't") || toast.text.startsWith("Didn't") ? <Icon name="alert" size={16} color={t.c.danger} /> : null}
              <Txt variant="callout" numberOfLines={1} style={{ flexShrink: 1 }}>
                {toast.text}
              </Txt>
            </View>
          </Enter>
        </ToastLayer>
      ) : null}

      <Modal transparent visible={menu !== null} animationType="none" onRequestClose={closeMenu} onDismiss={flushAfterDismiss}>
        <View style={{ flex: 1 }}>
          {/* The backdrop is a sibling, not a parent: a Pressable parent would make the whole menu one VoiceOver element. */}
          <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={closeMenu} />
          {menu ? (
            <Enter
              kind="pop"
              style={{
                position: "absolute",
                left: menuLeft,
                width: menuWidth,
                ...(openUp
                  ? { bottom: win.height - menu.anchor.y + 8 }
                  : { top: menu.anchor.y + menu.anchor.height + 8 }),
                transformOrigin: leftAligned ? "bottom left" : openUp ? "bottom right" : "top right",
              }}
            >
              <View testID="menu" style={{ backgroundColor: t.c.overlay, borderRadius: radius.card, padding: 4, overflow: "hidden", ...elev(t.c.elev.overlay, t.c.line2) }}>
                <View accessible={false} accessibilityRole="menu">
                  {menu.title || menuPath.length ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
                      {menuPath.length ? (
                        <PressableScale accessibilityLabel="Back" onPress={() => setMenuPath((p) => p.slice(0, -1))} visualSize={{ width: 20, height: 20 }}>
                          <Icon name="chevron-left" size={16} color={t.c.ink2} />
                        </PressableScale>
                      ) : null}
                      <Txt variant="caption" tone="ink2" numberOfLines={1}>
                        {menuPath.length ? menuPath[menuPath.length - 1]!.title : menu.title}
                      </Txt>
                    </View>
                  ) : null}
                  <ScrollView style={{ maxHeight: 360 }} bounces={false}>
                    {level.map((item) => (
                      <Fragment key={item.id}>
                      {item.separatorBefore ? <View style={{ height: 1, backgroundColor: t.c.hairline, marginVertical: 4 }} /> : null}
                      <PressableScale
                        disabled={item.disabled}
                        accessibilityRole="menuitem"
                        accessibilityLabel={item.title}
                        accessibilityState={{ checked: item.checked, disabled: item.disabled }}
                        onPress={() => {
                          if (item.children?.length) {
                            setMenuPath((p) => [...p, item]);
                            return;
                          }
                          const sel = menu.onSelect;
                          closeMenu();
                          afterDismiss.current = () => sel(item.id);
                          if (Platform.OS === "ios") setTimeout(flushAfterDismiss, 120);
                          else flushAfterDismiss();
                        }}
                        style={{
                          height: 44,
                          borderRadius: radius.small,
                          paddingHorizontal: 10,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                        }}
                        pressedStyle={{ backgroundColor: t.c.pressed }}
                      >
                        {item.icon ? <Icon name={item.icon} size={18} color={t.c.ink2} /> : null}
                        <Txt variant="body" tone={item.destructive ? "danger" : item.disabled ? "ink4" : "ink1"} style={{ flex: 1 }} numberOfLines={1}>
                          {item.title}
                        </Txt>
                        {item.checked ? <Icon name="check" size={16} color={t.c.ink1} /> : null}
                        {item.children?.length ? <Icon name="chevron-right" size={16} color={t.c.ink3} /> : null}
                      </PressableScale>
                      </Fragment>
                    ))}
                  </ScrollView>
                </View>
              </View>
            </Enter>
          ) : null}
        </View>
      </Modal>

      <PopoverLayer
        req={popover}
        onClose={() => {
          popover?.onClose?.();
          setPopover(null);
        }}
      />
      <PressLayer
        req={press}
        onClose={() => {
          press?.onClose?.();
          setPress(null);
        }}
      />

      <Modal transparent visible={confirmState !== null} animationType="fade" onRequestClose={() => closeConfirm(false)}>
        <View style={{ flex: 1, backgroundColor: t.c.scrim, justifyContent: "center", alignItems: "center", padding: 16 }}>
          <Pressable accessibilityLabel="Cancel" style={StyleSheet.absoluteFill} onPress={() => closeConfirm(false)} />
          {confirmState ? (
            <View testID="confirm-sheet" accessibilityRole="alert" style={{ width: "100%", maxWidth: 420, backgroundColor: t.c.overlay, borderRadius: radius.sheet, padding: 20, gap: 6, ...elev(t.c.elev.sheet, t.c.line2) }}>
              <Txt variant="title" accessibilityRole="header">
                {confirmState.title}
              </Txt>
              {confirmState.message ? (
                <Txt variant="callout" tone="ink2">
                  {confirmState.message}
                </Txt>
              ) : null}
              {confirmState.detail ? (
                <View style={{ backgroundColor: t.c.s2, borderRadius: radius.small, padding: 10, marginTop: 6 }}>
                  <Txt variant="codeInline" selectable tone="ink2">
                    {confirmState.detail}
                  </Txt>
                </View>
              ) : null}
              <View style={{ gap: 8, marginTop: 14 }}>
                {/* A destructive confirm has no primary and Return does not confirm (9.3); the confirming button goes on top. */}
                <Button label={confirmState.confirmLabel} kind={confirmState.destructive ? "secondary" : "primary"} danger={confirmState.destructive} align="stretch" onPress={() => closeConfirm(true)} />
                <Button label="Cancel" kind="secondary" align="stretch" onPress={() => closeConfirm(false)} />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </UiContext.Provider>
  );
}

/** The overlay edge (and, on the web, the soft shadow) of a floating layer: one strong edge, level 2 or 3 (3.6). */
export function elev(shadow: string, edge: string): object {
  return Platform.OS === "web" ? { boxShadow: shadow } : { borderWidth: 1, borderColor: edge };
}

/** On iPhone the toast lives in a window-level overlay so it shows above formSheets; elsewhere it is an ordinary child. */
function ToastLayer({ children }: { children: ReactNode }) {
  if (Platform.OS === "ios") return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return <Fragment>{children}</Fragment>;
}
