// The engine: read an email, check it against CoinGecko and Solana, and build the reply.
// No money is ever held here. Payments go from the user's own wallet through a Solana Pay link.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
// Small base58 helpers so the server needs no Solana SDK.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58encode(bytes) {
  let n = 0n; for (const b of bytes) n = n * 256n + BigInt(b);
  let out = ""; while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
  return out;
}
function b58decode(str) {
  let n = 0n; for (const c of str) { const i = B58.indexOf(c); if (i < 0) throw new Error("bad base58"); n = n * 58n + BigInt(i); }
  const bytes = []; while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of str) { if (c === "1") bytes.unshift(0); else break; }
  return bytes;
}
export const isSolanaAddress = (a) => { try { return typeof a === "string" && a.length >= 32 && a.length <= 44 && b58decode(a).length === 32; } catch { return false; } };
const newReference = () => b58encode(randomBytes(32));

const secret = (env, file) => {
  if (process.env[env]) return process.env[env].trim();
  try { return readFileSync(`${homedir()}/.secrets/${file}`, "utf8").split("\n")[0].trim(); } catch { return ""; }
};
const SIGN_KEY = secret("DULY_SIGNING_KEY", "duly-sign.txt");
const CG_KEY = secret("COINGECKO_API_KEY", "coingecko-key.txt");
// AI: Google Gemini (OpenAI-compatible endpoint) if a key is set, else any OpenAI-compatible endpoint.
const GEMINI = secret("GEMINI_API_KEY", "gemini.txt");
const AI_KEY = GEMINI || secret("AI_API_KEY", "byteplus-ark.txt");
const AI_URL = process.env.AI_BASE_URL || (GEMINI ? "https://generativelanguage.googleapis.com/v1beta/openai" : "https://ark.ap-southeast.bytepluses.com/api/v3");
const AI_MODEL = process.env.AI_MODEL || (GEMINI ? "gemini-3.5-flash-lite" : "deepseek-v4-1-flash-261017");
export const CLUSTER = process.env.SOLANA_CLUSTER || "devnet";
export const RPC = process.env.SOLANA_RPC || (CLUSTER === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
// USDC: Circle's mainnet mint, or Circle's devnet test USDC.
export const USDC_MINT = CLUSTER === "mainnet" ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" : "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// ------------------------------------------------------------------ CoinGecko (Pro API)
const cache = new Map();
export async function cg(path, ttl = 60_000) {
  const url = "https://pro-api.coingecko.com/api/v3" + path;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  for (let i = 0; i < 3; i++) {
    let r;
    try { r = await fetch(url, { headers: { "x-cg-pro-api-key": CG_KEY, accept: "application/json" }, signal: AbortSignal.timeout(15000) }); }
    catch { await new Promise((s) => setTimeout(s, 800 * (i + 1))); continue; }
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 1200 * (i + 1))); continue; }
    if (!r.ok) throw new Error(`CoinGecko ${r.status} on ${path.split("?")[0]}`);
    const data = await r.json();
    cache.set(url, { at: Date.now(), data });
    return data;
  }
  throw new Error("CoinGecko is busy, try again in a minute");
}

// ------------------------------------------------------------------ AI (any OpenAI-compatible endpoint)
export async function aiJson(system, user) {
  const r = await fetch(AI_URL + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${AI_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, temperature: 0, response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user.slice(0, 12000) }] }),
  });
  const j = await r.json();
  const txt = j.choices?.[0]?.message?.content;
  if (!txt) throw new Error("AI did not answer: " + JSON.stringify(j).slice(0, 200));
  return JSON.parse(txt.replace(/^```json\s*|```\s*$/g, ""));
}

