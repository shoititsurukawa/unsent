// Starts the realtime server and the web app together.
// Usage: node scripts/dev.mjs [--lan]   (--lan makes the web app reachable from phones on your Wi-Fi)
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lan = process.argv.includes("--lan");

/** Path of a package's CLI script, so we can run it with this same node binary (no PATH needed). */
function binOf(pkg, name = pkg) {
  const dir = join(root, "node_modules", pkg);
  const { bin } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  return join(dir, typeof bin === "string" ? bin : bin[name]);
}

// The web app's dev server proxies /ws to this port (see apps/web/vite.config.ts).
// Set explicitly so a PORT variable meant for something else can't move the server.
const serverPort = process.env.SERVER_PORT ?? "8787";

const tasks = [
  {
    name: "server",
    color: 35,
    args: [binOf("tsx"), "watch", "--clear-screen=false", "apps/server/src/index.ts"],
    env: { PORT: serverPort },
  },
  { name: "web", color: 36, args: [binOf("vite"), "apps/web", ...(lan ? ["--host"] : [])], env: {} },
];

let stopping = false;

const children = tasks.map(({ name, color, args, env }) => {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, FORCE_COLOR: "1", ...env } });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buffered = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffered += chunk;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(tag + line + "\n");
    });
  }
  child.on("exit", (code) => {
    if (!stopping) console.log(`${tag}exited with code ${code}`);
    shutdown(code ?? 0);
  });
  return child;
});

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || child.pid === undefined) continue;
    // On Windows, kill the whole tree (tsx watch runs the server in a child process).
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 500);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
