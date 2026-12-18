# OrbitPay — Budget-Guarded Agent Wallet on Stellar

AI agents increasingly pay for API calls, data, and compute per task
(x402 / agent payments). Giving an agent a raw private key means one prompt
injection or runaway loop can drain the wallet. **OrbitPay** puts a budget
policy between the agent and the key:

- **Per-asset daily + per-call caps** (XLM and USDC; spending one never eats the other)
- **Provider allowlist** — the agent can only pay approved services
- **Task id on every payment** — written into the Stellar memo (`task:<id>`)
  so all agent spend is auditable on-chain
- Blocked payments are never signed and never reach the network; the agent
  gets a typed `PolicyError` (`DAILY_CAP`, `PER_CALL_CAP`, `NOT_ALLOWLISTED`,
  `ASSET_NOT_ALLOWED`) it can reason about and report.
- **On-chain enforcement (Soroban)**: caps, allowlist and daily spend also
  live in a deployed policy contract; `authorize` atomically checks + records
  spend before the wallet signs, so the budget survives agent-host restarts.
- **x402 paid APIs**: an HTTP 402 quote is paid through the same
  policy-guarded wallet — an over-budget or non-allowlisted quote is refused
  before signing, and the server verifies the Stellar payment on Horizon.

Built for **Stellar Hacks: Full Orbit** (Dec 2026). Runs on Stellar testnet.
Demo video: `demo-video.mp4` (85s, captioned).

## Quick start

```bash
npm install
npm test                  # unit tests: policy engine + x402 (13 tests)
npm run demo              # end-to-end testnet demo (XLM + USDC)
npm run x402-demo         # HTTP 402 paid-API demo on testnet
npm run deploy-contract   # deploy Soroban policy contract + prove enforcement
npm run serve             # dashboard at http://localhost:8787
# contract unit test + wasm build (Rust):
cd contracts/policy && cargo test && cargo build --target wasm32v1-none --release
```

The demo funds (Friendbot) an agent wallet, two API providers, a rogue
account, and a test-USDC issuer (self-issued on testnet so the demo is fully
reproducible; on mainnet the issuer is Circle). It opens USDC trustlines,
mints 5 USDC to the agent, then:

**XLM** (daily cap 1.0, per-call 0.4)
1. Search API 0.25 XLM (`research-1`) ✅
2. Image API 0.40 XLM (`cover-1`) ✅
3. Search API 0.25 XLM (`research-2`) ✅ — 0.90/1.00 spent
4. Another 0.25 XLM → **blocked: DAILY_CAP** ⛔
5. Non-allowlisted provider → **blocked: NOT_ALLOWLISTED** ⛔
6. Single 0.90 XLM call → **blocked: PER_CALL_CAP** ⛔

**USDC** (daily cap 1.0, per-call 0.5, independent of XLM)
7. Data lookup 0.30 USDC (`data-1`) ✅
8. Image generation 0.30 USDC (`cover-usdc`) ✅ — 0.60/1.00 spent
9. Another 0.50 USDC → **blocked: DAILY_CAP** ⛔
10. Rogue provider in USDC → **blocked: NOT_ALLOWLISTED** ⛔
11. Single 0.90 USDC call → **blocked: PER_CALL_CAP** ⛔

## Architecture

```mermaid
flowchart LR
    A[AI agent] -->|payForTask / fetchPaid| W[AgentWallet]
    W -->|1. fast pre-check| P[JS policy engine<br/>caps + allowlist]
    W -->|2. authorize: check + record spend| C[Soroban policy contract<br/>on-chain caps / allowlist / daily spend]
    W -->|3. sign + submit, memo task:id| S[Stellar testnet<br/>XLM + USDC payments]
    API[Paid API server] -->|402 quote: price, payTo, taskId| A
    A -->|retry with X-PAYMENT tx proof| API
    API -->|verify destination/amount/memo| H[Horizon]
    S -.-> H
```

Payment path: JS pre-check (instant typed errors, works offline) → on-chain
`authorize` (source of truth; agent auth required, spend recorded atomically)
→ signed Stellar payment with `task:<id>` memo. If no contract is configured
the wallet falls back to the JS policy alone.

## On-chain policy contract (Soroban, testnet)

