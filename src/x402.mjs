// x402-style paid HTTP API for Stellar, guarded by the OrbitPay policy.
//
// Flow (mirrors the x402 protocol shape):
//   1. Agent GETs a paid resource without payment.
//   2. Server replies 402 with `accepts: [{scheme, network, asset,
//      maxAmountRequired, payTo, resource, extra:{taskId}}]`.
//   3. Agent pays through AgentWallet.payForTask — budget policy (and, when
//      configured, the on-chain Soroban policy) is enforced BEFORE signing,
//      so an over-budget / non-allowlisted 402 quote is refused client-side.
//   4. Agent retries with `X-PAYMENT: base64({txHash, taskId, ...})`.
//   5. Server verifies the payment on Horizon (destination, amount, asset,
//      memo `task:<id>`) and serves 200 + `X-PAYMENT-RESPONSE`.
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export const HORIZON = 'https://horizon-testnet.stellar.org';

export function paymentRequirements({ resource, payTo, amount, asset = 'XLM', taskId, description }) {
  return {
    x402Version: 1,
    error: 'payment required',
    accepts: [{
      scheme: 'exact',
      network: 'stellar-testnet',
      maxAmountRequired: String(amount),
      resource,
      description: description ?? 'paid API call',
      mimeType: 'application/json',
      payTo,
      asset,
      maxTimeoutSeconds: 120,
      extra: { taskId, memo: `task:${taskId}`.slice(0, 28) },
    }],
  };
}

export function encodePaymentHeader(payload) {
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}
export function decodePaymentHeader(header) {
  return JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
}

/** Verify a Stellar payment tx on Horizon against a 402 quote. */
export async function verifyPaymentOnHorizon({ txHash, payTo, amount, asset = 'XLM', issuer = null, taskId, horizon = HORIZON, fetchImpl = fetch }) {
  const txRes = await fetchImpl(`${horizon}/transactions/${txHash}`);
  if (!txRes.ok) return { ok: false, reason: `tx not found (HTTP ${txRes.status})` };
  const tx = await txRes.json();
  if (!tx.successful) return { ok: false, reason: 'tx not successful' };
  const expectedMemo = `task:${taskId}`.slice(0, 28);
  if (tx.memo !== expectedMemo) return { ok: false, reason: `memo mismatch: ${tx.memo} != ${expectedMemo}` };
  const opsRes = await fetchImpl(`${horizon}/transactions/${txHash}/operations`);
  if (!opsRes.ok) return { ok: false, reason: `operations fetch HTTP ${opsRes.status}` };
  const ops = (await opsRes.json())._embedded?.records ?? [];
  const pay = ops.find((o) => o.type === 'payment' && o.to === payTo
    && Math.round(Number(o.amount) * 1e7) === Math.round(Number(amount) * 1e7) // scheme 'exact': overpay is not a match
    && (asset === 'XLM' ? o.asset_type === 'native'
      : o.asset_code === asset && (!issuer || o.asset_issuer === issuer)));
  if (!pay) return { ok: false, reason: 'no matching payment operation' };
  return { ok: true, from: pay.from, amount: pay.amount, ledger: tx.ledger };
}

/**
 * Paid API server. `routes`: { '/data': {amount, asset, taskId, handler} }
 * `verify` is injectable for tests; defaults to Horizon verification.
 */
export function createPaidApi({ payTo, routes, verify = verifyPaymentOnHorizon, replayStorePath = null }) {
  // Replay guard: one tx buys one call. With replayStorePath the redeemed
  // set is persisted to a JSON file so it survives restarts (single-process
  // file store; multi-instance deployments need a shared DB instead).
  const seenTx = new Set(replayStorePath && existsSync(replayStorePath)
    ? JSON.parse(readFileSync(replayStorePath, 'utf8')) : []);
  const markRedeemed = (txHash) => {
    seenTx.add(txHash);
    if (replayStorePath) writeFileSync(replayStorePath, JSON.stringify([...seenTx]));
  };
  return createServer(async (req, res) => {
    const route = routes[req.url];
    const send = (code, obj, headers = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(obj));
    };
    if (!route) return send(404, { error: 'not found' });
    const header = req.headers['x-payment'];
    if (!header) {
      return send(402, paymentRequirements({ resource: req.url, payTo, ...route }));
    }
    let payload;
    try { payload = decodePaymentHeader(header); } catch { return send(400, { error: 'bad X-PAYMENT header' }); }
    if (seenTx.has(payload.txHash)) return send(402, { error: 'payment already redeemed' });
    const check = await verify({ txHash: payload.txHash, payTo, ...route });
    if (!check.ok) return send(402, { error: `payment verification failed: ${check.reason}` });
    markRedeemed(payload.txHash);
    const body = await route.handler({ payment: payload, check });
    return send(200, body, {
      'x-payment-response': encodePaymentHeader({ success: true, txHash: payload.txHash, network: 'stellar-testnet' }),
    });
  });
}

/**
 * Agent-side x402 client: fetch, and on 402 pay via the policy-guarded
 * wallet (throws PolicyError if the quote breaks the budget — nothing is
 * signed), then retry with the payment proof.
 */
export async function fetchPaid(url, { wallet, service = 'x402-api', fetchImpl = fetch } = {}) {
  const first = await fetchImpl(url);
  if (first.status !== 402) {
    return { status: first.status, body: await first.json().catch(() => null), paid: null };
  }
  const quote = (await first.json()).accepts?.[0];
  if (!quote) throw new Error('402 without payment requirements');
  const paid = await wallet.payForTask({
    to: quote.payTo,
    amount: Number(quote.maxAmountRequired),
    asset: quote.asset,
    taskId: quote.extra.taskId,
    service,
  });
  const retry = await fetchImpl(url, {
    headers: { 'x-payment': encodePaymentHeader({ txHash: paid.txHash, taskId: quote.extra.taskId, payer: wallet.address }) },
  });
  return { status: retry.status, body: await retry.json().catch(() => null), paid, quote };
}
