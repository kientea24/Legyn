import { createServer } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const siteRoot = fileURLToPath(new URL("../../", import.meta.url));
const publicFiles = new Set([
  "/index.html",
  "/community-built.html",
  ...[
    "cyberpunk-script.js",
    "cyberpunk-style.css",
    "projects.html",
    "projects-script.js",
    "projects-style.css",
    "mission-statement.html",
  ].map((name) => "/legyn-app/" + name),
  ...[
    "index.html",
    "app.js",
    "atmosphere.js",
    "board.js",
    "config.js",
    "data.js",
    "detail-view.js",
    "photo.js",
    "hunter.css",
    "detail.css",
    "hunter-mark.svg",
  ].map((name) => "/hunter/" + name),
]);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export async function handlePreviewRequest(request, response) {
  const finish = (status, body, extra = {}) => {
    response.writeHead(status, {
      ...headers,
      "Content-Type": "text/plain; charset=utf-8",
      ...extra,
    });
    response.end(request.method === "HEAD" ? undefined : body);
  };
  if (!["GET", "HEAD"].includes(request.method))
    return finish(405, "Method not allowed", { Allow: "GET, HEAD" });
  let url, pathname;
  try {
    url = new URL(request.url, "http://localhost");
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return finish(400, "Bad request");
  }
  if (pathname === "/hunter")
    return finish(301, "", { Location: "/hunter/" + url.search });
  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/hunter/") pathname = "/hunter/index.html";
  // Only explicitly public assets are served. No source folders or directory indexes.
  if (!publicFiles.has(pathname)) return finish(404, "Not found");
  try {
    const root = await realpath(siteRoot);
    const path = await realpath(resolve(root, "." + pathname));
    if (!path.startsWith(root + sep)) return finish(404, "Not found");
    const body = await readFile(path);
    finish(200, body, {
      "Content-Type": types[extname(path)],
      "Content-Length": body.length,
    });
  } catch {
    finish(404, "Not found");
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const arg = process.argv.find((value) => value.startsWith("--port="));
  const port = Number(arg?.slice(7) || process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Choose a port from 1 to 65535.");
  const server = createServer((req, res) => {
    void handlePreviewRequest(req, res);
  });
  server.listen(port, "127.0.0.1", () =>
    console.log(`Preview: http://127.0.0.1:${port}/index.html`),
  );
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
