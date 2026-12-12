import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "./server";
import { TestClient } from "./test-client";

let tempDir: string;
let server: RunningServer;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "unsent-static-"));
  const dist = join(tempDir, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<!doctype html><title>app</title>");
  await writeFile(join(dist, "assets", "app-abc123.js"), "console.log('app')");
  await writeFile(join(tempDir, "secret.txt"), "outside the web app folder");
  server = await startServer({ port: 0, staticDir: dist });
});

afterAll(async () => {
  await server.close();
  await rm(tempDir, { recursive: true, force: true });
});

/** A raw GET, so the path is sent exactly as written (fetch would clean it up). */
function get(path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: server.port, path, method: "GET" }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("serving the web app", () => {
  it("serves index.html at /", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.body).toContain("<title>app</title>");
  });

  it("serves hashed assets with a long cache", async () => {
    const res = await get("/assets/app-abc123.js");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(res.headers["cache-control"]).toContain("immutable");
  });

  it("answers app routes like /?room=x or /lobby with the app", async () => {
    expect((await get("/?room=lobby")).body).toContain("<title>app</title>");
    expect((await get("/lobby")).body).toContain("<title>app</title>");
  });

  it("returns 404 for a missing file", async () => {
    expect((await get("/assets/missing.js")).status).toBe(404);
  });

  it.each(["/../secret.txt", "/..%2fsecret.txt", "/..%5csecret.txt", "/assets/..%2f..%2fsecret.txt", "/%2e%2e%2fsecret.txt"])(
    "never serves files outside the folder: %s",
    async (path) => {
      const res = await get(path);
      expect(res.status).toBe(404);
      expect(res.body).not.toContain("outside the web app folder");
    },
  );

  it("still answers /health and WebSocket connections", async () => {
    expect(JSON.parse((await get("/health")).body)).toMatchObject({ ok: true });
    const client = await TestClient.connect(server.url);
    await client.sync();
    await client.close();
  });
});
