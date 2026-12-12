// Helpers for the dev and share scripts: run several programs as one, with tagged output.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Path of a package's CLI script, so we can run it with this same node binary (no PATH needed). */
export function binOf(pkg, name = pkg) {
  const dir = join(root, "node_modules", pkg);
  const { bin } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  return join(dir, typeof bin === "string" ? bin : bin[name]);
}

const children = [];
let stopping = false;

/**
 * Starts a program and prints its output with a colored [name] tag.
 * `onLine` can rewrite a line, or hide it by returning null.
 * When any program exits, all of them are stopped.
 */
export function start({ name, color, command = process.execPath, args, env = {}, onLine = (line) => line }) {
  const child = spawn(command, args, { cwd: root, env: { ...process.env, FORCE_COLOR: "1", ...env } });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buffered = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffered += chunk;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const shown = onLine(line);
        if (shown !== null) process.stdout.write(tag + shown + "\n");
      }
    });
  }
  child.on("error", (error) => {
    console.error(`${tag}could not start: ${error.message}`);
    stopAll(1);
  });
  child.on("exit", (code) => {
    if (!stopping) console.log(`${tag}exited with code ${code}`);
    stopAll(code ?? 0);
  });
  children.push(child);
  return child;
}

export function stopAll(code = 0) {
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

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
