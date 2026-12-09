import { defineConfig } from "vite";

// Tauri expects a fixed dev port and must not watch the Rust side.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: { target: "chrome105", outDir: "dist" },
});
