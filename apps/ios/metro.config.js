// Ownership: Metro config for the Parley iPhone app (apps/ios); Expo's default config auto-detects the pnpm workspace.
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);
