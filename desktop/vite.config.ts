import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The dev server is only ever reached by the desktop shell's webview, never over a network.
// 5174, not Vite's 5173, so it can run beside Learning Corner's dev server.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5174, strictPort: true },
  build: { 
    target: "es2022", 
    sourcemap: true,
    chunkSizeWarningLimit: 1000
  },
  // The browser checks and the release tests have runners of their own: `npm test` never
  // collects them (the release tests run only by name, ADR-0018).
  test: { exclude: [...configDefaults.exclude, "e2e/**", "app-tests/**"] },
});
