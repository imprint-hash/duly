export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}
export async function body(req) {
  if (req.body) return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  let s = ""; for await (const c of req) s += c;
  if (s.length > 200_000) throw new Error("Email too long");
  return s ? JSON.parse(s) : {};
}
export const query = (req) => new URL(req.url, "http://x").searchParams;
