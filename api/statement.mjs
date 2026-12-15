// GET ?wallet&home -> the Monday statement for a Solana wallet.
import { statement } from "../lib/core.mjs";
import { send, query } from "../lib/http.mjs";
import { PublicKey } from "@solana/web3.js";
export default async function handler(req, res) {
  const q = query(req);
  try { new PublicKey(q.get("wallet") || ""); } catch { return send(res, 400, { error: "That isn't a Solana wallet address." }); }
  try { send(res, 200, await statement(q.get("wallet"), q.get("home") || "USD")); }
  catch (e) { send(res, 500, { error: String(e.message || e) }); }
}
