# 部署到 GitHub 仓库 `nightagainstworld/001`（不用 git、不用 Claude）

> 目标：把这个 App 传进仓库，启用 Pages + 定时 Actions，手机能打开、08:00/18:00 自动收日报、大行情可实时监控。
> 全程在网页上点，不需要装 git，也不需要把 token 发给任何人。

---

## 第 1 步：解压

把 `eth-strategy-app-upload.zip` 解压到电脑任意位置，得到 `eth-strategy-app` 文件夹。

## 第 2 步：上传到仓库

1. 打开 https://github.com/nightagainstworld/001
2. 点 **Add file → Upload files**
3. 把解压出来的**所有文件和文件夹**（包括 `.github`、`scripts`、`cloudflare`、`reports`）一起拖进上传区
   - Chrome / Edge 支持直接拖文件夹；如果不行，用下面「备用方案」
4. 下方 Commit message 填 `feat: eth strategy app v0.3.0`，点 **Commit changes**

### 备用方案（拖不了文件夹时）
- 先上传根目录文件（index.html、app.js、config.js、report.js、data.js、styles.css、sw.js、manifest.webmanifest、icon.svg、package.json、README.md、vercel.json、netlify.toml、Dockerfile）；
- 再点 **Add file → Create new file**，文件名直接输入 `.github/workflows/reports.yml`（GitHub 会自动建目录），把工作流内容粘进去；
- 同样方式创建 `scripts/generate-report.mjs`、`scripts/monitor.mjs`、`reports/latest-short.json` 等。

## 第 3 步：开启 Pages

1. 仓库 **Settings → Pages**
2. Source 选 **Deploy from a branch**
3. Branch 选 **main**，目录选 **/ (root)**，Save
4. 等 1–2 分钟，地址是：**https://nightagainstworld.github.io/001/**
   - 手机打开这个地址，Safari/Chrome 菜单里「添加到主屏幕」即可当 App 用

## 第 4 步：配置手机推送（二选一）

仓库 **Settings → Secrets and variables → Actions → New repository secret**：

| 手机 | Secret 名 | 值 |
|---|---|---|
| iPhone（Bark） | `BARK_URL` | Bark App 里复制的 `https://api.day.app/你的KEY` |
| 安卓/iPhone（ntfy） | `NTFY_TOPIC` | 手机 ntfy App 里订阅的 topic（如 `eth-lead-8f3k2`） |

可选 **Variables**（不配也行）：`MVRV`、`ETF_FLOW`、`BTC_PRICE`。

## 第 5 步：允许 Actions 写回仓库

仓库 **Settings → Actions → General → Workflow permissions** 选 **Read and write permissions**，Save。
（否则 Actions 能生成报告但提交不回仓库，App 里看不到云端报告。）

## 第 6 步：跑一次验证

1. 打开仓库 **Actions** 标签；若提示启用，点 **I understand my workflows, go ahead and enable them**
2. 左侧选 **ETH 策略报告** → 右侧 **Run workflow** → Run
3. 等 1–2 分钟：
   - `reports/latest-short.json` 有更新；
   - 手机收到推送（配了 Secrets 的话）；
   - Actions 里是绿色对勾。

## 第 7 步：确认 App

- 打开 https://nightagainstworld.github.io/001/ ，顶部能看到 ETH 实时价格；
- 「报告」页能看到云端最新日报；
- 「行情 → ⚡ 大行情监控」打开开关，即可 10 秒级监控；关掉即停。

## 第 8 步（可选）：云端每分钟实时监控

想关屏也收大行情提醒（免费）：

```bash
cd cloudflare
npx wrangler kv namespace create ETH_KV    # 返回 id 填进 wrangler.toml
npx wrangler secret put NTFY_TOPIC
npx wrangler deploy
```

---

## 常见问题

| 问题 | 解决 |
|---|---|
| Pages 404 | 等 2 分钟；确认 Settings → Pages 的目录是 `/ (root)` |
| Actions 没跑 | Actions 标签里手动 Run workflow；确认仓库 Settings 允许 Actions |
| 报告没提交回仓库 | 第 5 步 Workflow permissions 改成 Read and write |
| 手机没收到推送 | Secrets 名字拼写；ntfy 手机端先订阅同名 topic |
| 价格显示“手动” | 浏览器被墙/断网；App 会退回手动输入，不影响其他功能 |
| 截图/样式异常 | 强制刷新（下拉刷新或清缓存） |

---

## 传完之后

告诉我一声，我可以通过 GitHub 只读 API 帮你检查：文件是否齐全、Pages 地址、Actions 是否成功、`reports/` 是否有新报告。
