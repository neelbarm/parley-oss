// Ownership: The native side of "Add a file or photo…" — the two system pickers (nothing is read until the owner chooses),
// byte reading, SHA-256 and the upload POST. The photo picker is asked for compatible formats so HEIC arrives as JPEG;
// it also offers videos (50 MB cap).
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import type { PickedFile } from "./upload";
export { nativeShareIo } from "./picker.shared";

export async function pickFile(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
  const a = res.canceled ? null : res.assets[0];
  return a ? { uri: a.uri, name: a.name, mime: a.mimeType ?? "", size: a.size ?? null } : null;
}

export async function pickPhoto(): Promise<PickedFile | null> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: false,
    exif: false,
    quality: 1,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  const video = a.type === "video";
  return { uri: a.uri, name: a.fileName ?? (video ? "Video.mov" : "Photo.jpg"), mime: a.mimeType ?? (video ? "video/quicktime" : "image/jpeg"), size: a.fileSize ?? null };
}
