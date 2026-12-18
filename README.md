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
Demo video (85s, captioned) is attached to the DoraHacks submission; it is
not stored in this repo — regenerate it anytime with
`python3 scripts/record-demo.py`.

## Threat model

- **In scope:** a prompt-injected or runaway agent. It can only call
  `payForTask` / `fetchPaid`; caps + allowlist are enforced in JS and again
  on-chain (`authorize`) before anything is signed, so the worst case is
  spending the daily cap to allowlisted providers, fully auditable by task id.
- **Out of scope:** a fully compromised host holding the agent key. It could
  bypass the wallet entirely; `authorize` is not cryptographically bound to
  the payment tx (see limitations), so we claim *bounded, auditable* loss
  under agent misbehavior — not host-compromise resistance. Key custody
  hardening is a mainnet prerequisite, not something this demo fakes.
- **Design trade-off:** `authorize` reserves budget before payment; if the
  payment then fails, the wallet calls `release` to roll the reservation
  back (proven in `contract-result.json`), so failures don't eat the budget.
  `release` is wallet-internal, not exposed in the agent-facing API.

## Quick start

```bash
npm install
npm test                  # unit tests: policy engine + x402 (15 tests)
npm run demo              # end-to-end testnet demo (XLM + USDC)
npm run x402-demo         # HTTP 402 paid-API demo on testnet (live CoinGecko data)
npm run serve             # dashboard at http://localhost:8787
# Soroban contract: build the wasm FIRST (deploy-contract reads it), then deploy:
rustup target add wasm32v1-none
cd contracts/policy && cargo test && cargo build --target wasm32v1-none --release && cd ../..
npm run deploy-contract   # deploy Soroban policy contract + prove enforcement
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

## Who pays whom: a concrete scenario

A research agent with a **$1/day API budget** buys per-call services instead
of holding subscriptions: a web-search call at **$0.25**, an image
generation at **$0.25**, a market-data snapshot at **$0.25** — four calls a
day, each paid in USDC over x402, no card on file with any provider. The
operator sets the caps once (daily $1, per-call $0.40, allowlist = the three
providers); the agent can spend autonomously inside that envelope and
physically cannot exceed it, even if a prompt injection tells it to "buy
1000 calls" or pay an attacker's address. Every payment carries its task id
in the memo, so the operator reconciles spend per task from Horizon alone.
The x402 demo below is exactly this shape: the paid `/data` endpoint serves
a **live XLM/USD price fetched from CoinGecko's free API** only after the
agent's 0.25 XLM payment verifies on Horizon.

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

- **Contract ID:** `CCLHO26OFSDRZ73AWR5JTRUBLIINP7KTLOSVHLYIC7HX53LYINZSG4GR`
  ([stellar.expert](https://stellar.expert/explorer/testnet/contract/CCLHO26OFSDRZ73AWR5JTRUBLIINP7KTLOSVHLYIC7HX53LYINZSG4GR))
- Wasm hash: `56991df7c752b761fc1322f07fadc9eaeecb4068c9fefaad122b31bee71be00f` — equals `sha256sum` of
  `contracts/policy/target/wasm32v1-none/release/orbitpay_policy.wasm` built
  from this repo, so the deployed contract is exactly this source.
  Upload tx [`dd14fe74…`](https://stellar.expert/explorer/testnet/tx/dd14fe74201c183a6cdca001448b9f685bf058aae26bea99a09ff8ee7ffc4f16),
  create tx [`ae99d296…`](https://stellar.expert/explorer/testnet/tx/ae99d2969b509936ce46e2781842099a2cfad0a99e05c3a3a1ba76af1046424c).
- Source: `contracts/policy/src/lib.rs` (Rust, soroban-sdk) —
  `set_cap` / `allow` / `deny` (admin), `authorize` / `release` (agent only),
  `spent` / `remaining` / `is_allowed` / `get_cap` (reads).
- Verified 2026-12-18 (`npm run deploy-contract`, `contract-result.json`):
  XLM cap 1.0/day, 0.4/call and USDC cap 1.0/day, 0.5/call set on-chain;
  authorize 0.25 ✅, rogue ⛔ `NOT_ALLOWLISTED`, 0.9 ⛔ `PER_CALL_CAP`,
  authorize 0.4 ✅, next 0.4 ⛔ `DAILY_CAP`; authorize 0.1 + `release` 0.1
  ✅ (failed-payment rollback, spent back to 0.65); then a real 0.25 XLM
  payment through `payForTask` with on-chain authorization
  (tx [`10575346…`](https://stellar.expert/explorer/testnet/tx/10575346e0476f416c7b31aced667900d26c75cd1acaa78350da4232a190ac4d)). Final on-chain
  spent/remaining: 0.9 / 0.1 XLM.

## x402 paid-API demo

`npm run x402-demo` (`src/x402.mjs`, `x402-result.json`): unpaid
`GET /data` → **402** with an x402-style `accepts` quote; the agent pays
0.25 XLM through the policy-guarded wallet and retries with an `X-PAYMENT`
proof header → **200** after the server verifies destination, amount and
`task:` memo on Horizon (replay of the same tx is rejected). A 0.9 XLM quote
is refused client-side (`PER_CALL_CAP`) and a non-allowlisted payee is
refused (`NOT_ALLOWLISTED`) — nothing is signed in either case.
Latest verified run (2026-12-18, live CoinGecko price behind the paywall):
tx [`b26ca68d…ec1`](https://stellar.expert/explorer/testnet/tx/b26ca68d49a92e0a6c71d592de2ae9cf5f390e53ae1fa1997c1111c54bf5bec1).

## How it compares

| Approach | Budget caps | Allowlist | Survives host restart | Agent-friendly errors | Notes |
|---|---|---|---|---|---|
| Raw key in agent | ❌ | ❌ | ❌ | ❌ | One prompt injection drains the wallet |
| Multisig / co-signer | ⚠️ manual approval | ⚠️ | ✅ | ❌ | Human in the loop kills per-call micropayments |
| x402 facilitator alone | ❌ (settles, doesn't budget) | ❌ | n/a | ⚠️ | Great payment rail, no spend governance |
| Smart account / passkey wallet | ⚠️ possible, heavy | ⚠️ | ✅ | ⚠️ | Strong, but big integration surface |
| **OrbitPay** | ✅ per-asset daily + per-call, on-chain | ✅ on-chain | ✅ Soroban contract is source of truth | ✅ typed `PolicyError` | JS pre-check + on-chain authorize + x402 client/server in one small repo; full host compromise still bounded by caps but see limitations |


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
- `test/` — unit tests (15: policy + x402); contract test via `cargo test`

## Honest limitations / roadmap

- `authorize` is **not cryptographically bound to the payment transaction**
  that follows it: the contract records "agent may spend X to provider Y for
  task Z" (emitted as an event), but a fully compromised host holding the
  agent key could take that authorization and sign a payment to a different
  address/amount. Caps still bound total daily loss, and the memo/event
  trail makes the diversion auditable, but "survives host compromise" would
  overstate it — closing this needs the token transfer inside the contract
  (roadmap below).
- `authorize` reserves spend before the payment is submitted; if the
  payment then fails, the wallet calls `release` to roll the reservation
  back (best effort — if the release itself fails, that day's budget stays
  consumed, fail-closed). A production version would settle payment +
  authorization in one Soroban invocation (token transfer inside the
  contract), removing the reserve/release pair entirely.
- The JS policy alone (fallback mode, no contract configured) keeps spend
  in memory and resets on restart; the on-chain contract is the fix and is
  what the deploy demo uses.
- Testnet USDC is self-issued for reproducibility; mainnet would use Circle's
  USDC issuer — a config change, not a code change.
- Mainnet use needs key custody hardening (the demo generates throwaway keys).
- The x402 replay guard persists redeemed tx hashes to a local JSON file
  (`replayStorePath`), so it survives restarts of a single server process;
  multi-instance deployments need a shared store. Payment verification
  requires the **exact** quoted amount (x402 `exact` scheme).

## Submission eligibility note

Built for Stellar Hacks: Full Orbit on DoraHacks. The official rules exclude
residents of Cuba, Iran, North Korea, Syria and Russian-occupied regions of
Ukraine (among others); China is not on the exclusion list. Entrants must
also not reside where holding/receiving cryptocurrency is illegal or requires
a licence — that judgement is the entrant's own. Winners complete Didit
identity + selfie verification and a W-8BEN within 14 days; prizes settle in
XLM.

## License

[MIT](LICENSE)
