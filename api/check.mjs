// GET ?reference&wallet&usdc&currency&home -> has the invoice been paid on Solana? If so, its exact value at that minute.
import { findPayment, valueAt, CLUSTER } from "../lib/core.mjs";
import { send, query } from "../lib/http.mjs";
export default async function handler(req, res) {
  const q = query(req);
  try {
    const ans = { reference: q.get("reference"), usdc: Number(q.get("usdc")), inv: { wallet: q.get("wallet") } };
    const p = await findPayment(ans);
    if (!p) return send(res, 200, { paid: false });
    const values = await valueAt(p.at, [q.get("currency") || "usd", q.get("home") || "usd"]);
    send(res, 200, { paid: true, ...p, values, cluster: CLUSTER });
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}
