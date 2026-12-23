# H2A-Playbook

> **Human ↔ Agent & Agent ↔ Agent Self-Evolving Collaboration Playbook Plugin for Orca**  
> 一套**人类 3 秒看懂、智能体直接照做**的 **`H↔A`（人机协同）** 与 **`A↔A`（多智能体协同）** 协同经验活手册。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.0-indigo.svg)](CHANGELOG.md)

---

## 一、核心定位与两层架构

`H2A-Playbook` 不是通用笔记软件，也不是文章阅读器，而是一套独立于 Obsidian 的 **Markdown + 本地 Git 协同经验活手册**：

- **不变的 H2A 核心宪章**：只沉淀能改变下一次 **`H↔A`（人机）** 与 **`A↔A`（多智能体）** 协作方式、沟通效率、分工契约、真机验收与安全边界的经验；坚持人话优先、融合提纯、客观时间 + Git 可撤销、隐私隔离。
- **可演化的策略层（`~/.orca/experience/POLICY.md`）**：总结主轴、入库 3 问、每卡标签上限（默认 2–3 个高复用标签）、每周一 23:30 自动整理流程全部独立存放在 `POLICY.md` 中。以后想调整治理策略，**直接改 `POLICY.md` 即可生效，无需改一行插件代码**。

---

## 二、一行安装（Orca / Claude Code / Codex）

```bash
orca plugin install zhoujianjie1988/H2A-Playbook
```

> 首次打开插件时，若 `~/.orca/experience/cards/` 为空，插件会自动初始化目录、`POLICY.md`、本地 Git 仓库，并注入 3 张通用开箱示范母卡；**若已有自己的经验卡，绝不覆盖。**

### 2 步绑定治理 Bot（可选，推荐）
1. 在 Orca 中创建一个名为 **`经验总结`** 的 Bot（或任意自定义名称，在插件设置 `botName` 中同步修改）；
2. 运行绑定脚本自动备份并写入 `bot/SOUL.md`：
   ```bash
   node scripts/setup-bot.mjs --bot-name "经验总结"
   ```

*(注：Orca 安全机制不允许插件后台静默创建 Bot，因此仅此 1 步需你手动创建一次。)*

---

## 三、核心体验：桌面三栏 + 手机渐进增强卡片

1. **桌面右侧栏（极简管理）**：单行筛选（`全部` + 横滑主题 + 右侧固定 `🏷 标签 ▾` 与 `归档`）+ 折叠标签抽屉 + 单行标签卡片（最多 2 标签 + `+N`）+ **`⚙` 设置弹窗（一键开关每周一 23:30 自动整理 & Bot 绑定状态检测）** + 窄屏/移动端自适配折行与触控尺寸优化。
2. **桌面中间编辑区（宽屏审阅与改写）**：44px 顶栏（`📖 审阅 | </> 源码`、`💾 保存`、`归档`、`⋯`，窄屏自动换行不遮挡）、自动换行标题/主题/标签、按小节 **`✦ 提建议`** 1 对 1 锚定发给治理 Bot；采用 **方案 A1 `.h2a` 隐藏桥接隔离**（`customEditors[0].extensions: [".h2a"]`、`priority: "default"`、`assets/icon.png` 128×128 图标），`.experience-bridge/*.h2a` 与真实 `~/.orca/experience/*.md` 双向同步并自动清理陈旧 `.md` 镜像、自动写入 `.git/info/exclude`（非 Git / 受限 Git 目录零抛错降级），优先保留当前聚焦工作区，**真实 `.md` 文件零改动、绝不切走左侧对话、绝不污染项目 `git status`**。
3. **左侧对话自动联动**：打开或切回编辑区 Tab 时自动更新 `~/.orca/experience/active-context.json`，免填编号直接说「优化当前打开的这张卡 §2」。
4. **手机聊天区（`::orca-visual` 渐进增强卡片）**：紧凑 1 行统计头 + 单行横滑主题 + 折叠标签栏 + 胶囊触控按钮与 `360px–430px` 手机视口自适应折行 + **原生零 JS `<details>` 折叠兜底**（无论是否允许脚本都能点开全文）+ 按需浮现多行复制栏。

---

## 四、内置 6 个零依赖本地 MCP 工具（`h2a_playbook`）

| 工具名 | 作用 |
| :--- | :--- |
| `exp_list` | 按主题、标签或关键词检索母卡与统计 |
| `exp_get` | 读取单张母卡全文与客观元数据（`created_at` / `updated_at` / `version`） |
| `exp_active_context` | 读取桌面中间编辑区当前正打开的母卡（免 ID 锚定） |
| `exp_commit` | 重建 `INDEX.md` 并提交本地 Git 快照（支持 `precheckOnly: true`） |
| `exp_undo` | 安全执行 `git revert` 回滚最近一次入库或自动整理 |
| `exp_render_card` | 生成手机/电脑通用 `::orca-visual` 交互卡片（`index` / `item` / `report` / `inbox`） |

同时提供命令行工具 `bin/exp-cli.mjs` 与 `bin/render-card.mjs`（与 MCP 共用同一份 `src/core/`，零重复逻辑）。

---

## 五、开箱内置 3 张真实示范母卡（无个人路径、无凭据）

- **`EXP-001`｜提需求与项目对齐五要素**（人机协同 · `#需求对齐` `#减法原则` `#协作节奏`）
- **`EXP-002`｜多智能体分工与真机验收红线**（多智能体协同 · `#多智能体` `#真机验证` `#发布隔离`）
- **`EXP-003`｜H↔A 人机工作台协同设计：极简界面、能力分层与安全护栏**（人机协同 · `#减法原则` `#真机验证` `#发布隔离`）

---

## 六、权限透明声明（最小必要原则）

| 能力 | 用途说明 |
| :--- | :--- |
| `workspace:read` | 读取当前聚焦工作区路径，用于建立无感同步桥接文件避免切走对话 |
| `notifications:show` | 发送保存、发送优化与撤销结果的桌面通知 |
| `settings:own` | 保存 `experienceDir`、`botName` 与 `defaultAgent` 设置 |
| `storage:own` | 插件自有配置存储 |
| `automation:read` / `automation:write` | 在面板 **`⚙`** 弹窗内检测与一键开关「每周一 23:30 自动整理」定时任务 |

*不申请 `workspace:write`、`agent:launch`，不联网上传数据，不触碰 Obsidian Vault。*

---

## 七、本地开发与测试

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm test
```

## License

[MIT](LICENSE) © 2026 zhoujianjie1988
