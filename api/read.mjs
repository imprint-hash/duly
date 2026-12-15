// POST {text, payer?, home?, known?[]} -> Duly's answer for one forwarded email.
import { readEmail, invoiceAnswer, newsletterAnswer, remember } from "../lib/core.mjs";
import { send, body } from "../lib/http.mjs";
export default async function handler(req, res) {
  try {
    const b = await body(req);
    if (!b.text || b.text.trim().length < 20) return send(res, 400, { error: "Paste or forward a whole email." });
    const who = b.payer || "anon:" + Math.random();
    for (const k of b.known || []) if (k.vendor && k.wallet) remember(who, k.vendor, k.wallet);
    const read = await readEmail(b.text);
    if (read.kind === "invoice" && read.invoice?.amount && read.invoice?.currency)
      return send(res, 200, { read, answer: await invoiceAnswer(read.invoice, { payer: who, home: b.home || "USD" }) });
    if (read.kind === "newsletter" && read.newsletter?.calls?.length)
      return send(res, 200, { read, answer: await newsletterAnswer(read.newsletter) });
    send(res, 200, { read, answer: { kind: "other", summary: read.summary } });
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}
