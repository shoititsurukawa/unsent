// Starts the realtime server and the web app together.
// Usage: node scripts/dev.mjs [--lan]   (--lan makes the web app reachable from phones on your Wi-Fi)
import { binOf, start } from "./proc.mjs";

const lan = process.argv.includes("--lan");

// The web app's dev server proxies /ws to this port (see apps/web/vite.config.ts).
// Set explicitly so a PORT variable meant for something else can't move the server.
const serverPort = process.env.SERVER_PORT ?? "8787";

start({
  name: "server",
  color: 35,
  args: [binOf("tsx"), "watch", "--clear-screen=false", "apps/server/src/index.ts"],
  env: { PORT: serverPort },
});
start({ name: "web", color: 36, args: [binOf("vite"), "apps/web", ...(lan ? ["--host"] : [])] });
