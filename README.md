# ETH 双策略助手 v0.3

交易软件式移动端 PWA：**长线现货底部吸筹 + 短线回补/修复 + 大行情实时监控**。
零依赖、可离线；**日报在云端自动跑（GitHub Actions 免费），不需要任何 AI / Claude**。

---

## 一、两套策略（内置规则）

### 长线现货底部吸筹
- 预算 = 40% 时间定投 + 60% 机会资金
- ATH 回撤五档：**−70% 1,486 / −75% 1,238 / −80% 991 / −85% 743 / −90% 495**（权重 1 : 1.5 : 2 : 2.5 : 3）
- MVRV 系数：>0.9 不买 · 0.8–0.9 ×0.5 · 0.6–0.8 ×1 · 0.5–0.6 ×1.5 · <0.5 ×2.5
- 止盈：MVRV > 2.0 或成本 ×2.5 时减 30%
- 铁律：闲钱、无杠杆、不追价，每 3 天复盘

### 短线回补 / 修复
- 做空：反抽到 0.382/0.5/0.618 回撤或空头清算带，止损放带外 3–5%
- 做多：跌破多头清算带后收回再买
- 3 倍逐仓、0.01 ETH 一档、单笔风险 ≤0.3%，**净 R:R 已扣双边手续费+滑点**
- 5 项检查：ETF 流出 / 费率过热 / OI 激增 / BTC 破位 / 48h 内大事件

---

## 二、自动日报（云端，免费，无需 Claude）

| 报告 | 时间（北京时间） | 生成方式 |
|---|---|---|
| 短线日报 | **每天 08:00 / 18:00** | GitHub Actions cron（UTC 00:00 / 10:00） |
| 长线报告 | **每 3 天 08:00** | 同上，脚本内判断周期，非周期日自动跳过 |
| 手动 | 随时 | App「报告 → 一键生成」；或 Actions 页面 Run workflow |

**原理**：Actions 定时拉公开行情 → 规则引擎算 R:R / 净 R:R / 检查项 → 写 `reports/latest-*.json` 提交回仓库（PWA 展示）→ 推送到手机。
**不调用任何大模型**，纯 Node 脚本，结果可复现。

> GitHub 免费 cron 可能有 1–10 分钟延迟；要秒级准点用 VPS（见下）。

---

## 三、大行情实时模块（按需开启）

猛跌猛涨时打开，平时关掉，不浪费流量/电量。

| 方式 | 成本 | 时效 | 说明 |
|---|---|---|---|
| **App 内开关**（行情 → ⚡ 大行情监控） | $0 | 10 秒 | 手机页面开着时轮询 5m 涨跌/量比/关键位，触发弹横幅+震动，可推 ntfy；关掉即停 |
| **Node 常驻**（`scripts/monitor.mjs`） | VPS $0–5/月 | 15 秒 | 任何 VPS/树莓派/常开电脑，`node scripts/monitor.mjs`，触发推 Bark/ntfy/Telegram |
| **Cloudflare Worker**（`cloudflare/`） | **$0** | 1 分钟 | 官方 cron 每分钟跑一次，无服务器；需 CF 账号 + 一个 KV 做冷却 |

触发条件（可在 App 里调）：
- 5 分钟涨跌 ≥ **0.8%**
- 15 分钟涨跌 ≥ **1.5%**
- 5 分钟量比 ≥ **3 倍**
- 突破关键位（默认 1401 / 1440 / 1484 / 1500）
- 同类提醒冷却 5 分钟

触发后自动生成「大行情快报」（含最新关键位与两套计划），可一键复制/推送。

---

## 四、部署（推荐 GitHub，5 分钟）

1. 新建仓库，上传本文件夹全部内容；
2. Settings → Pages → main 分支 `/root` → 得到 `https://你的名字.github.io/仓库名/`；
3. Settings → Secrets and variables → Actions：
   - `BARK_URL`（iOS Bark）或 `NTFY_TOPIC`（安卓/iOS ntfy）——二选一即可；
   - 可选 Variables：`MVRV`、`ETF_FLOW`、`BTC_PRICE`；
