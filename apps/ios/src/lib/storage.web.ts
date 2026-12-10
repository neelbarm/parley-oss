// Ownership: Web storage for the session and small prefs. Hosted build: localStorage (pairing survives closing the app);
// dev preview: sessionStorage (ends with the tab). Keys are namespaced `parley:`. Never used on iPhone.
import { webStore } from "./webStore";

/** `parley.session.v1` becomes `parley:session.v1`; anything else gets the prefix as is. */
export function namespaced(key: string): string {
  return `parley:${key.startsWith("parley.") ? key.slice("parley.".length) : key}`;
}

export async function readItem(key: string): Promise<string | null> {
  try {
    return webStore()?.getItem(namespaced(key)) ?? null;
  } catch {
    return null;
  }
}

export async function writeItem(key: string, value: string): Promise<void> {
  try {
    webStore()?.setItem(namespaced(key), value);
  } catch {
    // Quota or privacy mode: the pairing then lasts until the page closes.
  }
}

export async function deleteItem(key: string): Promise<void> {
  try {
    webStore()?.removeItem(namespaced(key));
  } catch {
    // Nothing to remove.
  }
}
