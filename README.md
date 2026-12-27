# 个人账单分析器（Ledger Analyzer）

《数智编程技术基础及应用》个人标志性成果 · 陈志洲 · v1.0.0

GitHub 仓库：https://github.com/czz11471877/ledger-analyzer

一个可安装的 Windows 桌面应用：**说一句自然语言消费描述，AI 自动拆出金额、分类和日期入库**，再用本地统计图表、消费洞察和预算通知告诉你钱花在哪。

## 核心闭环

输入「周二食堂午饭 18.5，顺手买了杯奶茶 12，公交 6 块」→ 在线大模型（或本地统计分类降级）解析为 3 笔 → 逐条确认/修改 → 写入本地 SQLite → 总览图表与 AI 洞察更新 → 明细可检索、编辑、删除、导出 → 预算超支时系统通知。

## 技术栈与本地能力

| 项 | 内容 |
|---|---|
| 桌面框架 | Electron 45.8.2（主进程 + contextBridge 隔离） |
| 数据库 | sql.js 1.17.0（WASM SQLite），落盘 `userData/ledger.sqlite`，5 张表 |
| 前端 | 原生 HTML/CSS/JS + SVG 自绘图表，零 CDN、离线可用 |
| 打包 | electron-builder 26.18.0 → NSIS 安装程序 |
| 本地能力 | 本地数据库、CSV 导出到本地文件、Windows 系统通知 |
| AI | 兼容 OpenAI Chat Completions 的在线模型；离线降级为字符级朴素贝叶斯文本分类器 |

## 功能模块（5 个）

1. **快速记账**：AI 自然语言解析多笔、逐条确认、手动录入、失败降级。
2. **账单明细**：按月列表、搜索、分类筛选、编辑、删除、CSV 导出。
3. **总览统计**：四项指标、支出构成环形图、近 6 月趋势柱图、AI 消费洞察。
4. **预算设置**：分类月预算增删改、进度条、80%/100% 系统通知。
5. **设置**：AI 接口配置与连接测试、离线优先、备份/恢复、清空示例数据。

## 数据表（5 张）

`categories`、`transactions`、`monthly_budgets`、`ai_insights`、`app_settings`。
`transactions.category_id` 关联 `categories.id`；`occurred_at`、`category_id` 建索引；每次写操作后立即 `db.export()` 落盘。

## 开发与运行

```bash
npm install
npm start          # 开发模式启动
npm run dist       # 生成 release/个人账单分析器 Setup 1.0.0.exe
```

> 国内网络可设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 与
> `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

## 目录结构

```
ledger-app/
├── package.json            依赖与 electron-builder 打包配置
├── src/
│   ├── main.js             主进程：数据库、AI 流程、CSV 导出、通知、备份
│   ├── preload.js          contextBridge 暴露的 IPC 白名单
│   └── renderer/
│       ├── index.html      6 个界面 + 3 个模态界面
│       ├── css/base.css    统一视觉规范
│       └── js/             core / charts / ai / views / app
└── docs/                   提交文档、演示脚本、自检表与文档生成脚本
```

## AI 接口配置

默认 `https://api.deepseek.com` + `deepseek-chat`。在「设置」页填写 Base URL、模型名与 API Key 后可用在线解析；**不填也能完整使用**，会自动进入「本地智能解析」模式，界面明确标注离线状态。API Key 只保存在本机 `app_settings` 表，不上传。

## 已知限制

- 在线解析需自配 API Key；本地解析对含多个日期的长句、极端口语可能有偏差，可在解析结果中逐条修改。
- 仅打包 Windows x64 安装程序；未做云同步、移动端、拍照识别与语音记账（见作品说明文档的范围界定）。
- 演示视频需本人录制后补充（分镜脚本见 `docs/演示视频脚本.md`）；源码仓库已推送至 GitHub。
