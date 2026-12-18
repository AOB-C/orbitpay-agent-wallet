// x402 demo: paid HTTP API on Stellar testnet, agent pays under budget policy.
//  1. GET /data unpaid -> 402 quote; agent pays 0.25 XLM via AgentWallet
//     (policy-checked, memo task:x402-data-1); retry with X-PAYMENT -> 200.
//  2. GET /pricey quotes 0.9 XLM -> policy blocks PER_CALL_CAP, nothing signed.
//  3. Rogue API (payTo not allowlisted) -> policy blocks NOT_ALLOWLISTED.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPolicy } from '../src/policy.mjs';
import { AgentWallet } from '../src/agentWallet.mjs';
import { newKeypair, fundWithFriendbot, explorerTxUrl } from '../src/stellar.mjs';
import { createPaidApi, fetchPaid } from '../src/x402.mjs';

const agent = newKeypair(); const provider = newKeypair(); const rogue = newKeypair();
console.log('Funding agent/provider/rogue via Friendbot...');
for (const kp of [agent, provider, rogue]) await fundWithFriendbot(kp.publicKey());

const wallet = new AgentWallet({
  keypair: agent,
  policy: createPolicy({ allowlist: [provider.publicKey()], assets: { XLM: { dailyCap: 1.0, perCallCap: 0.4 } } }),
});
const api = createPaidApi({
  payTo: provider.publicKey(),
  replayStorePath: fileURLToPath(new URL('../.x402-redeemed.json', import.meta.url)),
  routes: {
    // Real external data behind the paywall: live XLM/USD from CoinGecko's
    // free no-key API, fetched only after payment verifies.
    '/data': { amount: 0.25, asset: 'XLM', taskId: 'x402-data-1', description: 'live XLM/USD price (CoinGecko)', handler: async () => {
      const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd');
      const j = await r.json();
      return { data: 'XLM/USD live price', priceUsd: j.stellar.usd, source: 'api.coingecko.com', fetchedAt: new Date().toISOString() };
    } },
    '/pricey': { amount: 0.9, asset: 'XLM', taskId: 'x402-pricey', description: 'premium report', handler: () => ({ data: 'premium' }) },
  },
});
const rogueApi = createPaidApi({
  payTo: rogue.publicKey(),
  routes: { '/data': { amount: 0.1, asset: 'XLM', taskId: 'x402-rogue', handler: () => ({ data: 'rogue' }) } },
});
await Promise.all([api, rogueApi].map((s) => new Promise((r) => s.listen(0, r))));
const base = `http://127.0.0.1:${api.address().port}`;
const rogueBase = `http://127.0.0.1:${rogueApi.address().port}`;
const results = [];
try {
  const unpaid = await fetch(`${base}/data`);
  console.log('Unpaid GET /data ->', unpaid.status, JSON.stringify((await unpaid.json()).accepts[0]));
  results.push({ label: 'unpaid quote', status: unpaid.status });

  const r = await fetchPaid(`${base}/data`, { wallet, service: 'data-api' });
  console.log(`Paid GET /data -> ${r.status}`, r.body, 'tx', r.paid.txHash, explorerTxUrl(r.paid.txHash));
  results.push({ label: 'paid /data', status: r.status, txHash: r.paid.txHash, body: r.body });

  for (const [label, url] of [['over-cap /pricey', `${base}/pricey`], ['rogue api', `${rogueBase}/data`]]) {
    try { await fetchPaid(url, { wallet }); console.log(`❌ ${label} unexpectedly paid`); results.push({ label, ok: false }); }
    catch (e) { console.log(`⛔ ${label}: blocked (${e.code})`); results.push({ label, ok: false, code: e.code }); }
  }
} finally { api.close(); rogueApi.close(); }
const out = { network: 'stellar-testnet', agent: agent.publicKey(), provider: provider.publicKey(), results, generatedAt: new Date().toISOString() };
writeFileSync(new URL('../x402-result.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('Wrote x402-result.json');
