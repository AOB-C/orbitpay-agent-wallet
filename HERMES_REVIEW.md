# Hermes 评审材料 — OrbitPay

## 比赛
- DoraHacks Stellar Hacks: Full Orbit，北京时间 2026-12-30 04:00 截止
- 前 10 名分 $10,000（1st $3,000 / 2nd $2,000 / 3rd $1,250 / 4th $1,000 / 5th $750 / 6-10th 各 $400），XLM 结算
- 提交材料：公开开源仓库 + README + 运行说明；testnet/mainnet 部署附合约 ID 或 tx hash；演示视频可选
- 评审权重：可运行 30 / 创新 25 / 市场契合 25 / 代码质量 20，只算比赛期间工作

## 作品
OrbitPay — Budget-Guarded Agent Wallet on Stellar。AI agent 按任务付 API 费，
双层预算策略：JS 策略引擎快速预检（类型化错误）+ Soroban 合约链上强制
（per-asset 日上限/单笔上限/供应商白名单/日消费，authorize 原子检查+记账），
每笔 memo 写 `task:<id>` 可审计；违规支付不签名。另含 x402 风格付费 API：
402 报价→策略钱包付款→X-PAYMENT 证明重试→服务端 Horizon 验证+防重放；
超额/非白名单报价在签名前被拒。

## 已验证证据（2026-12-18）
- JS 单测 13/13（policy 9 + x402 4）；合约 cargo test 通过
- testnet 实跑：XLM 3 笔、USDC 2 笔支付成功；两种资产均有 DAILY_CAP / NOT_ALLOWLISTED / PER_CALL_CAP 拦截，tx hash 见 README
- Soroban 合约已部署 testnet：CDU22T6RV35QSZ2CWRMHFG4MQOZZQFF3TGIAYU434SWFQGDWX5E7J5YJ
  （deploy-contract 实跑：链上 set_cap/allow、authorize 成功 2 + 拦截 3 类、
  payForTask 链上授权后真实支付，终态 spent/remaining 0.9/0.1 XLM，见 contract-result.json）
- x402 实跑：402→付 0.25 XLM→200（tx a701ba40…d0f），0.9 报价 PER_CALL_CAP 拒、
  非白名单 NOT_ALLOWLISTED 拒，见 x402-result.json
- 演示视频 85 秒英文烧录字幕（demo-video.mp4，仓库 Release/本地）
- README 含架构图（mermaid）+ 竞品对比表

## 请 Hermes 核
1. 地区资格条款提交前在 DoraHacks 页再核一遍（镜像站未见排除中国大陆，官方 rules 页曾抓取失败）
2. testnet USDC 为自发行，主网需换 Circle issuer——README 标注是否够诚实
3. authorize 为 reserve 语义（先记账后支付，支付失败预算仍消耗，fail-closed）——limitations 是否写清、是否应改合约内结算
4. 公开仓库文件是否齐全、README 运行说明是否可复现（npm 三条 demo + cargo test）
5. 中奖后 Didit 身份+自拍验证、14 天内交 W-8BEN 税表
6. 按评审权重给分，指出最弱一项和补强建议
