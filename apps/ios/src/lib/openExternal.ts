// Ownership: Opens an outside https page the owner confirmed. On the web: a plain new tab with no opener and no referrer, so the
// page can't reach back and redirect the Parley tab (expo-web-browser's web popup keeps `window.opener`). On iPhone: the
// in-app browser (SFSafariViewController), which has no opener to begin with.
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";

export async function openExternal(url: string): Promise<void> {
  if (Platform.OS === "web") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await WebBrowser.openBrowserAsync(url);
}
