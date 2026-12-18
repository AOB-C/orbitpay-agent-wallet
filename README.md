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

Built for **Stellar Hacks: Full Orbit** (Dec 2026). Runs on Stellar testnet.
Demo video: `demo-video.mp4` (85s, captioned).

## Quick start

```bash
npm install
npm test        # policy engine unit tests (9 tests)
npm run demo    # end-to-end testnet demo (XLM + USDC), writes demo-result.json
npm run serve   # dashboard at http://localhost:8787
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

- `src/policy.mjs` — pure per-asset budget policy engine (no network, fully tested)
- `src/stellar.mjs` — testnet client (Friendbot, trustlines, memo-tagged payments)
- `src/agentWallet.mjs` — `payForTask({to, amount, asset, taskId, service})` API
- `scripts/demo.mjs` — end-to-end demo (XLM + USDC)
- `scripts/record-demo.py` — records the captioned dashboard demo video
- `public/index.html` — spend dashboard
- `test/policy.test.mjs` — unit tests (9)

## Honest limitations / roadmap

- Policy state is in-memory (daily spend resets on restart). Next step:
  persist spend, or move enforcement on-chain with a Soroban policy contract /
  smart-account delegated auth so caps hold even if the agent host is compromised.
- Testnet USDC is self-issued for reproducibility; mainnet would use Circle's
  USDC issuer — a config change, not a code change.
- Mainnet use needs key custody hardening (the demo generates throwaway keys).

## License

MIT
