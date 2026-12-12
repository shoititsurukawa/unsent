/**
 * Serves the built web app (apps/web/dist), so one server and one port is all that is
 * needed to share the app. Only files inside the folder are ever served.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

export type StaticHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createStaticHandler(dir: string): StaticHandler {
  const root = resolve(dir);
  const assetsDir = join(root, "assets") + sep;

  async function fileAt(path: string): Promise<{ path: string; size: number } | null> {
    const stats = await stat(path).catch(() => null);
    if (stats?.isFile()) return { path, size: stats.size };
    if (stats?.isDirectory()) return fileAt(join(path, "index.html"));
    return null;
  }

  return async (req, res) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    } catch {
      return notFound(res);
    }
    const requested = resolve(root, `.${pathname}`);
    if (pathname.includes("\0") || (requested !== root && !requested.startsWith(root + sep))) return notFound(res);

    // Paths without a file extension (like /lobby) get the app itself.
    const file = (await fileAt(requested)) ?? (extname(pathname) ? null : await fileAt(join(root, "index.html")));
    if (!file) return notFound(res);

    res.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(file.path).toLowerCase()] ?? "application/octet-stream",
      "content-length": file.size,
      // Vite puts a content hash in asset file names, so they can be cached forever.
      "cache-control": file.path.startsWith(assetsDir) ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file.path)
      .on("error", () => res.destroy())
      .pipe(res);
  };
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not found\n");
}