4. Actions → **ETH 策略报告** → Run workflow，验证报告入库 + 手机收到；
5. 手机打开 Pages 网址 → 添加到主屏幕。

### Cloudflare Worker（大行情每分钟监控）
```bash
cd cloudflare
npx wrangler kv namespace create ETH_KV     # 把返回 id 填进 wrangler.toml
npx wrangler secret put NTFY_TOPIC          # 手机 ntfy 订阅的 topic
npx wrangler deploy
```
部署后 Cron 每分钟自动跑；触发即推 ntfy / Telegram。

### VPS / 常开电脑
```bash
node scripts/monitor.mjs                    # 大行情监控（常驻）
crontab: 0 0,10 * * * node scripts/generate-report.mjs --mode=auto
```
或用 Dockerfile 托管静态站。

---

## 五、手机推送（全部免费）

| 渠道 | 配置 | 说明 |
|---|---|---|
| **Bark（iOS）** | `BARK_URL` = `https://api.day.app/你的KEY` | 最省事 |
| **ntfy（安卓/iOS）** | `NTFY_TOPIC` = 你订阅的 topic | App 内“推到手机”也用它 |
| Telegram | `TG_BOT_TOKEN` + `TG_CHAT_ID` | @BotFather / @userinfobot |
| 钉钉 / 飞书 | `DINGTALK_WEBHOOK` / `FEISHU_WEBHOOK` | 群机器人 Webhook |
| Server酱 | `SERVERCHAN_KEY` | sct.ftqq.com |

---

## 六、成本

| 项 | 费用 |
|---|---|
| GitHub Actions + Pages | **$0** |
| Cloudflare Worker + KV | **$0**（免费额度远超用量） |
| 行情 API（Binance/OKX/CoinGecko） | **$0** |
| 推送（Bark/ntfy/Telegram） | **$0** |
| 可选：VPS 常驻监控 | $3–5/月 |
| AI / Claude | **不需要，$0** |

---

## 七、目录

```
eth-strategy-app/
├─ index.html / styles.css / app.js    交易软件式 PWA
├─ config.js                           ★ 策略参数（迭代入口）
├─ report.js                           报告逻辑（浏览器/Node 共用）
├─ data.js                             行情层 + 大行情快照
├─ manifest.webmanifest / sw.js / icon.svg
├─ reports/                            云端报告（Actions 自动提交）
├─ scripts/generate-report.mjs         日报/三日报 + 推送
├─ scripts/monitor.mjs                 大行情常驻监控（VPS/PC）
├─ scripts/test-report.mjs             报告逻辑测试
├─ scripts/test-ui.mjs                 UI 冒烟测试
├─ cloudflare/worker.js + wrangler.toml  免费每分钟监控 Worker
├─ .github/workflows/reports.yml       定时任务（08:00 / 18:00 + 手动）
└─ vercel.json / netlify.toml / Dockerfile
```

## 八、本地运行

```bash
node scripts/test-report.mjs     # 报告测试
node scripts/test-ui.mjs         # UI 冒烟测试
node scripts/generate-report.mjs --mode=short --mock --dry
node scripts/monitor.mjs         # 大行情监控（Ctrl+C 停止）
python -m http.server 8080       # 预览 App
```

---

## 九、注意

- 本机/沙箱可能没有外网，真实行情拉取以部署环境（GitHub/浏览器/VPS）为准。
- 免费行情有机会延迟/限流；实盘以交易所数据为准。
- GitHub 免费 cron 有 1–10 分钟延迟，且仓库 60 天无活动会暂停 schedule（每次提交报告即算活动）。
- 本工具只做记录与计算，**不构成投资建议**；合约可能亏损全部保证金。
- 内置示例报告来自 2026-12-06 盘面，首次 Actions 运行后被真实数据替换。
