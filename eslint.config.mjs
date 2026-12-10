/**
 * Ownership: Root ESLint flat config (`eslint.config.mjs`).
 * Enforces strict TypeScript discipline (no `any`), unused-vars hygiene,
 * and zero React/DOM/React Native imports inside `packages/core`.
 * Resolves ESLint/TS-ESLint from `@parley/lint` so TS 6.0 API is isolated
 * from the repo's TypeScript 7.0.2 compiler.
 */

import { createRequire } from "node:module";

const require = createRequire(
  new URL("./tools/lint/package.json", import.meta.url),
);
const js = require("@eslint/js");
const globals = require("globals");
const tseslint = require("typescript-eslint");

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "convex/_generated/**",
      "apps/mac/src-tauri/target/**",
      "apps/mac/src-tauri/gen/**",
      "apps/mac/.spike/**",
      ".spike/**",
      ".local/**",
      "apps/ios/.expo/**",
      "apps/ios/dist-*/**",
      // Design mocks and their build scripts (browser and node globals, throwaway code); not product code.
      "design/directions/v6/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        ...globals.es2022,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": "off",
    },
  },
  {
    files: ["packages/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "react",
                "react/*",
                "react-dom",
                "react-dom/*",
                "react-native",
                "react-native/*",
                "expo*",
                "@tauri-apps/*",
              ],
              message:
                "packages/core must remain pure TypeScript with no React/DOM/RN/Tauri imports.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/ios/*.config.js", "apps/ios/jest.setup.js", "apps/ios/jest.setup.web.js"],
    languageOptions: { sourceType: "commonjs", globals: { ...globals.node, ...globals.jest } },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    files: ["eslint.config.mjs", "scripts/**/*.mjs", "apps/mac/scripts/**/*.mjs", "apps/ios/scripts/**/*.mjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
);
