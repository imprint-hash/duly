// For Siri / Apple Shortcuts: POST {text} (an invoice email) -> {say, open}.
// "say" is what Siri reads out; "open" opens the Phantom app with the checked payment ready for one tap.
import { readEmail, invoiceAnswer } from "../lib/core.mjs";
import { send, body } from "../lib/http.mjs";
const WEB = process.env.DULY_WEB || "https://duly-iota.vercel.app";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export default async function handler(req, res) {
  try {
    const b = await body(req);
    const text = String(b.text || "");
    if (text.trim().length < 20) return send(res, 200, { say: "I couldn't find an invoice. Copy the whole email first, then ask me again.", open: "" });
    const read = await readEmail(text);
    const inv = read.invoice;
    if (read.kind !== "invoice" || !inv?.amount || !inv?.currency) return send(res, 200, { say: "That doesn't look like an invoice.", open: "" });
    const a = await invoiceAnswer(inv, { payer: "anon:siri", home: b.home || "USD" });
    const amt = `${a.usdc.toFixed(2)} U S D C`;
    const lead = `${inv.vendor}${inv.number ? `, invoice ${inv.number}` : ""}: ${inv.amount} ${inv.currency}, that's ${amt} at today's CoinGecko rate.`;
    if (!a.pay) return send(res, 200, { say: `${lead} I'm holding this one. ${a.payee.note}`, open: "" });
    if (a.payee.status === "warn") return send(res, 200, { say: `${lead} Careful: the wallet changed since your last payment. Call ${inv.vendor} before paying. I'll open it for review.`, open: `${WEB}/#a=${b64({ a, s: "Invoice from " + inv.vendor })}` });
    const page = `${WEB}/?pay=1#a=${b64({ a, s: "Invoice from " + inv.vendor })}`;
    return send(res, 200, {
      say: `${lead} The wallet checks out and USDC is healthy. Opening Phantom, tap approve to pay.`,
      open: `https://phantom.app/ul/browse/${encodeURIComponent(page)}?ref=${encodeURIComponent(WEB)}`,
    });
  } catch (e) { send(res, 200, { say: "Duly couldn't read that right now. Try again in a minute.", open: "" }); }
}
