// Ownership: The web side of "Add a file or photo…" — the browser's file inputs (through the Expo pickers). Bytes are
// read from the picked File itself: fetching its blob: URL would need `blob:` in the CSP's connect-src, which stays
// strict. SHA-256 and the upload POST are the same as on iPhone.
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { nativeShareIo as shared } from "./picker.shared";
import type { PickedFile, ShareDeps } from "./upload";

// At most one picked file waits to be read: a new pick means the last one was abandoned (a precheck sentence, or the owner
// changed the owner's mind), so its File is dropped and its blob: URL revoked. A read file is let go the same way.
const files = new Map<string, File>();

function letGo(uri: string) {
  files.delete(uri);
  if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
}

function keep(uri: string, file: File | undefined) {
  for (const old of [...files.keys()]) if (old !== uri) letGo(old);
  if (file) files.set(uri, file);
}

export async function pickFile(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: false });
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  keep(a.uri, a.file);
  return { uri: a.uri, name: a.name, mime: a.mimeType ?? a.file?.type ?? "", size: a.size ?? a.file?.size ?? null };
}

export async function pickPhoto(): Promise<PickedFile | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsMultipleSelection: false, exif: false, quality: 1 });
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  keep(a.uri, a.file);
  const video = a.type === "video";
  return {
    uri: a.uri,
    name: a.fileName ?? a.file?.name ?? (video ? "Video.mov" : "Photo.jpg"),
    mime: a.mimeType ?? a.file?.type ?? (video ? "video/quicktime" : "image/jpeg"),
    size: a.fileSize ?? a.file?.size ?? null,
  };
}

export const nativeShareIo: Pick<ShareDeps, "readBytes" | "sha256" | "post"> = {
  ...shared,
  readBytes: async (uri) => {
    const file = files.get(uri);
    if (!file) return shared.readBytes(uri);
    try {
      return new Uint8Array(await file.arrayBuffer());
    } finally {
      letGo(uri);
    }
  },
};
