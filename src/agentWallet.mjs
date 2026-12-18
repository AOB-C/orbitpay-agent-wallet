// AgentWallet: the policy-checked payment API an AI agent calls.
// The agent never touches keys directly; it asks the wallet to pay for a
// task, and the wallet enforces per-asset caps + allowlist before signing.
import { checkPayment, recordPayment, remainingToday } from './policy.mjs';
import { sendMicropayment, getBalance, addTrustline } from './stellar.mjs';

export class AgentWallet {
  /**
   * assets: { USDC: { issuer } } — issued-asset issuers the wallet may pay in.
   * XLM (native) needs no issuer.
   */
  constructor({ keypair, policy, assets = {}, onchainPolicy = null }) {
    this.keypair = keypair;
    this.policy = policy;
    this.assets = assets;
    this.onchainPolicy = onchainPolicy; // Soroban policy contract (source of truth when set)
  }

  get address() {
    return this.keypair.publicKey();
  }

  async balance(assetCode = 'XLM') {
    return getBalance(this.address, assetCode, this.assets[assetCode]?.issuer ?? null);
  }

  async balanceXlm() {
    return this.balance('XLM');
  }

  /** Open trustlines for all configured issued assets (USDC etc.). */
  async ensureTrustlines() {
    const out = {};
    for (const [code, { issuer }] of Object.entries(this.assets)) {
      out[code] = await addTrustline({ keypair: this.keypair, assetCode: code, issuer });
    }
    return out;
  }

  /**
   * Pay a provider for one agent task. asset defaults to XLM; pass
   * asset:'USDC' for stablecoin payment. Throws PolicyError if the
   * request breaks the budget policy — nothing is signed then.
   */
  async payForTask({ to, amount, amountXlm, asset = 'XLM', taskId, service }) {
    const amt = amount ?? amountXlm;
    checkPayment(this.policy, { to, amount: amt, asset, taskId });
    // On-chain enforcement: caps/allowlist/spend recorded in the Soroban
    // contract before signing; a blocked authorize means nothing is paid.
    const onchain = this.onchainPolicy
      ? await this.onchainPolicy.authorize({ to, amount: amt, asset, taskId })
      : null;
    const issuer = this.assets[asset]?.issuer ?? null;
    if (asset !== 'XLM' && !issuer) throw new Error(`no issuer configured for ${asset}`);
    let hash, ledger, memo;
    try {
      ({ hash, ledger, memo } = await sendMicropayment({
        fromKeypair: this.keypair, to, amount: amt, assetCode: asset, issuer, taskId,
      }));
    } catch (e) {
      // Payment failed after on-chain authorize: release the reservation so
      // the failed payment does not consume today's budget (best effort).
      if (onchain) {
        try { await this.onchainPolicy.release({ amount: amt, asset, taskId }); } catch { /* keep original error */ }
      }
      throw e;
    }
    const entry = recordPayment(this.policy, { to, amount: amt, asset, taskId, txHash: hash });
    return {
      ...entry, service, ledger, memo, onchainAuthorizeTx: onchain?.hash ?? null,
      remainingToday: remainingToday(this.policy, asset),
      remainingTodayXlm: this.policy.caps.XLM ? remainingToday(this.policy, 'XLM') : undefined,
    };
  }

  report() {
    return {
      agent: this.address,
      caps: this.policy.caps,
      spentToday: this.policy.spentToday,
      dailyCapXlm: this.policy.dailyCapXlm,
      perCallCapXlm: this.policy.perCallCapXlm,
      spentTodayXlm: this.policy.spentTodayXlm,
      remainingTodayXlm: this.policy.caps.XLM ? remainingToday(this.policy, 'XLM') : undefined,
      payments: this.policy.payments,
    };
  }
}
