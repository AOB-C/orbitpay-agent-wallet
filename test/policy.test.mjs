import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPolicy, checkPayment, recordPayment, remainingToday } from '../src/policy.mjs';

const A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const B = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBX';

function fresh() {
  return createPolicy({ dailyCapXlm: 1.0, perCallCapXlm: 0.4, allowlist: [A] });
}

test('allows a payment inside caps to an allowlisted provider', () => {
  assert.deepEqual(checkPayment(fresh(), { to: A, amountXlm: 0.25, taskId: 't1' }), { ok: true });
});

test('blocks non-allowlisted provider', () => {
  assert.throws(
    () => checkPayment(fresh(), { to: B, amountXlm: 0.01, taskId: 't1' }),
    (e) => e.code === 'NOT_ALLOWLISTED',
  );
});

test('blocks per-call cap breach', () => {
  assert.throws(
    () => checkPayment(fresh(), { to: A, amountXlm: 0.9, taskId: 't1' }),
    (e) => e.code === 'PER_CALL_CAP',
  );
});

test('blocks daily cap breach after recorded spend', () => {
  const p = fresh();
  recordPayment(p, { to: A, amountXlm: 0.4, taskId: 't1', txHash: 'h1' });
  recordPayment(p, { to: A, amountXlm: 0.4, taskId: 't2', txHash: 'h2' });
  assert.equal(remainingToday(p), 0.2);
  assert.throws(
    () => checkPayment(p, { to: A, amountXlm: 0.25, taskId: 't3' }),
    (e) => e.code === 'DAILY_CAP',
  );
});

test('requires a task id for auditability', () => {
  assert.throws(
    () => checkPayment(fresh(), { to: A, amountXlm: 0.1 }),
    (e) => e.code === 'MISSING_TASK',
  );
});

function freshMulti() {
  return createPolicy({
    allowlist: [A],
    assets: {
      XLM: { dailyCap: 1.0, perCallCap: 0.4 },
      USDC: { dailyCap: 1.0, perCallCap: 0.5 },
    },
  });
}

test('USDC payment inside its own caps is allowed', () => {
  assert.deepEqual(
    checkPayment(freshMulti(), { to: A, amount: 0.3, asset: 'USDC', taskId: 'u1' }),
    { ok: true },
  );
});

test('USDC caps are independent of XLM spend', () => {
  const p = freshMulti();
  recordPayment(p, { to: A, amount: 0.4, asset: 'XLM', taskId: 'x1', txHash: 'h1' });
  recordPayment(p, { to: A, amount: 0.4, asset: 'XLM', taskId: 'x2', txHash: 'h2' });
  // XLM nearly exhausted, USDC untouched
  assert.equal(remainingToday(p, 'USDC'), 1.0);
  assert.deepEqual(checkPayment(p, { to: A, amount: 0.5, asset: 'USDC', taskId: 'u1' }), { ok: true });
  recordPayment(p, { to: A, amount: 0.5, asset: 'USDC', taskId: 'u1', txHash: 'h3' });
  recordPayment(p, { to: A, amount: 0.3, asset: 'USDC', taskId: 'u2', txHash: 'h4' });
  assert.equal(remainingToday(p, 'USDC'), 0.2);
  assert.throws(
    () => checkPayment(p, { to: A, amount: 0.3, asset: 'USDC', taskId: 'u3' }),
    (e) => e.code === 'DAILY_CAP' && /USDC/.test(e.message),
  );
});

test('USDC per-call cap and allowlist still enforced', () => {
  const p = freshMulti();
  assert.throws(
    () => checkPayment(p, { to: A, amount: 0.9, asset: 'USDC', taskId: 'u1' }),
    (e) => e.code === 'PER_CALL_CAP',
  );
  assert.throws(
    () => checkPayment(p, { to: B, amount: 0.1, asset: 'USDC', taskId: 'u1' }),
    (e) => e.code === 'NOT_ALLOWLISTED',
  );
});

test('asset without a budget policy is rejected', () => {
  assert.throws(
    () => checkPayment(fresh(), { to: A, amount: 0.1, asset: 'USDC', taskId: 'u1' }),
    (e) => e.code === 'ASSET_NOT_ALLOWED',
  );
});
