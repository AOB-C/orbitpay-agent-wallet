# Hermes 评审材料 — OrbitPay

## 比赛
- DoraHacks Stellar Hacks: Full Orbit，北京时间 2026-12-30 04:00 截止
- 前 10 名分 $10,000（1st $3,000 / 2nd $2,000 / 3rd $1,250 / 4th $1,000 / 5th $750 / 6-10th 各 $400），XLM 结算
- 提交材料：公开开源仓库 + README + 运行说明；testnet/mainnet 部署附合约 ID 或 tx hash；演示视频可选
- 评审权重：可运行 30 / 创新 25 / 市场契合 25 / 代码质量 20，只算比赛期间工作

## 作品
OrbitPay — Budget-Guarded Agent Wallet on Stellar。AI agent 按任务付 API 费，钱包在签名前强制日上限、单笔上限、供应商白名单，每笔 memo 写 `task:<id>` 可审计；违规支付不签名、不上链，返回类型化错误。

## 已验证证据
- 单测 9/9 过（含 USDC per-asset caps 用例）
- testnet 实跑：XLM 3 笔、USDC 2 笔支付成功；两种资产均有 DAILY_CAP / NOT_ALLOWLISTED / PER_CALL_CAP 拦截，tx hash 见 README
- 演示视频 85 秒英文烧录字幕（demo-video.mp4，仓库 Release/本地）

## 请 Hermes 核
1. 地区资格条款提交前在 DoraHacks 页再核一遍（镜像站未见排除中国大陆，官方 rules 页曾抓取失败）
2. testnet USDC 为自发行，主网需换 Circle issuer——README 标注是否够诚实
3. 策略状态仍在内存、Soroban 链上策略为路线图——limitations 是否写清
4. 公开仓库文件是否齐全、README 运行说明是否可复现
5. 中奖后 Didit 身份+自拍验证、14 天内交 W-8BEN 税表
6. 按评审权重给分，指出最弱一项和补强建议
