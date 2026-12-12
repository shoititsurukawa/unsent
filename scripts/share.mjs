// Shares the app with a temporary public link, so a friend anywhere can join.
//
// Builds the web app, runs the realtime server (which serves the built app), and opens a
// Cloudflare quick tunnel to it. Free, no account needed, and the link changes every time.
//
// Usage: node scripts/share.mjs [--verbose]   (--verbose shows cloudflared's own log)
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { binOf, root, start } from "./proc.mjs";

const port = process.env.SHARE_PORT ?? "8787";
const verbose = process.argv.includes("--verbose");

const cloudflared = findCloudflared();
if (!cloudflared) {
  console.error(
    [
      "cloudflared is not installed. Install it once with:",
      "",
      "  winget install --id Cloudflare.cloudflared",
      "",
      "then open a new terminal and run npm run share again.",
    ].join("\n"),
  );
  process.exit(1);
}

console.log("Building the web app...");
const build = spawnSync(process.execPath, [binOf("vite"), "build", "apps/web", "--logLevel", "warn"], {
  cwd: root,
  stdio: "inherit",
});
if (build.status !== 0) process.exit(build.status ?? 1);

start({
  name: "server",
  color: 35,
  args: [binOf("tsx"), "apps/server/src/index.ts"],
  env: { PORT: port, HOST: "127.0.0.1", STATIC_DIR: join(root, "apps", "web", "dist") },
  onLine: (line) => (line.includes("EADDRINUSE") ? `${line}\n  Port ${port} is busy: stop npm run dev first.` : line),
});

let announced = false;
start({
  name: "tunnel",
  color: 33,
  command: cloudflared,
  args: ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`],
  onLine: (line) => {
    const url = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (url && !announced) {
      announced = true;
      announce(url);
      return null;
    }
    return verbose || /\bERR\b/.test(line) ? line : null;
  },
});
console.log("Opening the tunnel...");

function announce(url) {
  const bar = "─".repeat(url.length + 4);
  console.log(
    [
      "",
      "  Send this link to your friend:",
      "",
      `  ┌${bar}┐`,
      `  │  ${url}  │`,
      `  └${bar}┘`,
      "",
      "  It can take up to a minute before the link opens.",
      "  Anyone with the link can join, so only send it to people you trust.",
      "  Press Ctrl+C to stop sharing.",
      "",
    ].join("\n"),
  );
}

/** cloudflared on PATH, or where the Windows installer puts it (PATH updates need a new terminal). */
function findCloudflared() {
  const candidates = [
    process.env.CLOUDFLARED,
    "cloudflared",
    join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "cloudflared", "cloudflared.exe"),
    join(process.env.ProgramFiles ?? "C:\\Program Files", "cloudflared", "cloudflared.exe"),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const result = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (!result.error && result.status === 0) return candidate;
  }
  return null;
}
