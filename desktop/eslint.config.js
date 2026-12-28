import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist", "src-tauri/target", "src/lib/bindings"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // The browser checks run under Node, and hand functions to the page to run there.
  {
    files: ["e2e/**/*.mjs", "app-tests/**/*.mjs"],
    languageOptions: { ecmaVersion: 2022, globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  // engine.ts is the interface's only bridge to the shell.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/engine.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@tauri-apps/api/core",
              message: "Call the shell through src/lib/engine.ts.",
            },
          ],
        },
      ],
    },
  },
);
