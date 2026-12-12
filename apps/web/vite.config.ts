import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The app talks to /ws on its own address; in development that goes to the realtime server.
    proxy: {
      "/ws": { target: `http://127.0.0.1:${process.env.SERVER_PORT ?? 8787}`, ws: true },
    },
  },
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        // zod ships a /* @__PURE__ */ comment Rollup can't use; harmless, but it looks like an error.
        if (warning.code === "INVALID_ANNOTATION" && warning.id?.includes("zod")) return;
        warn(warning);
      },
    },
  },
});
