import { startServer } from "./server";

const port = Number(process.env.PORT ?? 8787);
// Loopback only by default: in development the web app's dev server (Vite) proxies to it.
const host = process.env.HOST ?? "127.0.0.1";
// Set by `npm run share`: also serve the built web app.
const staticDir = process.env.STATIC_DIR;

const server = await startServer({ port, host, staticDir });
console.log(`Realtime server listening on ${server.url}`);
if (staticDir) console.log(`Serving the web app from ${staticDir}`);

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    void server.close().then(() => process.exit(0));
  });
}