const READ = `You read one forwarded email for a small business that pays its bills in USDC on Solana.
Return JSON only:
{"kind":"invoice"|"newsletter"|"other",
 "invoice":{"vendor":string,"number":string|null,"amount":number,"currency":"ISO 4217 code like EUR","due":"YYYY-MM-DD"|null,"wallet":string|null,"vendorEmail":string|null,"items":string|null} | null,
 "newsletter":{"sender":string,"sentDate":"YYYY-MM-DD"|null,"calls":[{"coin":"name or ticker as written","stance":"buy"|"sell"|"hold"|"watch","quote":"<=15 words from the email"}]} | null,
 "summary":"one plain sentence about what this email is"}
Rules: an invoice asks for payment of a specific amount. wallet = a Solana address (base58, 32-44 chars) printed in the email, copied exactly, else null.
A newsletter recommends or discusses specific crypto assets. Never invent numbers or addresses.`;
export async function readEmail(text) {
  try { return { ...(await aiJson(READ + `\nToday is ${new Date().toISOString().slice(0, 10)}. Dates without a year are the next such date.`, text)), reader: "ai" }; }
  catch (e) { return { ...plainRead(text), reader: "rules", aiError: String(e.message).slice(0, 120) }; }
}

// Backup reader without AI: finds amount, currency, invoice number, due date and a Solana address.
const SYM = { "€": "EUR", "£": "GBP", "$": "USD", "₦": "NGN", "₹": "INR", "₱": "PHP", "¥": "JPY", "R$": "BRL", "KSh": "KES" };
export function plainRead(text) {
  const body = text.replace(/\r/g, "");
  const wallet = (body.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g) || []).find(isSolanaAddress) || null;
  let amount = null, currency = null;
  const code = body.match(/\b([A-Z]{3})\s?([\d.,]+\d)\b|([\d.,]+\d)\s?([A-Z]{3})\b/);
  const sym = body.match(/(R\$|KSh|[€£$₦₹₱¥])\s?([\d.,]+\d)/);
  const num = (s) => Number(s.replace(/,(?=\d{3}\b)/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  if (code) { currency = code[1] || code[4]; amount = num(code[2] || code[3]); }
  else if (sym) { currency = SYM[sym[1]]; amount = num(sym[2]); }
  const number = body.match(/invoice\s*(?:no\.?|number|#)?\s*#?\s*([A-Z0-9-]{2,})/i)?.[1] || null;
  const from = body.match(/^From:\s*(.+?)\s*(?:<([^>]+)>)?$/im);
  const dueRaw = body.match(/due(?: date)?:?\s*([^\n.]+)/i)?.[1];
  const dueD = dueRaw ? new Date(dueRaw.replace(/(\d+)(st|nd|rd|th)/, "$1")) : null;
  const isInvoice = !!(amount && /invoice|amount due|please pay|payment/i.test(body));
  const calls = isInvoice ? [] : [...body.matchAll(/\b(buy|buying|accumulate|add|sell|trim|watch|hold)\b[^.\n$]{0,30}?\$([A-Z]{2,8})\b/gi)].map((m) => ({
    coin: m[2], stance: /sell|trim/i.test(m[1]) ? "sell" : /watch/i.test(m[1]) ? "watch" : /hold/i.test(m[1]) ? "hold" : "buy",
    quote: m[0].slice(0, 80),
  }));
  const sent = body.match(/^Date:\s*(.+)$/im)?.[1];
  const sentD = sent ? new Date(sent) : null;
  if (!isInvoice && calls.length) return {
    kind: "newsletter", invoice: null,
    newsletter: { sender: from?.[1]?.replace(/"/g, "") || "Newsletter", sentDate: sentD && !isNaN(sentD) ? sentD.toISOString().slice(0, 10) : null, calls },
    summary: `Newsletter with ${calls.length} calls`,
  };
  return {
    kind: isInvoice ? "invoice" : "other",
    invoice: isInvoice ? { vendor: from?.[1]?.replace(/"/g, "") || "Supplier", number, amount, currency, due: dueD && !isNaN(dueD) ? dueD.toISOString().slice(0, 10) : null, wallet, vendorEmail: from?.[2] || null, items: null } : null,
    newsletter: null, summary: isInvoice ? `Invoice for ${currency} ${amount}` : "Not an invoice",
  };
}

// ------------------------------------------------------------------ money checks
export async function fx(currency) {
  const c = currency.toLowerCase();
  const p = await cg(`/simple/price?ids=usd-coin&vs_currencies=usd,${c}&include_last_updated_at=true`, 60_000);
  const v = p["usd-coin"]?.[c];
  if (!v) throw new Error(`CoinGecko has no ${currency.toUpperCase()} rate`);
  return { perUsdc: v, usdcUsd: p["usd-coin"].usd, at: p["usd-coin"].last_updated_at * 1000 };
}

// Is USDC the real token, and is it holding $1? Uses CoinGecko token data, tickers and price.
export async function usdcHealth() {
  const [info, mk] = await Promise.all([
    cg(`/onchain/networks/solana/tokens/${USDC_MAINNET}/info`, 600_000),
    cg(`/coins/markets?vs_currency=usd&ids=usd-coin`, 60_000),
  ]);
  const a = info.data.attributes, m = mk[0];
  const dev = m.current_price - 1;
  return {
    price: m.current_price, dev, ok: Math.abs(dev) < 0.005,
    verified: !!a.gt_verified, holders: a.holders?.count, score: Math.round(a.gt_score || 0),
    note: Math.abs(dev) < 0.005 ? `USDC is at $${m.current_price.toFixed(4)}` : `USDC is off its dollar: $${m.current_price.toFixed(4)}`,
  };
}

// Has this payer sent money to this wallet before? Looks for exact matches and look-alikes.
const lookalike = (a, b) => a !== b && a.slice(0, 4) === b.slice(0, 4) && a.slice(-4) === b.slice(-4);
export async function payeeCheck(payer, payee, vendor) {
  if (!payee) return { status: "missing", note: "No wallet address in the invoice. Ask the supplier for one." };
  if (!isSolanaAddress(payee)) { return { status: "invalid", note: "The wallet in the invoice is not a valid Solana address." }; }
  const known = (book.get(payer) || []).filter((p) => p.vendor.toLowerCase() === (vendor || "").toLowerCase());
  let seen = [];
  if (payer && !payer.startsWith("anon:")) {
    try {
      const t = await cg(`/onchain/networks/solana/wallets/${payer}/transfers`, 120_000);
      seen = (t.data || []).map((x) => x.attributes).filter((x) => x.direction === "out");
    } catch { /* wallet history is a bonus check */ }
  }
  const paidBefore = seen.filter((x) => x.to_address === payee);
  const twin = seen.find((x) => lookalike(x.to_address, payee)) || known.find((k) => lookalike(k.wallet, payee));
  const changed = known.length && !known.some((k) => k.wallet === payee);
  if (twin) return { status: "danger", note: `This address only LOOKS like one you've paid before (${short(twin.to_address || twin.wallet)}). Classic invoice scam. Don't pay.` };
  if (changed) return { status: "warn", note: `${vendor}'s wallet changed since your last payment (was ${short(known[0].wallet)}). That's the #1 invoice scam. Confirm by phone before paying.` };
  if (paidBefore.length || known.length) return { status: "ok", note: `Same wallet you've paid before${paidBefore[0] ? ` (last on ${paidBefore[0].block_timestamp.slice(0, 10)})` : ""}.` };
  return { status: "new", note: `First payment to this wallet. Check it with ${vendor || "the supplier"} once; next time we'll remember it.` };
}
export const short = (a = "") => a.slice(0, 4) + "…" + a.slice(-4);

// Remembered suppliers per payer (in memory; persisted by the server).
export const book = new Map();
export function remember(payer, vendor, wallet) {
  const list = book.get(payer) || [];
  if (!list.some((x) => x.vendor === vendor && x.wallet === wallet)) list.push({ vendor, wallet, at: Date.now() });
  book.set(payer, list);
}


// Payment links are signed, so a forged link (someone else's wallet dressed up as a Duly reply) is rejected.
const signed = (a) => JSON.stringify([a.id, a.usdc, a.reference, a.inv?.wallet, a.inv?.vendor, a.inv?.amount, a.inv?.currency, a.payee?.status, a.cluster, a.memo]);
export const sign = (a) => createHmac("sha256", SIGN_KEY).update(signed(a)).digest("base64url");
export function verify(a) {
  if (!a?.sig || !SIGN_KEY) return false;
  const x = Buffer.from(sign(a)), y = Buffer.from(String(a.sig));
  return x.length === y.length && timingSafeEqual(x, y) && Date.now() - a.createdAt < 30 * 86400_000;
}

// ------------------------------------------------------------------ the invoice answer
export async function invoiceAnswer(inv, { payer, home = "USD" } = {}) {
  const [rate, homeRate, health, payee] = await Promise.all([
    fx(inv.currency), fx(home), usdcHealth(), payeeCheck(payer, inv.wallet, inv.vendor),
  ]);
  const usdc = Math.ceil((inv.amount / rate.perUsdc) * 100) / 100;
  const reference = newReference();
  const id = randomBytes(6).toString("hex");
  const memo = `Invoice ${inv.number || id} ${inv.vendor}`.slice(0, 60);
  const pay = payee.status === "danger" || payee.status === "invalid" || payee.status === "missing" || !health.ok ? null :
    `solana:${inv.wallet}?amount=${usdc}&spl-token=${USDC_MINT}&reference=${reference}&label=${encodeURIComponent(inv.vendor)}&message=${encodeURIComponent(memo)}&memo=${encodeURIComponent(memo)}`;
  const out = {
    id, kind: "invoice", inv, usdc, reference, memo, pay, cluster: CLUSTER,
    rate: { currency: inv.currency.toUpperCase(), perUsdc: rate.perUsdc, at: rate.at },
    home: { currency: home.toUpperCase(), value: usdc * homeRate.perUsdc },
    health, payee, createdAt: Date.now(), status: pay ? "ready" : "held",
  };
  out.sig = sign(out);
  return out;
}

// ------------------------------------------------------------------ payment check (Solana Pay reference)
async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
export async function findPayment(ans) {
  const sigs = await rpc("getSignaturesForAddress", [ans.reference, { limit: 5 }]);
  const ok = sigs.find((s) => !s.err);
  if (!ok) return null;
  const tx = await rpc("getTransaction", [ok.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  const post = tx?.meta?.postTokenBalances || [], pre = tx?.meta?.preTokenBalances || [];
  const got = post.filter((b) => b.owner === ans.inv.wallet && b.mint === USDC_MINT).reduce((s, b) => {
    const before = pre.find((p) => p.accountIndex === b.accountIndex)?.uiTokenAmount.uiAmount || 0;
    return s + (b.uiTokenAmount.uiAmount - before);
  }, 0);
  return { signature: ok.signature, at: (ok.blockTime || Date.now() / 1000) * 1000, received: Math.round(got * 100) / 100, full: got + 0.0001 >= ans.usdc };
}

// Exact value of the payment at the minute it was made, in the invoice currency and the user's currency.
export async function valueAt(ts, currencies) {
  const from = Math.floor(ts / 1000) - 3600, to = Math.floor(ts / 1000) + 600;
  const out = {};
  for (const c of [...new Set(currencies.map((x) => x.toLowerCase()))]) {
    try {
      const ch = await cg(`/coins/usd-coin/market_chart/range?vs_currency=${c}&from=${from}&to=${to}`, 3_600_000);
      const pts = ch.prices || [];
      const near = pts.reduce((b, p) => (Math.abs(p[0] - ts) < Math.abs(b[0] - ts) ? p : b), pts[0] || [ts, null]);
      out[c.toUpperCase()] = near[1];
    } catch { out[c.toUpperCase()] = null; }
  }
  return out;
}

// ------------------------------------------------------------------ newsletter receipts
export async function newsletterAnswer(nl) {
  const sent = nl.sentDate ? new Date(nl.sentDate + "T12:00:00Z") : null;
  const rows = [];
  for (const call of (nl.calls || []).slice(0, 6)) {
    try {
      const s = await cg(`/search?query=${encodeURIComponent(call.coin)}`, 3_600_000);
      const coin = s.coins?.[0]; if (!coin) continue;
      const now = (await cg(`/simple/price?ids=${coin.id}&vs_currencies=usd&include_24hr_change=true`, 60_000))[coin.id];
      let then = null;
      if (sent) {
        const d = sent.toISOString().slice(0, 10).split("-").reverse().join("-");
        then = (await cg(`/coins/${coin.id}/history?date=${d}&localization=false`, 86_400_000)).market_data?.current_price?.usd ?? null;
      }
      let why = null;
      try { const ins = await cg(`/insights?coin_id=${coin.id}`, 600_000); why = ins?.[0] ? { title: ins[0].title, text: ins[0].description, at: ins[0].posted_at } : null; } catch {}
      rows.push({ ...call, id: coin.id, name: coin.name, symbol: coin.symbol, image: coin.thumb, now: now?.usd, then, change: then ? now.usd / then - 1 : null, why });
    } catch {}
  }
  return { id: randomBytes(6).toString("hex"), kind: "newsletter", nl, rows, createdAt: Date.now() };
}

// ------------------------------------------------------------------ Monday statement for a wallet
export async function statement(wallet, home = "USD") {
  const [bal, pnl, homeRate] = await Promise.all([
    cg(`/onchain/wallets/${wallet}/balances?networks=solana`, 300_000),
    cg(`/onchain/wallets/${wallet}/pnl?networks=solana`, 300_000).catch(() => null),
    fx(home),
  ]);
  const a = bal.data.attributes;
  const held = (a.balances || []).filter((t) => t.network === "solana").map((t) => ({
    address: t.token_type === "native" ? null : t.address, symbol: t.symbol, name: t.name, coin: t.coingecko_coin_id,
    amount: Number(t.balance || 0), usd: Number(t.value_usd || 0), change24h: Number(t.h24_price_change_percentage || 0),
    liquidity: Number(t.total_reserve_in_usd || 0),
  })).filter((t) => t.usd >= 1).sort((x, y) => y.usd - x.usd).slice(0, 8);
  const flags = [];
  for (const t of held) {
    if (!t.address || t.address === USDC_MAINNET) continue;
    try {
      const [hc, info] = await Promise.all([
        cg(`/onchain/networks/solana/tokens/${t.address}/holders_chart?days=7`, 3_600_000).catch(() => null),
        cg(`/onchain/networks/solana/tokens/${t.address}/info`, 3_600_000).catch(() => null),
      ]);
      const list = hc?.data?.attributes?.token_holders_list || [];
      const holders7d = list.length > 1 ? list[list.length - 1][1] / list[0][1] - 1 : null;
      const top10 = Number(info?.data?.attributes?.holders?.distribution_percentage?.top_10 || 0);
      const liq = t.liquidity;
      const notes = [];
      if (holders7d != null && holders7d < -0.05) notes.push(`holders down ${Math.round(-holders7d * 100)}% this week`);
      if (top10 > 60) notes.push(`top 10 wallets own ${Math.round(top10)}%`);
      if (liq && t.usd > liq * 0.02) notes.push(`you hold ${Math.round((t.usd / liq) * 100)}% of all its trading liquidity, so selling it would move the price`);
      t.holders7d = holders7d; t.top10 = top10;
      if (notes.length) flags.push({ symbol: t.symbol, notes });
    } catch {}
  }
  const total = Number(a.total_value_usd || held.reduce((s, t) => s + t.usd, 0));
  const pa = pnl?.data?.attributes;
  return {
    wallet, total, home: { currency: home.toUpperCase(), value: total / homeRate.usdcUsd * homeRate.perUsdc },
    held, flags, pnl: pa ? { realized: Number(pa.total_realized_pnl_usd || 0), unrealized: Number(pa.total_unrealized_pnl_usd || 0) } : null,
  };
}
