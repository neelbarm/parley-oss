// Ownership: Jest mocks for native-only modules used by the iPhone app.
require("react-native-gesture-handler/jestSetup");
// Minimal Reanimated stand-in: the library's own mock needs native worklets in Reanimated 4.7.
jest.mock("react-native-reanimated", () => {
  const { View, Text, ScrollView } = require("react-native");
  const builder = () => {
    const b = new Proxy(function () {}, { get: () => () => b, apply: () => b });
    return b;
  };
  const Animated = { View, Text, ScrollView, createAnimatedComponent: (C) => C };
  return {
    __esModule: true,
    default: Animated,
    ...Animated,
    useSharedValue: (v) => ({ value: v }),
    cancelAnimation: () => undefined,
    useAnimatedStyle: (fn) => fn(),
    withSpring: (v) => v,
    withTiming: (v) => v,
    withRepeat: (v) => v,
    withDelay: (_d, v) => v,
    withSequence: (...v) => v[v.length - 1],
    interpolateColor: (v, input, output) => (v >= input[input.length - 1] ? output[output.length - 1] : output[0]),
    useReducedMotion: () => false,
    Easing: { bezier: () => (t) => t, linear: (t) => t, ease: (t) => t, inOut: (f) => f },
    FadeIn: builder(),
    FadeInDown: builder(),
    FadeOut: builder(),
    ZoomIn: builder(),
    ZoomOut: builder(),
    LinearTransition: builder(),
  };
});
jest.mock("react-native-keyboard-controller", () => require("react-native-keyboard-controller/jest"));
jest.mock("react-native-enriched-markdown", () => require("react-native-enriched-markdown/jest"));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })) }));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: "compatible" },
}));
jest.mock("expo-crypto", () => ({
  digest: jest.fn(async () => new ArrayBuffer(32)),
  // Deterministic stand-in for SHA-256 hex in tests: "h" + length + first chars.
  digestStringAsync: jest.fn(async (_alg, data) => `h${data.length}${data.slice(0, 8)}`),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
}));
jest.mock("expo-clipboard", () => {
  let held = "";
  return {
    setStringAsync: jest.fn(async (v) => {
      held = v;
      return true;
    }),
    getStringAsync: jest.fn(async () => held),
    hasStringAsync: jest.fn(async () => held !== ""),
  };
});
jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning" },
}));
jest.mock("expo-sqlite/kv-store", () => {
  const mem = new Map();
  return {
    __esModule: true,
    default: {
      getItemSync: (k) => (mem.has(k) ? mem.get(k) : null),
      setItemSync: (k, v) => void mem.set(k, v),
      removeItemSync: (k) => mem.delete(k),
      getAllKeysSync: () => [...mem.keys()],
    },
  };
});
// RN's jest setup stubs AppState.currentState with a function; the app reads it as a string.
require("react-native").AppState.currentState = "active";
// Playback modules are native; tests drive the Playback store with fake engines instead.
jest.mock("expo-audio", () => ({
  createAudioPlayer: jest.fn(() => ({
    addListener: jest.fn(() => ({ remove: jest.fn() })),
    replace: jest.fn(),
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn(async () => undefined),
    isLoaded: false,
  })),
}));
jest.mock("expo-video", () => {
  const { View } = require("react-native");
  return {
    useVideoPlayer: jest.fn(() => ({ addListener: jest.fn(() => ({ remove: jest.fn() })), replace: jest.fn(), play: jest.fn(), pause: jest.fn() })),
    VideoView: View,
  };
});
