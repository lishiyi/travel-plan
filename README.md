# Travel Plan — iPhone 主屏幕离线旅行助手（PWA）

面向 **iPhone Standalone PWA**、部署于 **GitHub Pages**、且 **公开代码零个人信息** 的通用离线旅行助手。

## 核心特性

- **隐私隔离（零个人信息）**
  - 仓库内仅包含一份 100% 虚构的「京都秋日 3 日示例行程」（`src/data/demoTrip.ts`）供公开预览。
  - `.gitignore` 默认拦截 `*.trip.json`、`*.enc.json`、`private-trips/` 与 `local-data/`。
  - 所有真实行程、记账与离线二维码图片均只保存在用户本机浏览器的 **IndexedDB**（`trips` + `blobs`）。
- **100% 离线与增量更新**
  - 通过 `vite-plugin-pwa`（Workbox `generateSW` + `autoUpdate`）与 3 层隔离缓存（`sw-delta.js` + `version.json`）预缓存全部静态资源，飞行模式 / 入关无信号环境下从 iPhone 主屏幕秒开。
- **iPhone 主屏幕专项体验**
  - 完整 iOS Standalone Meta（`viewport-fit=cover`、`black-translucent`、180/192/512px 图标）。
  - 顶部栏与底部毛玻璃 Tab Bar 严格适配安全区（`safe-area-inset-top/bottom`），热区 `>= 44px`，支持浅色 / 深色 / 跟随系统模式。
  - 一键复制（Toast 反馈）、Apple 地图 (`maps://?q=`) / Google Maps 切换、`tel:` / `mailto:` / `wa.me` 直连、`navigator.share` 调起 iOS 分享菜单存至「文件 / iCloud」。
- **五大核心模块**
  1. **行程（Itinerary）**：出发倒计时 / 旅途中自动定位当天、节奏胶囊切换（早起/轻松/交通）、预警卡片、可勾选时间轴、嵌入式今日随身包、今日餐饮、当晚酒店快捷入口与今日随手记。
  2. **清单（Checklists）**：行前待办与总行李清单切换、进度条、只看未完成、增删改查及一键复制行李模板。
  3. **票夹（Vault）**：登机牌风格航班卡、带中英文沟通模板的酒店卡、高亮核销必带物品的活动卡、本地 IndexedDB 离线凭证图库与纯白底全屏高亮亮码。
  4. **记账 & 工具（Budget & Tools）**：多口径预算进度、分类占比条形图、快速记账与自动汇率折算、三币联动离线汇率与小费速算、避坑锦囊、**全屏超大字沟通卡**与一键直拨应急卡。
  5. **行程库 & 同步（Trips & Sync）**：多行程切换与归档、明文 `.trip.json` 与 **Web Crypto（PBKDF2-SHA256 + AES-256-GCM）** `.enc.json` 导入导出、可选 GitHub 私有仓库 Push/Pull 同步（PAT 仅存本机 `localStorage`，绝不随 JSON 导出）。

## 本地开发与构建

```bash
npm install
npm run dev
npm run build
npm run preview
```

## 部署到 GitHub Pages

1. 仓库已内置 `.github/workflows/deploy.yml` 与 `vite.config.ts` 自动 `base` 适配（`GITHUB_ACTIONS` 时为 `/travel-plan/`）。
2. 在 GitHub 仓库的 **Settings → Pages → Source** 中选择 **GitHub Actions**。
3. 推送到 `main` 分支即自动完成构建与发布。

## 将自己的 Markdown 攻略转为行程 JSON

参考 [docs/MD_TO_JSON_PROMPT.md](./docs/MD_TO_JSON_PROMPT.md)，将任意 Markdown 攻略粘贴给大模型即可生成严格符合 `schemaVersion: "1.0.0"` 的 `.trip.json`，然后在 App 的 **「行程库 → 选择文件导入 / 粘贴 JSON 导入」** 中导入（或进一步加密导出为 `.enc.json`）。
