import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { Buffer } from "buffer";
import { SAMPLES, KNOWN_DEMO, NEWSLETTER } from "./samples";

(globalThis as any).Buffer = Buffer;
const $ = (s: string) => document.querySelector(s) as HTMLElement;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const CURRENCIES = ["USD", "EUR", "GBP", "INR", "PHP", "NGN", "KES", "BRL", "MXN", "IDR", "ZAR", "CAD", "AUD", "JPY", "TRY", "AED"];
const money = (v: number, c: string, d = 2) => { try { return new Intl.NumberFormat("en", { style: "currency", currency: c, maximumFractionDigits: d }).format(v); } catch { return `${c} ${v.toFixed(d)}`; } };
const usdc = (v: number) => v.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const b64url = (t: string) => btoa(String.fromCharCode(...new TextEncoder().encode(t))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const short = (a = "") => a.slice(0, 4) + "…" + a.slice(-4);

let cfg = { cluster: "devnet", usdcMint: "", rpc: "", inbox: null as string | null };
let wallet: PublicKey | null = null;
let home = localStorage.getItem("duly.home") || guessHome();
type Known = { vendor: string; wallet: string; at: number };
let known: Known[] = JSON.parse(localStorage.getItem("duly.known") || "null") ?? KNOWN_DEMO;
let current: any = null;
let poll: number | undefined;

function guessHome() { const r = (navigator.language.split("-")[1] || "US").toUpperCase(); return ({ GB: "GBP", IN: "INR", NG: "NGN", PH: "PHP", KE: "KES", BR: "BRL", MX: "MXN", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR" } as any)[r] || "USD"; }
function saveKnown() { localStorage.setItem("duly.known", JSON.stringify(known)); renderKnown(); }
async function api(path: string, init?: RequestInit) {
  const r = await fetch(path, init); const j = await r.json().catch(() => ({ error: "Bad response" }));
  if (!r.ok || j.error) throw new Error(j.error || "Request failed"); return j;
}

// ------------------------------------------------------------------ inbox
function renderSamples(active?: string) {
  $("#samples").innerHTML = SAMPLES.map((s) => `
    <button class="mail" data-id="${s.id}" aria-pressed="${s.id === active}">
      <span class="from">${esc(s.from)} <span>${esc(s.when)}</span></span>
      <span class="subj">${esc(s.subject)}</span>
      <span class="snip">${esc(s.snippet)}</span>
    </button>`).join("");
  document.querySelectorAll<HTMLButtonElement>(".mail").forEach((b) => b.onclick = () => { renderSamples(b.dataset.id); forward(SAMPLES.find((s) => s.id === b.dataset.id)!.text, SAMPLES.find((s) => s.id === b.dataset.id)!.subject); });
}
$("#try-news").onclick = () => forward(NEWSLETTER, "3 coins to own into 2027");
$("#send-raw").onclick = () => { const t = ($("#raw") as HTMLTextAreaElement).value; forward(t, t.match(/^Subject:\s*(.+)$/im)?.[1] || "your email"); };

async function forward(text: string, subject: string) {
  clearInterval(poll);
  $("#reply").innerHTML = `<div class="email-head"><span class="meta">duly@ → you · just now</span><span class="subject">Re: ${esc(subject)}</span></div><p class="loading">Reading the email, checking CoinGecko and Solana…</p>`;
  try {
    const r = await api("/api/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, payer: wallet?.toBase58(), home, known }) });
    current = r.answer;
    if (r.answer.kind === "invoice") renderInvoice(r.answer, subject);
    else if (r.answer.kind === "newsletter") renderNewsletter(r.answer, subject);
    else $("#reply").innerHTML = head(subject) + `<p>This doesn't look like a bill or a coin tip. ${esc(r.answer.summary || "")}</p><p class="hint">Duly answers invoices and newsletters that recommend coins.</p>`;
  } catch (e: any) { $("#reply").innerHTML = head(subject) + `<p class="err">${esc(e.message)}</p>`; }
}
const head = (subject: string) => `<div class="email-head"><span class="meta">duly@ → you · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span><span class="subject">Re: ${esc(subject)}</span></div>`;

// ------------------------------------------------------------------ invoice reply
function renderInvoice(a: any, subject: string) {
  const inv = a.inv;
  const p = a.payee;
  const cls = { ok: "ok", new: "ok", warn: "warn", danger: "bad", invalid: "bad", missing: "bad" }[p.status as string] || "ok";
  const icon = cls === "ok" ? "✓" : "!";
  $("#reply").innerHTML = head(subject) + `
    <div class="amount">
      <span class="from">${esc(inv.vendor)}${inv.number ? ` · invoice ${esc(inv.number)}` : ""}${inv.due ? ` · due ${new Date(inv.due + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : ""}</span>
      <span class="usdc">${usdc(a.usdc)} <small>USDC</small></span>
      <span class="from">= ${money(inv.amount, a.rate.currency)} at today's rate (1 USDC = ${a.rate.perUsdc.toFixed(4)} ${a.rate.currency}, ${new Date(a.rate.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})${a.home.currency !== a.rate.currency ? ` · ≈ ${money(a.home.value, a.home.currency, 0)}` : ""}</span>
    </div>
    <details class="read" open><summary>What Duly read from the email</summary>
      <dl class="fields">${[["Supplier", inv.vendor], ["Invoice", inv.number], ["Amount", inv.amount != null ? money(inv.amount, a.rate.currency) : null], ["Due", inv.due], ["Pay to", inv.wallet]].map(([k, v]) => `<dt>${k}</dt><dd class="${v ? "" : "missing"}">${v ? esc(v) : "not found in the email"}</dd>`).join("")}</dl>
    </details>
    <ul class="checks">
      <li class="check ${cls}"><span class="dot">${icon}</span><span><b>${p.status === "warn" ? "Wallet changed. Hold this payment." : p.status === "danger" ? "Look-alike wallet. Don't pay." : p.status === "new" ? "New wallet" : p.status === "ok" ? "Known wallet" : "No valid wallet"}</b> ${esc(p.note)}<span class="src">to ${esc(inv.wallet ? short(inv.wallet) : "—")} · checked against your payment history (CoinGecko wallet transfers)</span><span class="limit">What Duly can't know: whether ${esc(inv.vendor)} really sent this email. A known wallet means you've paid it before, not that the invoice is genuine.</span></span></li>
      <li class="check ${a.health.ok ? "ok" : "bad"}"><span class="dot">${a.health.ok ? "✓" : "!"}</span><span><b>${a.health.ok ? "USDC is healthy" : "USDC is off its dollar"}</b> ${esc(a.health.note)}, verified token, ${(a.health.holders / 1e6).toFixed(1)}M holders<span class="src">CoinGecko price, token info and trust score ${a.health.score}/100</span></span></li>
    </ul>
    <div class="quote-box"><span>Quote from CoinGecko at <b>${new Date(a.rate.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b>, valid for <b id="valid">15:00</b></span><span>Network fee ≈ 0.000005 SOL${p.status === "new" ? " · plus ≈ 0.002 SOL once if the supplier has no USDC account yet" : ""}</span><span>Duly charges nothing in this demo.</span></div>
    <div class="pay-row" id="pay-row">${a.pay ? `
      ${p.status === "warn" ? `<label class="hint"><input type="checkbox" id="confirm" /> I called ${esc(inv.vendor)} and confirmed this new wallet</label>` : ""}
      <button class="btn big" id="pay" ${p.status === "warn" ? "disabled" : ""}>Pay ${usdc(a.usdc)} USDC with Phantom</button>
      <a class="hint" href="https://dial.to/?action=${encodeURIComponent("solana-action:" + location.origin + "/api/action?d=" + b64url(JSON.stringify(a)))}${a.cluster === "mainnet" ? "" : "&cluster=devnet"}" target="_blank" rel="noopener">open as a Solana Blink</a>
      <a class="hint" href="https://phantom.app/ul/browse/${encodeURIComponent(location.origin + "/?pay=1#a=" + b64url(JSON.stringify({ a, s: subject })))}?ref=${encodeURIComponent(location.origin)}">open in the Phantom app</a>
      <a class="hint" href="${a.pay}">or a mobile wallet (Solana Pay)</a>` : `<p class="err">Duly held this payment. ${esc(p.note)}</p>`}
    </div>
    <p class="status" id="pay-status">${a.cluster !== "mainnet" ? `Demo runs on Solana ${esc(a.cluster)} with test USDC.` : ""}</p>
    <div id="receipt"></div>`;
  const pay = document.getElementById("pay") as HTMLButtonElement | null;
  const conf = document.getElementById("confirm") as HTMLInputElement | null;
  if (conf && pay) conf.onchange = () => (pay.disabled = !conf.checked);
  if (pay) pay.onclick = () => payInvoice(a);
  // Quotes expire after 15 minutes; then the button asks for a fresh rate.
  clearInterval((window as any).__q);
  (window as any).__q = setInterval(() => {
    const left = a.createdAt + 15 * 60_000 - Date.now(); const el = document.getElementById("valid"); if (!el) return clearInterval((window as any).__q);
    if (left <= 0) { el.textContent = "expired"; clearInterval((window as any).__q); if (pay) { pay.disabled = true; pay.textContent = "Quote expired. Forward the email again for a fresh rate"; } return; }
    el.textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
  }, 1000);
}

async function payInvoice(a: any) {
  const status = $("#pay-status"); const btn = document.getElementById("pay") as HTMLButtonElement;
  try {
    const w = wallet || (await connect()); if (!w) return;
    btn.disabled = true; status.textContent = "Preparing the payment…";
    const conn = new Connection(cfg.rpc, "confirmed");
    const mint = new PublicKey(cfg.usdcMint), to = new PublicKey(a.inv.wallet);
    const fromAta = getAssociatedTokenAddressSync(mint, w), toAta = getAssociatedTokenAddressSync(mint, to);
    const transfer = createTransferCheckedInstruction(fromAta, mint, toAta, w, BigInt(Math.round(a.usdc * 1e6)), 6);
    transfer.keys.push({ pubkey: new PublicKey(a.reference), isSigner: false, isWritable: false });
    const tx = new Transaction()
      .add(createAssociatedTokenAccountIdempotentInstruction(w, toAta, to, mint))
      .add(transfer)
      .add(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(a.memo, "utf8") }));
    tx.feePayer = w; tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    // Check the balance first so the user gets a clear message instead of a stuck popup.
    const bal = await conn.getTokenAccountBalance(fromAta).then((r) => r.value.uiAmount ?? 0).catch(() => 0);
    if (bal < a.usdc) throw new Error(`insufficient: this wallet has ${bal} USDC on ${cfg.cluster}`);
    status.textContent = "Approve it in Phantom…";
    // Sign in Phantom, then Duly sends it to the right Solana network itself (works even if Phantom is set to another network).
    const signed = await phantom().signTransaction(tx);
    const signature = await conn.sendRawTransaction(signed.serialize());
    status.textContent = `Sent. Waiting for Solana to confirm… (${short(signature)})`;
    watch(a);
  } catch (e: any) {
    btn.disabled = false;
    const m = String(e.message || e);
    status.innerHTML = `<span class="err">${esc(/insufficient|0x1\b|no record|could not find account/i.test(m) ? `Not enough USDC in this wallet on ${cfg.cluster} (${(m.match(/has ([\d.]+)/) || [, "0"])[1]} USDC, need ${a.usdc}).${cfg.cluster === "devnet" ? ' Get free test USDC at <a href="https://faucet.circle.com" target="_blank" rel="noopener">faucet.circle.com</a> (Solana Devnet).' : ""}` : m)}</span>`;
    if (/faucet/.test(status.innerHTML)) status.innerHTML = status.innerHTML.replace(/&lt;|&gt;|&quot;/g, (x) => ({ "&lt;": "<", "&gt;": ">", "&quot;": '"' }[x]!));
  }
}

function watch(a: any) {
  clearInterval(poll);
  const q = new URLSearchParams({ reference: a.reference, wallet: a.inv.wallet, usdc: String(a.usdc), currency: a.rate.currency, home });
  const tick = async () => {
    try {
      const r = await api(`/api/check?${q}`);
      if (!r.paid) return;
      clearInterval(poll);
      if (!known.some((k) => k.vendor === a.inv.vendor && k.wallet === a.inv.wallet)) { known = known.filter((k) => k.vendor !== a.inv.vendor); known.unshift({ vendor: a.inv.vendor, wallet: a.inv.wallet, at: Date.now() }); saveKnown(); }
      $("#pay-row").innerHTML = ""; $("#pay-status").textContent = "";
      const vals = Object.entries(r.values as Record<string, number | null>).filter(([, v]) => v).map(([c, v]) => money(r.received * (v as number), c)).join(" · ");
      $("#receipt").innerHTML = `<div class="receipt"><span class="paid-stamp">PAID</span>
        <b>Receipt · ${esc(a.inv.vendor)}${a.inv.number ? ` · invoice ${esc(a.inv.number)}` : ""}</b>
        <span class="line">${usdc(r.received)} USDC · ${new Date(r.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
        <span class="line">Worth ${vals} at that minute (CoinGecko)</span>
        <span class="line">${r.full ? "Paid in full." : `<span class="err">Short by ${usdc(a.usdc - r.received)} USDC.</span>`} Memo on the payment: "${esc(a.memo)}"</span>
        <a href="https://explorer.solana.com/tx/${r.signature}${r.cluster === "mainnet" ? "" : "?cluster=" + r.cluster}" target="_blank" rel="noopener">Proof on Solana ↗</a>
        <span class="hint">This receipt is emailed to you (and your accountant, if you add one). ${esc(a.inv.vendor)} is now a known supplier.</span></div>`;
    } catch {}
  };
  tick(); poll = window.setInterval(tick, 2500);
}

// ------------------------------------------------------------------ newsletter reply
function renderNewsletter(a: any, subject: string) {
  const d = a.nl.sentDate ? new Date(a.nl.sentDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "the email";
  $("#reply").innerHTML = head(subject) + `<p><b>${esc(a.nl.sender)}</b> made ${a.rows.length} call${a.rows.length === 1 ? "" : "s"}. Here's how each one has done since ${esc(d)}:</p>
    <div class="calls">${a.rows.map((r: any) => `
      <div class="call"><span><b>${esc(r.name)}</b> <span class="pill">${esc(r.stance)}</span><br><span class="hint">"${esc(r.quote)}"</span></span>
        <span class="chg ${r.change == null ? "" : r.change >= 0 ? "up" : "down"}">${r.change == null ? "—" : (r.change >= 0 ? "+" : "") + (r.change * 100).toFixed(1) + "%"}</span>
        <span class="why">${r.then ? `$${fmtP(r.then)} then → $${fmtP(r.now)} now. ` : `Now $${fmtP(r.now)}. `}${r.why ? `<b>Why it moved:</b> ${esc(r.why.text)}` : ""}</span></div>`).join("")}</div>
    <p class="hint" style="margin-top:14px">Prices then and now and "why it moved" from CoinGecko (historical data and Coin Insights). Duly keeps score for every newsletter you forward.</p>`;
}
const fmtP = (v: number) => (v >= 1 ? v.toFixed(2) : v.toPrecision(3));

// ------------------------------------------------------------------ suppliers
function renderKnown() {
  $("#suppliers").innerHTML = known.length ? `<div class="tbl"><table><tr><th>Supplier</th><th>Wallet</th><th>Since</th><th></th></tr>${known.map((k, i) => `<tr><td>${esc(k.vendor)}</td><td class="mono">${esc(short(k.wallet))}</td><td>${new Date(k.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td><td><button class="btn ghost" data-forget="${i}">Forget</button></td></tr>`).join("")}</table></div>` : `<p class="hint">No suppliers yet.</p>`;
  document.querySelectorAll<HTMLButtonElement>("[data-forget]").forEach((b) => b.onclick = () => { known.splice(+b.dataset.forget!, 1); saveKnown(); });
}

// ------------------------------------------------------------------ statement
$("#st-go").onclick = async () => {
  const w = ($("#st-wallet") as HTMLInputElement).value.trim() || wallet?.toBase58() || "";
  $("#statement").innerHTML = `<p class="loading">Reading the wallet, holders and liquidity…</p>`;
  try {
    const s = await api(`/api/statement?wallet=${encodeURIComponent(w)}&home=${home}`);
    $("#statement").innerHTML = `
      <p><b>Wallet worth ${money(s.total, "USD", 0)}</b>${s.home.currency !== "USD" ? ` (≈ ${money(s.home.value, s.home.currency, 0)})` : ""}${s.pnl && (s.pnl.realized || s.pnl.unrealized) ? ` · profit/loss: ${money(s.pnl.realized + s.pnl.unrealized, "USD", 0)}` : ""}</p>
      <div class="tbl"><table><tr><th>Holding</th><th style="text-align:right">Amount</th><th style="text-align:right">Value</th><th style="text-align:right">24h</th></tr>
      ${s.held.map((t: any) => `<tr><td>${esc(t.symbol)} <span class="hint">${esc(t.name)}</span></td><td class="n">${t.amount.toLocaleString("en", { maximumFractionDigits: 2 })}</td><td class="n">${money(t.usd, "USD", 0)}</td><td class="n">${t.change24h.toFixed(1)}%</td></tr>`).join("")}</table></div>
      ${s.flags.map((f: any) => `<div class="flag"><b>${esc(f.symbol)}:</b> ${esc(f.notes.join("; "))}.</div>`).join("") || `<p class="hint">Nothing looks wrong this week.</p>`}
      <p class="hint" style="margin-top:10px">CoinGecko wallet balances, wallet PnL, holder history and top-holder data.</p>`;
  } catch (e: any) { $("#statement").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
};

// ------------------------------------------------------------------ wallet + boot
const phantom = () => (window as any).phantom?.solana ?? ((window as any).solana?.isPhantom ? (window as any).solana : null);
async function connect() {
  const p = phantom(); if (!p) { window.open("https://phantom.app/", "_blank"); return null; }
  const r = await p.connect(); wallet = new PublicKey(r.publicKey.toString());
  $("#connect").textContent = short(wallet.toBase58());
  if (!($("#st-wallet") as HTMLInputElement).value) ($("#st-wallet") as HTMLInputElement).value = wallet.toBase58();
  return wallet;
}
$("#connect").onclick = connect;
const sel = $("#home") as HTMLSelectElement;
sel.innerHTML = CURRENCIES.map((c) => `<option ${c === home ? "selected" : ""}>${c}</option>`).join("");
sel.onchange = () => { home = sel.value; localStorage.setItem("duly.home", home); };

(async () => {
  try { cfg = await api("/api/config"); } catch {}
  $("#cluster").textContent = `Solana ${cfg.cluster}`;
  $("#inbox-line").innerHTML = cfg.inbox ? `Forward any bill to <b>${esc(cfg.inbox)}</b>` : `Try it below with a sample inbox, or paste any email.`;
  renderSamples(); renderKnown();
  // Opened from a Duly email: the payment card travels in the link and is checked against Duly's signature.
  const tryId = new URLSearchParams(location.search).get("try");
  const sample = SAMPLES.find((x) => x.id === tryId);
  if (sample) { renderSamples(sample.id); forward(sample.text, sample.subject); }
  if (location.hash.startsWith("#a=")) {
    try {
      const b64 = location.hash.slice(3).replace(/-/g, "+").replace(/_/g, "/");
      const { a, s } = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
      const v = await api("/api/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answer: a }) });
      if (!v.ok) throw new Error("This payment link wasn't issued by Duly, or it has expired. Don't pay from it.");
      current = a; renderInvoice(a, s);
      // Opened from the email inside the Phantom app: go straight to the approve screen (not for changed wallets, which need the phone-call tick).
      const wantsPay = new URLSearchParams(location.search).get("pay") === "1";
      // Phone browser without a wallet: hop into the Phantom app, which reopens this page and asks to approve.
      if (wantsPay && !phantom() && /iPhone|iPad|Android/i.test(navigator.userAgent)) { location.href = `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`; return; }
      if (wantsPay && a.pay && a.payee?.status !== "warn") setTimeout(() => payInvoice(a), 1200);
    } catch (e: any) { $("#reply").innerHTML = `<p class="err">${esc(e.message || "Broken payment link.")}</p>`; }
    $("#reply").scrollIntoView({ block: "start" });
  }
})();
