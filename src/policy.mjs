// Budget policy engine for an AI agent wallet.
// Pure logic, no network: every payment request is checked before signing.
// Caps are per-asset (XLM, USDC, ...): spending USDC never eats the XLM cap.

export class PolicyError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * createPolicy({
 *   allowlist: [providerAddress, ...],
 *   assets: { XLM: { dailyCap, perCallCap }, USDC: { dailyCap, perCallCap } },
 * })
 * Legacy shorthand { dailyCapXlm, perCallCapXlm } still works (XLM only).
 */
export function createPolicy({ dailyCapXlm, perCallCapXlm, allowlist, assets } = {}) {
  const caps = {};
  if (assets) {
    for (const [code, c] of Object.entries(assets)) {
      if (!(c.dailyCap > 0)) throw new Error(`${code} dailyCap must be > 0`);
      if (!(c.perCallCap > 0)) throw new Error(`${code} perCallCap must be > 0`);
      caps[code] = { dailyCap: c.dailyCap, perCallCap: c.perCallCap };
    }
  } else {
    if (!(dailyCapXlm > 0)) throw new Error('dailyCapXlm must be > 0');
    if (!(perCallCapXlm > 0)) throw new Error('perCallCapXlm must be > 0');
    caps.XLM = { dailyCap: dailyCapXlm, perCallCap: perCallCapXlm };
  }
  if (Object.keys(caps).length === 0) throw new Error('at least one asset cap required');
  return {
    caps,
    dailyCapXlm: caps.XLM?.dailyCap,
    perCallCapXlm: caps.XLM?.perCallCap,
    allowlist: new Set(allowlist ?? []),
    spentToday: Object.fromEntries(Object.keys(caps).map((k) => [k, 0])),
    get spentTodayXlm() { return this.spentToday.XLM ?? 0; },
    payments: [],
  };
}

function normalize({ amount, amountXlm, asset }) {
  return { amount: amount ?? amountXlm, asset: asset ?? 'XLM' };
}

export function checkPayment(policy, { to, amount, amountXlm, asset, taskId }) {
  ({ amount, asset } = normalize({ amount, amountXlm, asset }));
  if (!to || typeof to !== 'string') {
    throw new PolicyError('BAD_DESTINATION', 'destination address required');
  }
  if (!(amount > 0)) {
    throw new PolicyError('BAD_AMOUNT', 'amount must be > 0');
  }
  if (!taskId) {
    throw new PolicyError('MISSING_TASK', 'every agent payment must carry a task id');
  }
  const cap = policy.caps[asset];
  if (!cap) {
    throw new PolicyError('ASSET_NOT_ALLOWED', `asset ${asset} has no budget policy`);
  }
  if (policy.allowlist.size > 0 && !policy.allowlist.has(to)) {
    throw new PolicyError('NOT_ALLOWLISTED', `provider ${to} is not on the allowlist`);
  }
  if (amount > cap.perCallCap) {
    throw new PolicyError('PER_CALL_CAP',
      `${amount} ${asset} exceeds per-call cap ${cap.perCallCap} ${asset}`);
  }
  const spent = policy.spentToday[asset] ?? 0;
  if (spent + amount > cap.dailyCap) {
    throw new PolicyError('DAILY_CAP',
      `daily cap ${cap.dailyCap} ${asset} would be exceeded (spent ${spent}, requested ${amount})`);
  }
  return { ok: true };
}

export function recordPayment(policy, { to, amount, amountXlm, asset, taskId, txHash }) {
  ({ amount, asset } = normalize({ amount, amountXlm, asset }));
  policy.spentToday[asset] = round7((policy.spentToday[asset] ?? 0) + amount);
  const entry = { to, amount, asset, taskId, txHash, at: new Date().toISOString() };
  if (asset === 'XLM') entry.amountXlm = amount;
  policy.payments.push(entry);
  return entry;
}

export function remainingToday(policy, asset = 'XLM') {
  const cap = policy.caps[asset];
  if (!cap) throw new PolicyError('ASSET_NOT_ALLOWED', `asset ${asset} has no budget policy`);
  return round7(cap.dailyCap - (policy.spentToday[asset] ?? 0));
}

function round7(n) {
  return Math.round(n * 1e7) / 1e7;
}
