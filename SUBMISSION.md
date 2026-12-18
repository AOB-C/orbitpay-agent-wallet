# DoraHacks 提交稿（待用户确认，未注册未提交）

**Project name:** OrbitPay — Budget-Guarded Agent Wallet on Stellar

**Tagline:** AI agents pay per task on Stellar, but only inside a budget
policy enforced on-chain: daily cap, per-call cap, provider allowlist,
task-tagged memos — plus an x402 paid-API flow that refuses over-budget quotes.

**Description:**
Agent payments (x402/MPP) landed on Stellar in 2026, but handing an AI agent
a raw key is an accident waiting to happen: one prompt injection or runaway
loop drains the wallet. OrbitPay puts a budget policy between the agent and
the key, in two layers: a JS policy engine for instant typed errors, and a
Soroban policy contract as the on-chain source of truth for per-asset caps,
the provider allowlist and daily spend. The agent calls
`payForTask({to, amount, asset, taskId, service})`; the wallet pre-checks,
obtains an atomic on-chain `authorize` (check + record spend), then signs a
payment whose memo carries `task:<id>` for audit. Blocked payments are never
signed and return typed errors (DAILY_CAP / PER_CALL_CAP / NOT_ALLOWLISTED /
ASSET_NOT_ALLOWED) the agent can reason about.

It also ships an x402-style paid-API server + client: unpaid requests get a
402 quote, the agent pays through the policy-guarded wallet (over-budget or
non-allowlisted quotes are refused before signing), retries with an
X-PAYMENT proof, and the server verifies destination/amount/memo on Horizon
with replay protection.

**Repo:** https://github.com/AOB-C/orbitpay-agent-wallet
**Contract (testnet):** CDU22T6RV35QSZ2CWRMHFG4MQOZZQFF3TGIAYU434SWFQGDWX5E7J5YJ
**Demo:** `npm install && npm test && npm run demo && npm run x402-demo && npm run deploy-contract`
**Verified:** 13 JS unit tests + contract unit test; testnet XLM 3 + USDC 2
payments with both-asset blocking; on-chain authorize success/block matrix
(contract-result.json); x402 402→pay→200 with PER_CALL_CAP/NOT_ALLOWLISTED
refusals (x402-result.json). Tx hashes in README.
**Demo video:** demo-video.mp4（85 秒，英文字幕）
**What's unfinished (honest):** authorize is reserve-semantics (spend recorded
before payment submit; production would settle inside one Soroban invocation);
testnet USDC self-issued (mainnet = Circle issuer config); demo keys are
throwaway (mainnet needs custody hardening).

## 提交前清单
- [ ] 用户确认选题与提交
- [x] 建公开 GitHub 仓库并推送
- [ ] DoraHacks 注册/登录（用户账号），填表提交；提交前再核地区资格条款
- [x] 演示视频 demo-video.mp4 85秒
- [ ] 中奖后：Didit 身份+自拍验证、W-8BEN 税表（14 天内），奖金 XLM 发放
