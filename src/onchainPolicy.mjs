// On-chain budget policy client (Soroban contract in contracts/policy).
// The contract is the source of truth for caps/allowlist/daily spend; the
// JS policy engine remains a fast pre-check / fallback when no contract is
// configured. Amounts cross the wire in stroops (1 unit = 10^7).
import * as StellarSdk from '@stellar/stellar-sdk';

export const SOROBAN_RPC = 'https://soroban-testnet.stellar.org';
const ERROR_NAMES = { 1: 'NOT_ALLOWLISTED', 2: 'PER_CALL_CAP', 3: 'DAILY_CAP', 4: 'ASSET_NOT_ALLOWED', 5: 'BAD_AMOUNT', 6: 'NOT_INITIALIZED' };

export class OnchainPolicyError extends Error {
  constructor(code, raw) { super(`on-chain policy: ${code}`); this.code = code; this.raw = raw; }
}

const sym = (s) => StellarSdk.nativeToScVal(s, { type: 'symbol' });
const i128 = (n) => StellarSdk.nativeToScVal(BigInt(Math.round(n * 1e7)), { type: 'i128' });
const addr = (pk) => StellarSdk.Address.fromString(pk).toScVal();

export class OnchainPolicy {
  constructor({ contractId, adminKeypair, agentKeypair, rpcUrl = SOROBAN_RPC }) {
    this.contractId = contractId;
    this.admin = adminKeypair;
    this.agent = agentKeypair;
    this.server = new StellarSdk.rpc.Server(rpcUrl);
    this.contract = new StellarSdk.Contract(contractId);
  }

  async #invoke(keypair, method, args) {
    const account = await this.server.getAccount(keypair.publicKey());
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
    }).addOperation(this.contract.call(method, ...args)).setTimeout(60).build();
    let prepared;
    try {
      prepared = await this.server.prepareTransaction(tx);
    } catch (e) {
      const m = /Error\(Contract, #(\d+)\)/.exec(String(e.message ?? e));
      if (m) throw new OnchainPolicyError(ERROR_NAMES[Number(m[1])] ?? `CONTRACT_${m[1]}`, String(e.message ?? e));
      throw e;
    }
    prepared.sign(keypair);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
    for (let i = 0; i < 30; i++) {
      const got = await this.server.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') {
        return { hash: sent.hash, value: got.returnValue ? StellarSdk.scValToNative(got.returnValue) : null };
      }
      if (got.status === 'FAILED') throw new Error(`tx failed: ${sent.hash}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`tx not confirmed: ${sent.hash}`);
  }

  async #read(method, args) {
    const account = await this.server.getAccount(this.agent.publicKey());
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
    }).addOperation(this.contract.call(method, ...args)).setTimeout(60).build();
    const sim = await this.server.simulateTransaction(tx);
    if (StellarSdk.rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return StellarSdk.scValToNative(sim.result.retval);
  }

  setCap(asset, daily, perCall) { return this.#invoke(this.admin, 'set_cap', [sym(asset), i128(daily), i128(perCall)]); }
  allow(provider) { return this.#invoke(this.admin, 'allow', [addr(provider)]); }
  isAllowed(provider) { return this.#read('is_allowed', [addr(provider)]); }
  async spent(asset) { return Number(await this.#read('spent', [sym(asset)])) / 1e7; }
  async remaining(asset) { return Number(await this.#read('remaining', [sym(asset)])) / 1e7; }

  /** Check + record spend on-chain. Throws OnchainPolicyError if blocked. */
  async authorize({ to, amount, asset = 'XLM', taskId }) {
    const task = String(taskId).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || 'task';
    const { hash, value } = await this.#invoke(this.agent, 'authorize', [addr(to), sym(asset), i128(amount), sym(task)]);
    return { hash, remainingToday: Number(value) / 1e7 };
  }

  /** Release a reservation after a failed payment (wallet-internal). */
  async release({ amount, asset = 'XLM', taskId }) {
    const task = String(taskId).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || 'task';
    const { hash, value } = await this.#invoke(this.agent, 'release', [sym(asset), i128(amount), sym(task)]);
    return { hash, remainingToday: Number(value) / 1e7 };
  }
}

/** Upload wasm + create contract instance. Returns {contractId, wasmHash, uploadTx, createTx}. */
export async function deployPolicyContract({ adminKeypair, agentKeypair, wasm, rpcUrl = SOROBAN_RPC }) {
  const server = new StellarSdk.rpc.Server(rpcUrl);
  async function submit(keypair, op) {
    const account = await server.getAccount(keypair.publicKey());
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
    }).addOperation(op).setTimeout(60).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(keypair);
    const sent = await server.sendTransaction(prepared);
    if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
    for (let i = 0; i < 30; i++) {
      const got = await server.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') return { hash: sent.hash, returnValue: got.returnValue };
      if (got.status === 'FAILED') throw new Error(`tx failed: ${sent.hash}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`tx not confirmed: ${sent.hash}`);
  }
  const up = await submit(adminKeypair, StellarSdk.Operation.uploadContractWasm({ wasm }));
  const wasmHash = Buffer.from(StellarSdk.scValToNative(up.returnValue));
  const salt = Buffer.from(StellarSdk.hash(Buffer.from(`orbitpay-${Date.now()}`)));
  const created = await submit(adminKeypair, StellarSdk.Operation.createCustomContract({
    address: StellarSdk.Address.fromString(adminKeypair.publicKey()),
    wasmHash,
    salt,
    constructorArgs: [addr(adminKeypair.publicKey()), addr(agentKeypair.publicKey())],
  }));
  const contractId = String(StellarSdk.scValToNative(created.returnValue));
  return { contractId, wasmHash: Buffer.from(wasmHash).toString('hex'), uploadTx: up.hash, createTx: created.hash };
}
