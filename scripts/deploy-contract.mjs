// Deploy the Soroban policy contract to testnet and prove enforcement:
// caps + allowlist on-chain, authorize success, three blocked attempts,
// then a real payment through AgentWallet with on-chain authorization.
import { readFileSync, writeFileSync } from 'node:fs';
import { createPolicy } from '../src/policy.mjs';
import { AgentWallet } from '../src/agentWallet.mjs';
import { newKeypair, fundWithFriendbot, explorerTxUrl } from '../src/stellar.mjs';
import { OnchainPolicy, deployPolicyContract } from '../src/onchainPolicy.mjs';

const wasmPath = new URL('../contracts/policy/target/wasm32v1-none/release/orbitpay_policy.wasm', import.meta.url);
const wasm = readFileSync(wasmPath);
const admin = newKeypair(); const agent = newKeypair();
const provider = newKeypair(); const rogue = newKeypair();
console.log('Funding admin/agent/provider/rogue via Friendbot...');
for (const kp of [admin, agent, provider, rogue]) await fundWithFriendbot(kp.publicKey());

console.log(`Deploying policy contract (${wasm.length} bytes wasm)...`);
const dep = await deployPolicyContract({ adminKeypair: admin, agentKeypair: agent, wasm });
console.log('Contract:', dep.contractId);
console.log('Upload tx:', dep.uploadTx, '\nCreate tx:', dep.createTx);

const onchain = new OnchainPolicy({ contractId: dep.contractId, adminKeypair: admin, agentKeypair: agent });
console.log('set_cap XLM daily 1.0 per-call 0.4:', (await onchain.setCap('XLM', 1.0, 0.4)).hash);
console.log('set_cap USDC daily 1.0 per-call 0.5:', (await onchain.setCap('USDC', 1.0, 0.5)).hash);
console.log('allow provider:', (await onchain.allow(provider.publicKey())).hash);
console.log('is_allowed provider/rogue:', await onchain.isAllowed(provider.publicKey()), await onchain.isAllowed(rogue.publicKey()));

const attempts = [];
async function attempt(label, fn) {
  try { const r = await fn(); console.log(`✅ ${label}`, r); attempts.push({ label, ok: true, ...r }); }
  catch (e) { console.log(`⛔ ${label}: blocked (${e.code ?? 'ERROR'})`); attempts.push({ label, ok: false, code: e.code ?? 'ERROR' }); }
}
await attempt('authorize 0.25 XLM', () => onchain.authorize({ to: provider.publicKey(), amount: 0.25, asset: 'XLM', taskId: 'research-1' }));
await attempt('authorize rogue (block)', () => onchain.authorize({ to: rogue.publicKey(), amount: 0.01, asset: 'XLM', taskId: 'rogue-1' }));
await attempt('authorize 0.9 XLM (block)', () => onchain.authorize({ to: provider.publicKey(), amount: 0.9, asset: 'XLM', taskId: 'cover-2' }));
await attempt('authorize 0.4 XLM', () => onchain.authorize({ to: provider.publicKey(), amount: 0.4, asset: 'XLM', taskId: 'cover-1' }));
await attempt('authorize 0.4 XLM over daily (block)', () => onchain.authorize({ to: provider.publicKey(), amount: 0.4, asset: 'XLM', taskId: 'research-3' }));
// Reserve-release proof: authorize 0.1 then release it (simulating a failed
// payment) — spent must return to 0.65, budget not consumed.
await attempt('authorize 0.1 XLM (will release)', () => onchain.authorize({ to: provider.publicKey(), amount: 0.1, asset: 'XLM', taskId: 'release-1' }));
await attempt('release 0.1 XLM (failed-payment rollback)', () => onchain.release({ amount: 0.1, asset: 'XLM', taskId: 'release-1' }));
console.log('On-chain spent/remaining XLM:', await onchain.spent('XLM'), await onchain.remaining('XLM'));

// Full path: JS pre-check + on-chain authorize + real payment (USDC cap untouched by XLM spend is proven in unit tests; here pay XLM remaining 0.35 budget with 0.25)
const wallet = new AgentWallet({
  keypair: agent, onchainPolicy: onchain,
  policy: createPolicy({ allowlist: [provider.publicKey()], assets: { XLM: { dailyCap: 1.0, perCallCap: 0.4 } } }),
});
await attempt('payForTask 0.25 XLM (on-chain authorized)', async () => {
  const r = await wallet.payForTask({ to: provider.publicKey(), amount: 0.25, asset: 'XLM', taskId: 'research-2', service: 'search-api' });
  return { txHash: r.txHash, onchainAuthorizeTx: r.onchainAuthorizeTx, url: explorerTxUrl(r.txHash) };
});
console.log('Final on-chain spent/remaining XLM:', await onchain.spent('XLM'), await onchain.remaining('XLM'));

const result = {
  network: 'stellar-testnet', contractId: dep.contractId, wasmHash: dep.wasmHash,
  uploadTx: dep.uploadTx, createTx: dep.createTx,
  admin: admin.publicKey(), agent: agent.publicKey(), provider: provider.publicKey(),
  caps: { XLM: { daily: 1.0, perCall: 0.4 }, USDC: { daily: 1.0, perCall: 0.5 } },
  attempts, spentXlm: await onchain.spent('XLM'), remainingXlm: await onchain.remaining('XLM'),
  generatedAt: new Date().toISOString(),
};
writeFileSync(new URL('../contract-result.json', import.meta.url), JSON.stringify(result, null, 2));
console.log('Wrote contract-result.json');
