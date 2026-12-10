// Ownership: Babel config for the Parley iPhone app (apps/ios). babel-preset-expo adds the Worklets plugin for Reanimated 4.
module.exports = function (api) {
  api.cache(true);
  return { presets: ["babel-preset-expo"] };
};
