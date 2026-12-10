import { test } from "node:test";
import assert from "node:assert/strict";
import { handlePreviewRequest } from "../scripts/preview.mjs";

async function request(url, method = "GET") {
  const result = {};
  await handlePreviewRequest(
    { url, method },
    {
      writeHead(status, headers) {
        Object.assign(result, { status, headers });
      },
      end(body) {
        result.body = body;
      },
    },
  );
  return result;
}
test("home links resolve to a page rather than a filesystem directory", async () => {
  const response = await request("/index.html");
  assert.equal(response.status, 200);
  assert.match(
    response.body.toString(),
    /href="index.html"[^>]*aria-label="Legyn homepage"/,
  );
  assert.equal((await request("/")).status, 200);
  assert.equal((await request("/hunter/")).status, 200);
});
test("directory listings and private project files are never served", async () => {
  for (const url of [
    "/legyn-app/",
    "/.git/",
    "/.git/config",
    "/.env",
    "/hunter/schema.sql",
    "/hunter/migrations/",
    "/hunter/README.md",
    "/legyn-app/node_modules/",
    "/legyn-app/package.json",
    "/%2e%2e/etc/passwd",
    "/%252e%252e/.env",
  ]) {
    assert.equal((await request(url)).status, 404, url);
  }
});
test("only public assets and safe read methods are supported", async () => {
  const script = await request("/hunter/app.js");
  assert.equal(script.status, 200);
  assert.match(script.headers["Content-Type"], /javascript/);
  assert.equal(script.headers["X-Content-Type-Options"], "nosniff");
  assert.equal((await request("/index.html", "POST")).status, 405);
  assert.equal((await request("/%zz")).status, 400);
  assert.equal((await request("/index.html", "HEAD")).body, undefined);
});
