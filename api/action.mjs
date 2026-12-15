// Solana Action (Blink): "Pay this invoice" opens straight in the wallet.
// GET -> what the button shows. POST {account} -> an unsigned USDC transfer for the payer's wallet to approve.
// The invoice travels in the link and must carry Duly's signature; held or forged invoices get no transaction.
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { verify, USDC_MINT, RPC, CLUSTER } from "../lib/core.mjs";
import { body } from "../lib/http.mjs";

const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const CHAIN = CLUSTER === "mainnet" ? "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" : "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const ORIGIN = process.env.DULY_WEB || "https://duly-iota.vercel.app";

function headers(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids");
  res.setHeader("Access-Control-Expose-Headers", "X-Action-Version, X-Blockchain-Ids");
  res.setHeader("X-Action-Version", "2.4");
  res.setHeader("X-Blockchain-Ids", CHAIN);
  res.setHeader("content-type", "application/json");
}
const out = (res, status, obj) => { res.statusCode = status; res.end(JSON.stringify(obj)); };
function decode(d) {
  const a = JSON.parse(Buffer.from(String(d || ""), "base64url").toString("utf8"));
  if (!verify(a)) throw new Error("This payment link wasn't issued by Duly, or it has expired.");
  if (!a.pay) throw new Error("Duly held this payment: " + (a.payee?.note || "check failed"));
  return a;
}

export default async function handler(req, res) {
  headers(res);
  if (req.method === "OPTIONS") return out(res, 200, {});
  const d = new URL(req.url, "http://x").searchParams.get("d");
  let a;
  try { a = decode(d); }
  catch (e) { return out(res, req.method === "GET" ? 200 : 400, req.method === "GET" ? { type: "action", icon: `${ORIGIN}/duly-card.png`, title: "Duly", description: String(e.message), label: "Not payable", disabled: true, error: { message: String(e.message) } } : { message: String(e.message) }); }

  const inv = a.inv;
  const what = `${inv.vendor}${inv.number ? ` · invoice ${inv.number}` : ""}`;
  if (req.method === "GET") {
    return out(res, 200, {
      type: "action", icon: `${ORIGIN}/duly-card.png`,
      title: `Pay ${what}`,
      description: `${a.usdc.toFixed(2)} USDC = ${inv.amount} ${a.rate.currency} at the CoinGecko rate. ${a.payee.note} USDC checked: ${a.health.note}.${CLUSTER !== "mainnet" ? " (Solana devnet, test USDC)" : ""}`,
      label: `Pay ${a.usdc.toFixed(2)} USDC`,
    });
  }
  if (req.method !== "POST") return out(res, 405, { message: "Use GET or POST" });
  try {
    const { account } = await body(req);
    const payer = new PublicKey(account);
    const conn = new Connection(RPC, "confirmed");
    const mint = new PublicKey(USDC_MINT), to = new PublicKey(inv.wallet);
    const fromAta = getAssociatedTokenAddressSync(mint, payer), toAta = getAssociatedTokenAddressSync(mint, to);
    const transfer = createTransferCheckedInstruction(fromAta, mint, toAta, payer, BigInt(Math.round(a.usdc * 1e6)), 6);
    transfer.keys.push({ pubkey: new PublicKey(a.reference), isSigner: false, isWritable: false });
    const tx = new Transaction()
      .add(createAssociatedTokenAccountIdempotentInstruction(payer, toAta, to, mint))
      .add(transfer)
      .add(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(a.memo, "utf8") }));
    tx.feePayer = payer;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    return out(res, 200, {
      type: "transaction",
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      message: `Paying ${what}. Duly will email your receipt when it lands.`,
    });
  } catch (e) { return out(res, 400, { message: String(e.message || e) }); }
}
