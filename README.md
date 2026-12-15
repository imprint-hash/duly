# Duly

**Forward a bill. Duly paid.**

Freelancers and small teams everywhere get invoices by email in euros, pounds, rupees or pesos, and pay them in USDC. Today that means a currency converter, a copied wallet address and no receipt for the accountant. Invoice fraud ("our wallet has changed") cost businesses **$3.05B in 2025** ([FBI IC3](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf)).

With Duly you forward the invoice to **dulypaid@gmail.com**. Within seconds Duly replies with:

- the exact **USDC amount at today's CoinGecko rate**, with the quote time and a 15-minute validity window
- **what it read** from the email (supplier, invoice number, amount, due date, wallet)
- a **wallet check** against what you've paid before: known, new, **changed** (payment is held until you confirm by phone), or look-alike (blocked)
- a **USDC health check** (price, verified token, holders, trust score)
- a signed **Pay with Phantom** link: USDC on Solana from your own wallet, with the invoice number as the memo

When the payment lands, Duly emails a **receipt** with the value in the invoice currency and your own currency at that exact minute.

Also in Duly: forward a crypto newsletter to see how each call has done since it was sent (and why it moved), and a Monday statement for your wallet.

Built for the CoinGecko x Superteam **Long Tail** hackathon, Consumer Apps track. Everything here was built from 1 Dec 2026 (new project).

| | |
|---|---|
| ![Home](docs/1-home.png) | ![Invoice](docs/3-invoice.png) |
| ![Changed wallet](docs/2-changed-wallet.png) | |

## Try it

- Live: see the link in the submission
- No setup: open the site and click one of the invoices in "Your inbox", or paste any invoice email.
- Real email: send or forward an invoice to **dulypaid@gmail.com**.
- To pay in the demo: Phantom on **Devnet** (Settings → Developer settings → Testnet mode) and free test USDC from [faucet.circle.com](https://faucet.circle.com) (Solana Devnet).

## How CoinGecko API is used

All market data comes from the CoinGecko Pro API (`lib/core.mjs`):

| What Duly does | Endpoint |
|---|---|
| Convert any invoice currency (50+ fiat) into USDC, with the quote time | `/simple/price?ids=usd-coin&vs_currencies=…&include_last_updated_at=true` |
| Check USDC is holding $1 | `/coins/markets?ids=usd-coin` |
| Check USDC is the real, verified token (trust score, holders, mint/freeze authority) | `/onchain/networks/solana/tokens/{mint}/info` |
| Check the payee against your payment history (known / changed / look-alike) | `/onchain/networks/solana/wallets/{address}/transfers` |
| Receipt: value of the payment at the exact minute it was made, in two currencies | `/coins/usd-coin/market_chart/range` |
| Newsletter receipts: find each coin, price then and now, why it moved | `/search`, `/coins/{id}/history`, `/simple/price`, `/insights` |
| Monday statement: holdings, PnL, holder trend, top-holder share, liquidity | `/onchain/wallets/{address}/balances`, `/onchain/wallets/{address}/pnl`, `/onchain/networks/solana/tokens/{address}/holders_chart`, `/onchain/networks/solana/tokens/{address}/info` |

## How Solana is used

- **Payment:** a USDC `transferChecked` from the payer's own wallet (Phantom), creating the supplier's USDC account if needed, plus a **Memo** with the invoice number (`src/main.ts`).
- **Solana Pay reference:** every quote gets a unique reference key added to the transfer; Duly finds the payment with `getSignaturesForAddress(reference)` and reads the exact USDC received from the transaction (`lib/core.mjs → findPayment`).
- **Mobile wallets:** each reply also carries a `solana:` Solana Pay link.
- **Wallet reading:** payment history and holdings for the wallet checks and the statement.
- Duly never holds money. The demo runs on devnet with Circle's test USDC; set `SOLANA_CLUSTER=mainnet` for real USDC.

## Safety

- Replies go only to the sender of the email; links and attachments in emails are never opened; no email text is stored.
- Payment links are signed (HMAC). A forged link with another wallet is rejected by the site.
- Duly says what it can't know: a known wallet means you've paid it before, not that the invoice is genuine.
- Max 20 emails per sender per day; automated mail is ignored.

## Run it locally

Needs Node 20+ and Python 3.10+.

```bash
npm install @solana/web3.js @solana/spl-token buffer vite
cp .env.example .env   # add COINGECKO_API_KEY, DULY_SIGNING_KEY, optionally GEMINI_API_KEY
npx vite build
set -a && . ./.env && set +a && node scripts/serve.mjs      # http://localhost:3400
# optional email desk:
set -a && . ./.env && set +a && python3 worker/mail.py
```

## Business model

Free for 5 invoices a month; then $9/month per business, or 0.3% per paid invoice for teams. Accountant seats are free, because they bring their clients.

## Credits

Data: [CoinGecko API](https://www.coingecko.com/en/api). Payments: Solana, USDC by Circle, Solana Pay. AI reader: Google Gemini (with a rules fallback).
