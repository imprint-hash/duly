// Local server: the built site from dist/ plus the same /api handlers Vercel runs.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
const root = new URL("../dist/", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".woff2": "font/woff2" };
const port = +(process.env.PORT || 3400);
createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path.startsWith("/api/")) {
    try { const mod = await import(`../api/${path.slice(5).replace(/[^a-z]/g, "")}.mjs`); return mod.default(req, res); }
    catch { res.statusCode = 404; return res.end("no such api"); }
  }
  let file = join(root, path === "/" ? "index.html" : path);
  try { const b = await readFile(file); res.setHeader("content-type", types[extname(file)] || "application/octet-stream"); res.end(b); }
  catch { try { res.setHeader("content-type", "text/html"); res.end(await readFile(join(root, "index.html"))); } catch { res.statusCode = 404; res.end("build first"); } }
}).listen(port, () => console.log("http://localhost:" + port));
