// End-to-end demo on Stellar testnet (XLM + USDC):
//  1. Create + fund agent wallet, two providers, a rogue, and a test-USDC
//     issuer (Friendbot). On mainnet the issuer would be Circle; on testnet
//     we self-issue a USDC asset so the demo is fully reproducible.
//  2. Trustlines for USDC, issuer mints 5 USDC to the agent wallet.
//  3. Agent pays providers per task in XLM and USDC under per-asset caps.
//  4. Policy blocks over-cap / non-allowlisted payments in both assets.
//  5. Writes demo-result.json (+ public/demo-result.json) for verification.
import { writeFileSync } from 'node:fs';
import { createPolicy } from '../src/policy.mjs';
import { AgentWallet } from '../src/agentWallet.mjs';
import {
  newKeypair, fundWithFriendbot, addTrustline, sendMicropayment,
  explorerTxUrl, explorerAccountUrl,
} from '../src/stellar.mjs';

const agentKeypair = newKeypair();
const searchApi = newKeypair();
const imageApi = newKeypair();
const rogue = newKeypair();
const usdcIssuer = newKeypair(); // testnet-only self-issued USDC

console.log('Funding testnet accounts via Friendbot...');
for (const kp of [agentKeypair, searchApi, imageApi, rogue, usdcIssuer]) {
  await fundWithFriendbot(kp.publicKey());
}

const policy = createPolicy({
  allowlist: [searchApi.publicKey(), imageApi.publicKey()],
  assets: {
    XLM: { dailyCap: 1.0, perCallCap: 0.4 },
    USDC: { dailyCap: 1.0, perCallCap: 0.5 },
  },
});
const wallet = new AgentWallet({
  keypair: agentKeypair, policy,
  assets: { USDC: { issuer: usdcIssuer.publicKey() } },
});

console.log('Opening USDC trustlines (agent + providers)...');
await wallet.ensureTrustlines();
for (const kp of [searchApi, imageApi]) {
  await addTrustline({ keypair: kp, assetCode: 'USDC', issuer: usdcIssuer.publicKey() });
}
console.log('Minting 5 test USDC to agent wallet...');
const mint = await sendMicropayment({
  fromKeypair: usdcIssuer, to: wallet.address, amount: 5,
  assetCode: 'USDC', issuer: usdcIssuer.publicKey(), taskId: 'mint',
});
console.log(`   mint tx ${mint.hash}`);

console.log(`Agent wallet: ${wallet.address}`);
console.log(`Balance: ${await wallet.balanceXlm()} XLM, ${await wallet.balance('USDC')} USDC (testnet)`);
console.log('Policy: XLM daily 1.0/per-call 0.4, USDC daily 1.0/per-call 0.5, 2 allowlisted providers\n');

const results = [];
async function attempt(label, args) {
  const asset = args.asset ?? 'XLM';
  const amount = args.amount ?? args.amountXlm;
  try {
    const r = await wallet.payForTask(args);
    console.log(`✅ ${label}: ${amount} ${asset} -> ${args.service}`);
    console.log(`   tx ${r.txHash}`);
    console.log(`   ${explorerTxUrl(r.txHash)}`);
    results.push({ label, ok: true, ...r });
  } catch (e) {
    console.log(`⛔ ${label}: blocked (${e.code ?? 'ERROR'}) ${e.message}`);
    results.push({ label, ok: false, asset, amount, code: e.code ?? 'ERROR', message: e.message });
  }
}

// --- XLM flow ---
await attempt('web search for task research-1', {
  to: searchApi.publicKey(), amountXlm: 0.25, taskId: 'research-1', service: 'search-api',
});
await attempt('image generation for task cover-1', {
  to: imageApi.publicKey(), amountXlm: 0.4, taskId: 'cover-1', service: 'image-api',
});
await attempt('second search for task research-2', {
  to: searchApi.publicKey(), amountXlm: 0.25, taskId: 'research-2', service: 'search-api',
});
await attempt('over-budget search (should block)', {
  to: searchApi.publicKey(), amountXlm: 0.25, taskId: 'research-3', service: 'search-api',
});
await attempt('rogue provider (should block)', {
  to: rogue.publicKey(), amountXlm: 0.01, taskId: 'rogue-1', service: 'unknown-api',
});
await attempt('oversized single call (should block)', {
  to: imageApi.publicKey(), amountXlm: 0.9, taskId: 'cover-2', service: 'image-api',
});

// --- USDC flow (independent caps) ---
await attempt('USDC data lookup for task data-1', {
  to: searchApi.publicKey(), amount: 0.3, asset: 'USDC', taskId: 'data-1', service: 'search-api',
});
await attempt('USDC image generation for task cover-usdc', {
  to: imageApi.publicKey(), amount: 0.3, asset: 'USDC', taskId: 'cover-usdc', service: 'image-api',
});
await attempt('USDC over daily cap (should block)', {
  to: searchApi.publicKey(), amount: 0.5, asset: 'USDC', taskId: 'data-2', service: 'search-api',
});
await attempt('USDC rogue provider (should block)', {
  to: rogue.publicKey(), amount: 0.1, asset: 'USDC', taskId: 'rogue-usdc', service: 'unknown-api',
});
await attempt('USDC oversized single call (should block)', {
  to: imageApi.publicKey(), amount: 0.9, asset: 'USDC', taskId: 'cover-usdc2', service: 'image-api',
});

const rep = wallet.report();
const report = {
  network: 'stellar-testnet',
  agent: wallet.address,
  agentExplorer: explorerAccountUrl(wallet.address),
  providers: { searchApi: searchApi.publicKey(), imageApi: imageApi.publicKey() },
  usdcIssuer: usdcIssuer.publicKey(),
  usdcMintTx: mint.hash,
  policy: { dailyCapXlm: 1.0, perCallCapXlm: 0.4, caps: rep.caps },
  spentToday: rep.spentToday,
  spentTodayXlm: rep.spentTodayXlm,
  remainingTodayXlm: rep.remainingTodayXlm,
  attempts: results,
  generatedAt: new Date().toISOString(),
};
writeFileSync(new URL('../demo-result.json', import.meta.url), JSON.stringify(report, null, 2));
writeFileSync(new URL('../public/demo-result.json', import.meta.url), JSON.stringify(report, null, 2));
console.log('\nSpent today:', rep.spentToday);
console.log('Wrote demo-result.json and public/demo-result.json');