- **Contract ID:** `CDU22T6RV35QSZ2CWRMHFG4MQOZZQFF3TGIAYU434SWFQGDWX5E7J5YJ`
  ([stellar.expert](https://stellar.expert/explorer/testnet/contract/CDU22T6RV35QSZ2CWRMHFG4MQOZZQFF3TGIAYU434SWFQGDWX5E7J5YJ))
- Source: `contracts/policy/src/lib.rs` (Rust, soroban-sdk) —
  `set_cap` / `allow` / `deny` (admin), `authorize` (agent only),
  `spent` / `remaining` / `is_allowed` / `get_cap` (reads).
- Verified 2026-12-18 (`npm run deploy-contract`, `contract-result.json`):
  XLM cap 1.0/day, 0.4/call and USDC cap 1.0/day, 0.5/call set on-chain;
  authorize 0.25 ✅, rogue ⛔ `NOT_ALLOWLISTED`, 0.9 ⛔ `PER_CALL_CAP`,
  authorize 0.4 ✅, next 0.4 ⛔ `DAILY_CAP`; then a real 0.25 XLM payment
  through `payForTask` with on-chain authorization. Final on-chain
  spent/remaining: 0.9 / 0.1 XLM.

## x402 paid-API demo

`npm run x402-demo` (`src/x402.mjs`, `x402-result.json`): unpaid
`GET /data` → **402** with an x402-style `accepts` quote; the agent pays
0.25 XLM through the policy-guarded wallet and retries with an `X-PAYMENT`
proof header → **200** after the server verifies destination, amount and
`task:` memo on Horizon (replay of the same tx is rejected). A 0.9 XLM quote
is refused client-side (`PER_CALL_CAP`) and a non-allowlisted payee is
refused (`NOT_ALLOWLISTED`) — nothing is signed in either case.
Verified tx: [`a701ba40…d0f`](https://stellar.expert/explorer/testnet/tx/a701ba408ef6e05a1388b26e25fb268e2216036d8c9d4059a03c8e193bfa1d0f).

## How it compares

| Approach | Budget caps | Allowlist | Survives host restart/compromise | Agent-friendly errors | Notes |
|---|---|---|---|---|---|
| Raw key in agent | ❌ | ❌ | ❌ | ❌ | One prompt injection drains the wallet |
| Multisig / co-signer | ⚠️ manual approval | ⚠️ | ✅ | ❌ | Human in the loop kills per-call micropayments |
| x402 facilitator alone | ❌ (settles, doesn't budget) | ❌ | n/a | ⚠️ | Great payment rail, no spend governance |
| Smart account / passkey wallet | ⚠️ possible, heavy | ⚠️ | ✅ | ⚠️ | Strong, but big integration surface |
| **OrbitPay** | ✅ per-asset daily + per-call, on-chain | ✅ on-chain | ✅ Soroban contract is source of truth | ✅ typed `PolicyError` | JS pre-check + on-chain authorize + x402 client/server in one small repo |


## Verified testnet transactions

Demo run 2026-12-18, agent `GAWA4FKR6LVH5PQKJU3EJMAYZ6HVSNV34JPF3D5LR5ZVMXXLXXBH6F5Q`,
test-USDC issuer `GAFQN7SV46642JK3AT3BRSYHHMX6ODPCYX7NLE22MO5PDF55KSKAQAOK` (mint tx `d58a1c7a…`):

| Task | Amount | Tx |
|---|---|---|
| research-1 | 0.25 XLM | [`4bb9c490…455fd`](https://stellar.expert/explorer/testnet/tx/4bb9c4903a14bce7a6c142ca0611b5a0ccbf965f923056ca890f95a664c455fd) |
| cover-1 | 0.4 XLM | [`85893be2…c3f64`](https://stellar.expert/explorer/testnet/tx/85893be270536eb172d226043614b516736b39b88313094ab8307b87eecc3f64) |
| research-2 | 0.25 XLM | [`b5d9571b…b6548`](https://stellar.expert/explorer/testnet/tx/b5d9571b4aeb7f298950efee2d9c5ae68a592b4f3826bde2ae3ce8819e4b6548) |
| data-1 | 0.3 USDC | [`406bc79c…b2b8e`](https://stellar.expert/explorer/testnet/tx/406bc79c9ddd37ff9dcbe454f12b9462d396bad71c950894281a0d16c5ab2b8e) |
| cover-usdc | 0.3 USDC | [`5883f9a5…714bd`](https://stellar.expert/explorer/testnet/tx/5883f9a53997ae651119a21d6d7a80e931d8c6bb91b7d24abe920246d1a714bd) |

## Code layout

- `contracts/policy/` — Soroban policy contract (Rust): on-chain caps,
  allowlist, daily spend, atomic `authorize`
- `src/policy.mjs` — pure per-asset budget policy engine (JS pre-check / fallback)
- `src/onchainPolicy.mjs` — Soroban client + contract deploy helper
- `src/x402.mjs` — x402-style paid API server + policy-guarded client
- `src/stellar.mjs` — testnet client (Friendbot, trustlines, memo-tagged payments)
- `src/agentWallet.mjs` — `payForTask({to, amount, asset, taskId, service})` API
- `scripts/demo.mjs` / `scripts/x402-demo.mjs` / `scripts/deploy-contract.mjs`
- `scripts/record-demo.py` — records the captioned dashboard demo video
- `public/index.html` — spend dashboard
- `test/` — unit tests (13: policy + x402); contract test via `cargo test`

## Honest limitations / roadmap

- `authorize` records spend before the payment is submitted (reserve
  semantics): if the payment then fails, that day's budget stays consumed —
  fail-closed by design, at the cost of a possible wasted reservation.
  A production version would settle payment + authorization in one
  Soroban invocation (token transfer inside the contract).
- The JS policy alone (fallback mode, no contract configured) keeps spend
  in memory and resets on restart; the on-chain contract is the fix and is
  what the deploy demo uses.
- Testnet USDC is self-issued for reproducibility; mainnet would use Circle's
  USDC issuer — a config change, not a code change.
- Mainnet use needs key custody hardening (the demo generates throwaway keys).

## License

MIT
