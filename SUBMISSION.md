# DoraHacks 提交稿（待用户确认，未注册未提交）

**Project name:** OrbitPay — Budget-Guarded Agent Wallet on Stellar

**Tagline:** AI agents pay per task on Stellar, but only inside a budget
policy: daily cap, per-call cap, provider allowlist, task-tagged memos.

**Description:**
Agent payments (x402/MPP) landed on Stellar in 2026, but handing an AI agent
a raw key is an accident waiting to happen: one prompt injection or runaway
loop drains the wallet. OrbitPay puts a policy engine between the agent and
the key. The agent calls `payForTask({to, amount, asset, taskId, service})`; the
wallet checks the provider allowlist, per-call cap and daily cap before
signing anything, and writes `task:<id>` into the Stellar memo so every
payment is auditable on-chain. Blocked payments never reach the network and
return typed errors the agent can reason about.

The testnet demo funds an agent wallet and two API providers via Friendbot,
settles three XLM micropayments and two USDC payments (trustlines + mint),
then shows the policy blocking over-budget, non-allowlisted, and oversized
payments in both assets (DAILY_CAP / NOT_ALLOWLISTED / PER_CALL_CAP).

**Repo:** (待建公开 GitHub 仓库后填)
**Demo:** `npm install && npm run demo` / dashboard `npm run serve`
**Testnet txs:** 见 README 表格（5 笔，2026-12-18）
**Demo video:** demo-video.mp4（85 秒，英文字幕）
**What's unfinished (honest):** policy state in-memory; Soroban on-chain
policy contract is the roadmap item; testnet USDC self-issued (mainnet = Circle issuer config).

## 提交前清单
- [ ] 用户确认选题与提交
- [ ] 建公开 GitHub 仓库并推送（连接器无建仓权限403，本地已git提交待推）
- [ ] DoraHacks 注册/登录（用户账号），填表提交
- [x] 演示视频 demo-video.mp4 85秒
- [ ] 中奖后：Didit 身份+自拍验证、W-8BEN 税表（14 天内），奖金 XLM 发放
