// Ownership: Device key-value storage on iPhone — the Keychain via expo-secure-store (session + small prefs).
import * as SecureStore from "expo-secure-store";

export async function readItem(key: string): Promise<string | null> {
  return await SecureStore.getItemAsync(key);
}

export async function writeItem(key: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export async function deleteItem(key: string): Promise<void> {
  await SecureStore.deleteItemAsync(key);
}
