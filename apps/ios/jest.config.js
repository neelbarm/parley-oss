// Ownership: Jest config for the iPhone app: the iOS project (jest-expo iOS preset; pnpm-aware transform allowlist) runs every
// `*.test.ts(x)`; the web project (jest-expo web preset: react-native-web in jsdom, `.web.tsx` files) runs `*.web.test.tsx`,
// for checks that need the real web DOM (NEST: no button inside a button).
const { getWebPreset } = require("jest-expo/config/getPlatformPreset");

const transformIgnorePatterns = [
  "node_modules/(?!(\\.pnpm|((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|@legendapp/.*|@parley/.*|react-native-.*|convex))",
];
const WEB_TESTS = "\\.web\\.test\\.tsx?$";

const web = getWebPreset();
// Root-only options: Jest refuses them inside a project.
delete web.passWithNoTests;
delete web.watchPlugins;

module.exports = {
  projects: [
    {
      preset: "jest-expo/ios",
      setupFiles: ["./jest.setup.js"],
      testMatch: ["<rootDir>/src/__tests__/**/*.test.ts?(x)"],
      testPathIgnorePatterns: ["/node_modules/", "/__rsc_tests__/", WEB_TESTS],
      transformIgnorePatterns,
    },
    {
      ...web,
      rootDir: __dirname,
      // jest-expo depends on the jsdom environment; pnpm keeps it beside jest-expo, not in this package.
      testEnvironment: require.resolve("jest-environment-jsdom", { paths: [require.resolve("jest-expo/package.json")] }),
      setupFiles: [...web.setupFiles, "./jest.setup.web.js"],
      moduleNameMapper: {
        ...web.moduleNameMapper,
        // react-native-svg's web build asks for the old registry package; React Native 0.88 ships it as `asset-registry`.
        "^@react-native/assets-registry/registry$": web.moduleNameMapper["^react-native/asset-registry$"],
      },
      testMatch: ["<rootDir>/src/__tests__/**/*.web.test.ts?(x)"],
      transformIgnorePatterns,
    },
  ],
};
