import { CLUSTER, USDC_MINT, RPC } from "../lib/core.mjs";
import { send } from "../lib/http.mjs";
export default (req, res) => send(res, 200, { cluster: CLUSTER, usdcMint: USDC_MINT, rpc: RPC, inbox: process.env.DULY_INBOX || null });
