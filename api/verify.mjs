// POST {answer} -> was this payment card issued by Duly?
import { verify } from "../lib/core.mjs";
import { send, body } from "../lib/http.mjs";
export default async function handler(req, res) {
  try { const b = await body(req); send(res, 200, { ok: verify(b.answer) }); } catch (e) { send(res, 400, { ok: false }); }
}
