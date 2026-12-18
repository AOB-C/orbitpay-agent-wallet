import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPaidApi, fetchPaid, paymentRequirements, verifyPaymentOnHorizon } from '../src/x402.mjs';
import { createPolicy } from '../src/policy.mjs';

const PROVIDER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function listen(server) {
  return new Promise((resolve) => server.listen(0, () => resolve(server.address().port)));
}

// Fake wallet that enforces the real policy, then pretends to settle.
import { checkPayment, recordPayment } from '../src/policy.mjs';
function fakeWallet(policy) {
  return {
    address: 'GAGENT',
    async payForTask({ to, amount, asset, taskId }) {
      checkPayment(policy, { to, amount, asset, taskId });
      recordPayment(policy, { to, amount, asset, taskId, txHash: 'tx1' });
      return { txHash: 'tx1', amount, asset, taskId };
    },
  };
}

test('402 quote shape carries price, payTo and task memo', () => {
  const q = paymentRequirements({ resource: '/data', payTo: PROVIDER, amount: 0.25, taskId: 'x1' });
  assert.equal(q.accepts[0].scheme, 'exact');
  assert.equal(q.accepts[0].network, 'stellar-testnet');
  assert.equal(q.accepts[0].maxAmountRequired, '0.25');
  assert.equal(q.accepts[0].extra.memo, 'task:x1');
});

test('unpaid request gets 402, paid retry gets 200, replay gets 402', async () => {
  const server = createPaidApi({
    payTo: PROVIDER,
    verify: async () => ({ ok: true }),
    routes: { '/data': { amount: 0.25, asset: 'XLM', taskId: 'x1', handler: () => ({ answer: 42 }) } },
  });
  const port = await listen(server);
  try {
    const policy = createPolicy({ dailyCapXlm: 1.0, perCallCapXlm: 0.4, allowlist: [PROVIDER] });
    const r = await fetchPaid(`http://127.0.0.1:${port}/data`, { wallet: fakeWallet(policy) });
    assert.equal(r.status, 200);
    assert.equal(r.body.answer, 42);
    assert.equal(r.paid.txHash, 'tx1');
    // same tx cannot buy a second call
    const policy2 = createPolicy({ dailyCapXlm: 1.0, perCallCapXlm: 0.4, allowlist: [PROVIDER] });
    const r2 = await fetchPaid(`http://127.0.0.1:${port}/data`, { wallet: fakeWallet(policy2) });
    assert.equal(r2.status, 402);
  } finally { server.close(); }
});

test('over-cap 402 quote is refused by policy before signing', async () => {
  const server = createPaidApi({
    payTo: PROVIDER,
    verify: async () => ({ ok: true }),
    routes: { '/pricey': { amount: 0.9, asset: 'XLM', taskId: 'x2', handler: () => ({}) } },
  });
  const port = await listen(server);
  try {
    const policy = createPolicy({ dailyCapXlm: 1.0, perCallCapXlm: 0.4, allowlist: [PROVIDER] });
    await assert.rejects(
      fetchPaid(`http://127.0.0.1:${port}/pricey`, { wallet: fakeWallet(policy) }),
      (e) => e.code === 'PER_CALL_CAP',
    );
  } finally { server.close(); }
});

test('Horizon verification checks memo, destination and amount', async () => {
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () => url.endsWith('/operations')
      ? { _embedded: { records: [{ type: 'payment', to: PROVIDER, amount: '0.2500000', asset_type: 'native', from: 'GAGENT' }] } }
      : { successful: true, memo: 'task:x1', ledger: 123 },
  });
  const ok = await verifyPaymentOnHorizon({ txHash: 'h', payTo: PROVIDER, amount: 0.25, taskId: 'x1', fetchImpl });
  assert.equal(ok.ok, true);
  const bad = await verifyPaymentOnHorizon({ txHash: 'h', payTo: PROVIDER, amount: 0.25, taskId: 'other', fetchImpl });
  assert.equal(bad.ok, false);
});

test('exact scheme: overpaying the quote does not verify', async () => {
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () => url.endsWith('/operations')
      ? { _embedded: { records: [{ type: 'payment', to: PROVIDER, amount: '0.3000000', asset_type: 'native', from: 'GAGENT' }] } }
      : { successful: true, memo: 'task:x1', ledger: 123 },
  });
  const over = await verifyPaymentOnHorizon({ txHash: 'h', payTo: PROVIDER, amount: 0.25, taskId: 'x1', fetchImpl });
  assert.equal(over.ok, false);
});

test('replay guard persists across server restarts via replayStorePath', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const store = join(mkdtempSync(join(tmpdir(), 'orbitpay-')), 'redeemed.json');
  const mk = () => createPaidApi({
    payTo: PROVIDER, replayStorePath: store, verify: async () => ({ ok: true }),
    routes: { '/data': { amount: 0.25, asset: 'XLM', taskId: 'x1', handler: () => ({ answer: 42 }) } },
  });
  const pay = async (server) => {
    const port = await listen(server);
    try {
      const policy = createPolicy({ dailyCapXlm: 1.0, perCallCapXlm: 0.4, allowlist: [PROVIDER] });
      return (await fetchPaid(`http://127.0.0.1:${port}/data`, { wallet: fakeWallet(policy) })).status;
    } finally { server.close(); }
  };
  assert.equal(await pay(mk()), 200); // first redemption
  assert.equal(await pay(mk()), 402); // same tx after "restart": still redeemed
});
