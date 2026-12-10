// Ownership: A one-line bus so Settings, Alerts can tell the badge sync that something it reads changed (permission, subscription,
// the owner's badge switch) without the two sharing state.
const listeners = new Set<() => void>();
export const onPushSettingsChanged = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export const notifyPushSettingsChanged = (): void => listeners.forEach((l) => l());
