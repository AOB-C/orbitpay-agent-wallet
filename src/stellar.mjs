// Stellar testnet client: fund accounts via Friendbot, trustlines for
// issued assets (USDC), and memo-tagged micropayments so every agent
// payment is auditable on-chain.
import * as StellarSdk from '@stellar/stellar-sdk';

export const HORIZON = 'https://horizon-testnet.stellar.org';
export const FRIENDBOT = 'https://friendbot.stellar.org';

const server = new StellarSdk.Horizon.Server(HORIZON);

export function newKeypair() {
  return StellarSdk.Keypair.random();
}

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(`${FRIENDBOT}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`friendbot failed: HTTP ${res.status}`);
  return res.json();
}

export async function getBalance(publicKey, assetCode = 'XLM', issuer = null) {
  const account = await server.loadAccount(publicKey);
  const bal = assetCode === 'XLM'
    ? account.balances.find((b) => b.asset_type === 'native')
    : account.balances.find((b) => b.asset_code === assetCode && b.asset_issuer === issuer);
  return bal ? Number(bal.balance) : 0;
}

export async function getBalanceXlm(publicKey) {
  return getBalance(publicKey, 'XLM');
}

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; await new Promise(r => setTimeout(r, 2000)); }
  }
  throw last;
}

async function submit(keypair, buildOps, memoText) {
  const source = await withRetry(() => server.loadAccount(keypair.publicKey()));
  let builder = new StellarSdk.TransactionBuilder(source, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  });
  for (const op of buildOps()) builder = builder.addOperation(op);
  if (memoText) builder = builder.addMemo(StellarSdk.Memo.text(memoText.slice(0, 28)));
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  const result = await withRetry(() => server.submitTransaction(tx), 2);
  return { hash: result.hash, ledger: result.ledger };
}

/** Open a trustline so an account can hold an issued asset (e.g. USDC). */
export async function addTrustline({ keypair, assetCode, issuer, limit }) {
  return submit(keypair, () => [
    StellarSdk.Operation.changeTrust({
      asset: new StellarSdk.Asset(assetCode, issuer),
      ...(limit ? { limit: String(limit) } : {}),
    }),
  ]);
}

/**
 * Send a micropayment in XLM (native) or an issued asset such as USDC
 * (pass assetCode + issuer). Memo carries `task:<taskId>`.
 */
export async function sendMicropayment({ fromKeypair, to, amount, amountXlm, assetCode = 'XLM', issuer = null, taskId }) {
  const amt = amount ?? amountXlm;
  const asset = assetCode === 'XLM'
    ? StellarSdk.Asset.native()
    : new StellarSdk.Asset(assetCode, issuer);
  const memo = `task:${taskId}`.slice(0, 28);
  const { hash, ledger } = await submit(fromKeypair, () => [
    StellarSdk.Operation.payment({ destination: to, asset, amount: amt.toFixed(7) }),
  ], memo);
  return { hash, ledger, memo };
}

export function explorerTxUrl(hash) {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}
export function explorerAccountUrl(publicKey) {
  return `https://stellar.expert/explorer/testnet/account/${publicKey}`;
}
