// Ownership: The demo room's stored files (made by scripts/make-demo-media.py, bundled with the app): version id → asset,
// resolved to a same-origin URL on the web and a local file on iPhone. Nothing here reaches the network.
import { Asset } from "expo-asset";
import { Platform } from "react-native";

/* eslint-disable @typescript-eslint/no-require-imports -- bundled assets are required by path */
const DEMO_FILES: Record<string, number> = {
  "sizes-v1": require("../../assets/demo/backup-sizes.png"),
  "chime-v1": require("../../assets/demo/nightly-chime.mp3"),
  "drillvid-v1": require("../../assets/demo/restore-drill.mp4"),
  "runbook-v1": require("../../assets/demo/restore-runbook.pdf"),
};
/* eslint-enable @typescript-eslint/no-require-imports */

export function hasDemoFile(versionId: string): boolean {
  return versionId in DEMO_FILES;
}

export async function demoFileUrl(versionId: string): Promise<string | null> {
  const mod = DEMO_FILES[versionId];
  if (mod === undefined) return null;
  const asset = Asset.fromModule(mod);
  if (Platform.OS !== "web" && !asset.localUri) await asset.downloadAsync().catch(() => undefined);
  return asset.localUri ?? asset.uri;
}
