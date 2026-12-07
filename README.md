<div align="center">

[English](README.en.md) | **简体中文**

<img src="native-resources/icon-512.png" width="110" alt="极光睡眠 SomnaCare 图标" />

# 极光睡眠 SomnaCare

**懂睡眠，更懂你。**

一款 100% 离线优先的 Android 睡眠记录与分析应用——记录零打扰，洞察只基于真实数据，一只鲸鱼娘桌宠陪你早睡。

[![Build APK](https://github.com/bowentown/somnacare/actions/workflows/build-apk.yml/badge.svg)](../../actions/workflows/build-apk.yml)
[![Release](https://img.shields.io/badge/下载-最新%20Release-blue)](../../releases/latest)
[![Guardrails](https://img.shields.io/badge/护栏-15%20条静态%2F产物门禁%20·%20全栈单测%20%2B%20E2E-green)](#-质量与验证)
[![License](https://img.shields.io/badge/License-MIT-yellow)](#-许可证与致谢)
![Platform](https://img.shields.io/badge/platform-Android%207%2B-3ddc84)

<img src="docs/screenshots/sleep-tab.png" width="240" alt="睡眠分区 · 晨间评分环" />

*晨间打开即见：昨晚评分环 · 时长 · 与作息目标的偏差 · 一只会看你睡眠数据的锦鲤池*

**[📥 下载安装](#-下载安装) · [🚀 快速上手](#-快速上手你的第一晚) · [❓ 常见问题](#-常见问题) · [🛠️ 构建指南](#️-从源码运行构建)**

</div>

---

## 📖 这是什么

**极光睡眠**是一件贴身的小事：把"记录昨晚睡得怎么样"压缩到 10 秒钟，再把积累的每一晚变成看得懂的洞察。

它建立在这三条承诺上：

- **🔌 核心离线优先** —— 所有核心睡眠记录、统计分析、助眠音景与规则评估均在手机本地运行，没有账号、没有后台静默上传；联网仅发生在你主动配置并触发的扩展动作（应用更新检查、GKD 规则手动刷新、自填 API Key 的云端 AI 对话，或你自行导入的自由音乐音源与歌词检索）。
- **📏 数据诚实** —— 没有体动或脑波传感器，就不会假装测出了深睡和 REM。所有分期都是模型估算并在界面上明确标注；零记录的夜晚不生成假报告，AI 被禁止编造任何数字。
- **🔒 隐私默认** —— 不上传任何音频；备份文件自动剥离 API 密钥；广告跳过规则全本地运行。

## ✨ 功能一览

| | 功能 | 一句话 |
|---|---|---|
| 🌙 | **一键记录** | 睡前轻按开始、醒后点"已醒来"，按真实起止时间计算，绝无虚构拉长 |
| 🤖 | **自动提议**（可选） | 授权"使用情况访问"后，从屏幕亮灭时刻推算昨晚作息，醒来点一下确认即完成记录 |
| ⌚ | **床头夜钟伴眠** | 全屏暗色监测页，实时环境声级 + 频谱可视化（本地计算，不上传任何音频） |
| 📊 | **趋势与洞察** | 起卧时段哑铃图、得分曲线、分期估算、月历点选、就诊摘要导出 |
| ✨ | **AI 顾问** | 本地临床规则引擎（零配置离线可用）+ 可选云端直连（DeepSeek / OpenAI 兼容自填 Key），编造数字会被整条拒收 |
| 🎵 | **自由音乐**（可选扩展） | 兼容洛雪（LX）脚本、Subsonic / Navidrome 与自定义 HTTP 音源；支持歌单导入、双语官方歌词、桌面歌词、听过自动缓存与睡前渐弱定时 |
| 🐋 | **鲸鱼娘桌宠** | 时段权重驱动的行为系统：午后喝茶、傍晚看书、深夜劝你放下手机；连续达标她真会庆祝 |
| 🏝️ | **梦境漫游** | 锦鲤池塘 + 旅行图鉴，记录达标攒能量解锁新地点 |
| 👁 | **护眼健康台** | 全局护眼滤镜、20-20-20 远眺提醒、用眼日报 |
| 🔊 | **助眠音景** | 9 种实时合成音效多层混音 + 4-7-8 呼吸引导，零音频文件断网可用 |
| 🚫 | **广告跳过**（可选） | 本地规则自动点击开屏/弹窗关闭按钮（参考 GKD 订阅规则，无障碍服务，默认关闭） |
| ⏰ | **自定义闹钟** | 原生精确闹钟 + 30 秒渐弱钟声，息屏可靠唤醒 |
| 🎨 | **四套主题** | 午夜蓝 / 纯黑 OLED / 琥珀暖夜 / 静谧深海，桌面图标随主题联动换色 |

## 📸 界面预览

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/sleep-tab.png" width="180" /><br><sub>睡眠 · 晨间评分环</sub></td>
    <td align="center"><img src="docs/screenshots/auto-proposal-card.png" width="180" /><br><sub>自动提议 · 点一下完成记录</sub></td>
    <td align="center"><img src="docs/screenshots/sleep-monitor.png" width="180" /><br><sub>床头夜钟 · 声级可视化</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/trends-tab.png" width="180" /><br><sub>趋势 · 起卧时段与小结</sub></td>
    <td align="center"><img src="docs/screenshots/ai-tab.png" width="180" /><br><sub>AI 顾问 · 大肥鱼的朋友圈</sub></td>
    <td align="center"><img src="docs/screenshots/sound-mixer.png" width="180" /><br><sub>助眠音景 · 多层混音</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/eyecare-tab.png" width="180" /><br><sub>护眼健康台</sub></td>
    <td align="center"><img src="docs/screenshots/settings-tab.png" width="180" /><br><sub>偏好 · 四套主题</sub></td>
    <td align="center"><img src="docs/screenshots/moments-postcard.jpg" width="180" /><br><sub>旅行明信片 · AI 好友评论</sub></td>
  </tr>
</table>

## 📥 下载安装

1. 打开 [**Releases 页面**](../../releases/latest)，下载最新的 `SomnaCare-vX.X.X.apk`（无需登录）；
2. 手机上点开安装——首次需允许「安装未知来源应用」；
3. 打开 App，跟完 30 秒首次引导即可开始使用。

> - **系统要求**：Android 7.0（API 24）及以上；护眼滤镜的全局模式建议 Android 10+。
> - **升级**：直接覆盖安装即可，睡眠数据与图鉴进度全部保留（固定 release 签名，versionCode 随构建号递增）。
> - **不上架应用商店**：本应用的权限组合（无障碍服务 + 悬浮窗等）不符合 Google Play 政策，仅通过 GitHub Release 侧载分发。

## 🚀 快速上手：你的第一晚

**睡前（30 秒）**

1. 在 **睡眠** 页按 **开始夜间监测**（床头夜钟），或什么都不做——明早用自动提议 / 手动补录也一样；
2. 想要自动提议？在 **睡眠页 → 开启自动记录** 授权"使用情况访问"（只读亮屏时刻，不读屏幕内容）。

**醒来（10 秒）**

3. 打开 App：昨晚的睡眠卡已经在等你——核对就寝/起床时刻，点一下完成记录；
4. 评分环、分期结构、与作息目标的偏差当场可见；点卡片直达 **趋势** 看曲线与月历。

**之后（交给 App）**

- 到就寝时间，弯刀月动画会提醒你放下手机（可关）；
- 连续断记几晚，会收到一条温和的召回提醒（每周至多一次，可关）；
- 醒来后 9 点有一条"确认昨晚记录"的晨间提醒（可关）。

> 全部提醒与自动化都在 **偏好** 页有独立开关，默认保守。

## 🔒 隐私与数据诚实

- **所有睡眠数据默认仅存手机本地**（localStorage），无账号系统、无后台静默上传；联网仅发生在你主动配置并触发相应功能时（应用更新检查、配置个人 API Key 后的 AI 对话/评估/语录生成，或自由音乐中你主动导入的自定义音源）；
- 睡眠分期是**基于作息起止点与 90 分钟超昼夜节律的模型推演值**——App 未读取体动/脑波传感器，界面均标注"模型估算，非医疗诊断"，不能替代多导睡眠监测（PSG）；
- **不上传任何音频**：床头监测的声级在本地计算，AI 载荷里也排除了声事件与梦境笔记；
- 云端 AI 需要你自己的 DeepSeek 或兼容 API Key（仅本地存储、直连所填接口）；不填也能用纯本地规则引擎兜底；
- **凭据与端点地址不进备份文件**：导出的备份里自动剔除 API 密钥、端点地址、私服音乐密码及鉴权 token，防止可重放凭据泄露；
- **损坏自护**：存储数据异常时会先备份原始数据再进入空态，绝不无声覆盖；
- 桌宠"深夜劝睡"只读系统屏幕亮灭状态（`isInteractive`）；使用行为统计只来自系统聚合的亮屏事件（需主动授权，不授权则优雅降级）。

## 🔐 权限用途

| 权限 | 用途 |
|---|---|
| `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` | 闹钟精确唤醒、到点提醒 |
| `POST_NOTIFICATIONS` | 闹钟铃声通道 / 护眼与提醒常驻通知 |
| `WAKE_LOCK` | 息屏后维持响铃流程 |
| `RECORD_AUDIO` | 仅床头监测页声级采样（点按开启、可拒绝、诚实降级） |
| `RECEIVE_BOOT_COMPLETED` | 重启后自动恢复闹钟与提醒调度 |
| `SYSTEM_ALERT_WINDOW` | 护眼全局滤镜 / 到点提醒悬浮动画 / 桌宠悬浮窗 |
| `FOREGROUND_SERVICE(+SPECIAL_USE)` | 护眼滤镜、就寝提醒、桌宠、响铃前台服务 |
| `PACKAGE_USAGE_STATS`（可选授权） | 自动记录提议与使用对照的亮屏时刻聚合；不授权则对应功能优雅降级 |
| `INTERNET` | 仅三类主动出口：① 应用内更新检查与下载 APK（点击时）；② 你主动填 Key 并触发的云端 AI 对话/评估；③ 自由音乐中你自行导入的自定义 HTTPS 音源（私有曲库默认不访问第三方词库） |
| `REQUEST_INSTALL_PACKAGES` | 下载完成后调起系统安装器 |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | 可选加入电池优化白名单，降低无障碍服务被系统清理的概率 |
| 无障碍服务（AdSkipService，可选启用，默认关闭） | 读【前台应用的界面树】以自动点击广告关闭按钮；规则全本地、可随时在系统设置关闭 |

## ❓ 常见问题

<details>
<summary><b>睡眠数据准确吗？</b></summary>

就寝/起床时刻是真实测量的（你确认的，或亮灭屏信号推算的）；深睡/浅睡/REM 占比是按 90 分钟昼夜节律模型的**估算值**，界面全程标注"模型估算"。它适合观察趋势与作息规律，不能替代医疗检测。
</details>

<details>
<summary><b>会耗电吗？</b></summary>
夜间监测只做本地麦克风声级采样（可随时关闭）；自动记录读的是系统聚合的亮屏事件，不驻留后台轮询；桌宠动画在熄屏、被遮挡、画面无变化时全部自动暂停。
</details>

<details>
<summary><b>换手机 / 重装，数据怎么办？</b></summary>
偏好页的<b>全量备份</b>一键导出 JSON（含记录/档案/图鉴/朋友圈），新机导入即恢复。备份文件不含任何 API 密钥；覆盖安装升级永远不丢数据。
</details>

<details>
<summary><b>AI 要花钱吗？必须联网吗？</b></summary>
不必须。默认的本地临床规则引擎完全免费离线；需要更自然的长对话或个性化文案时，可在设置中填入你自己的 DeepSeek 或 OpenAI 兼容 API Key 直连对应接口（旧版端侧 Gemma 模型模式已下线并自动迁移到本地规则引擎）。
</details>

<details>
<summary><b>广告跳过安全吗？会不会误点？</b></summary>
规则要求明确的广告词锚点 + 点击目标尺寸约束，误触保护（tapjacking 防护）内置；默认关闭，需要你显式开启无障碍服务。仅在自己手机上使用，规则不联网上传任何内容。
</details>

## 🛠️ 从源码运行 / 构建

```bash
git clone https://github.com/bowentown/somnacare.git
cd somnacare
npm install --legacy-peer-deps
npm run dev          # Web 预览 http://localhost:3000
```

```bash
npm run verify       # 静态护栏 + 行为断言（关键护栏带反向自检）
npm run build        # Web 产物（dist/ 可直接作为 PWA 部署）
npx playwright test  # 浏览器 e2e 全量回归
```

Android APK（需 Android SDK / JDK 21）：

```bash
npm run build && npx cap add android && npx cap sync android
cd android && ./gradlew assembleDebug
```

> 不想配环境？推送 `main` 分支 CI 自动构建；**打 `v*` 标签**自动发布到 [Releases](../../releases)。APK 由 CI 用固定签名构建（密钥经 GitHub Secrets 注入，仓库不含任何密钥）——⚠️ keystore 一旦丢失，存量安装将永远无法覆盖更新。开发约定、架构边界与门禁的接线方式见 [AGENTS.md](AGENTS.md)。

## ✅ 质量与验证

这个项目把"验证体系"当作与功能同等重要的部分来建设：

- **Vitest 领域行为单测**：覆盖睡眠模型、SRI/MSFsc/规律度、提议引擎、黄金样本、夜归属迁移幂等、备份恢复原子回滚与凭据脱敏、分享卡隐私、LLM 提示词隐私、自由音乐洗牌/歌词/源适配等核心不变量；
- **15 条静态与产物门禁**（`npm run verify` + `npm run verify:css`）：覆盖旧 WebView 兼容（`no-oklch` / `transform-compat` / `class-gen` / 主包体积边界）、基于真实 CSS 色板的 WCAG AA 对比度、禁止临床医疗声称、原生桥安全边界与 APK 构建加固；
- **Android 7 插件预编译 + 6 模块 JUnit 4 JVM 单测**：原生闹钟、护眼、桌宠、跳广告、使用信号与 Media3 音乐播放核心逻辑均在 CI 自动化验证；
- **75+ 条 Playwright 浏览器 E2E**：五分区渲染、跟手滑动、自动提议全链路、授权即时生效、备份往返、音乐扩展与零控制台错误看门狗。

## 🧱 技术栈

- **前端**：React 19 + TypeScript + Vite 8 + Tailwind CSS 4；Web Audio 实时合成音效；Recharts 图表；Three.js 锦鲤池塘（懒加载）
- **移动端**：Capacitor 8 原生封装（minSdk 24），GitHub Actions 全自动出包
- **AI 顾问**：零配置本地临床规则引擎（离线兜底）+ 可选 DeepSeek / OpenAI 兼容云端直连
- **7 个本地原生插件**：核心闹钟与更新（`cap-sleep-core`）、桌面小组件（`cap-sleep-widgets`）、护眼滤镜（`cap-eye-care`）、桌宠悬浮窗（`cap-pet-overlay`）、广告跳过（`cap-ad-skip`）、使用行为信号（`cap-usage-signal`）、Media3 后台音频与桌面歌词（`cap-music-player`）

<details>
<summary><b>项目结构</b></summary>

```
somnacare/
├── src/
│   ├── app/               # 应用根壳、SubpageHost 懒加载二级页栈与全局浮层
│   ├── shared/            # 状态 Store、44 键统一存储台账与 Backup v3、原生桥、主题与共享 UI
│   ├── features/          # sleep / trends / intervention / coach / eyecare / pet / updates / extensions(ad-skip, music)
│   ├── settings/          # 偏好分组主菜单与二级配置页
│   └── pond/              # 懒加载锦鲤池塘引擎
├── plugins/               # 7 个本地 Capacitor Android 插件（含 6 模块 JUnit 4 JVM 单测）
│   ├── cap-sleep-core/    # 闹钟、提醒、应用更新、主题换图标
│   ├── cap-sleep-widgets/ # 4 款圆角主题桌面小组件
│   ├── cap-eye-care/      # 全局护眼滤镜、日变与远眺提醒
│   ├── cap-pet-overlay/   # 鲸鱼娘桌宠悬浮窗与素材
│   ├── cap-ad-skip/       # 无障碍广告跳过与 GKD 规则
│   ├── cap-usage-signal/  # 亮屏使用行为信号聚合
│   └── cap-music-player/  # Media3 ExoPlayer 后台播放、缓存与桌面歌词
├── tools/                 # 15 条静态/产物门禁、宿主补丁、截图与图标生成、GKD 规则刷新
├── docs/screenshots/      # README 历史核心界面截图
├── tests/                 # tests/unit（Vitest 单测）与 tests/e2e（Playwright 端到端回归）
└── .github/workflows/     # CI：push 自动构建 APK；打 v* tag 自动发 Release
```

</details>

## ⚠️ 免责声明

本项目为个人作品，仅供学习与个人使用。所有睡眠分析结果均为模型估算值，不构成医疗诊断或治疗建议；如有睡眠障碍请咨询专业医生。

## 📄 许可证与致谢

- **代码**：[MIT](LICENSE)（含素材授权例外一节）
- **角色美术**（鲸鱼娘桌宠素材）：**不在 MIT 范围内**，非商业授权、须保留署名，署名链见 [`pet/NOTICE.md`](plugins/cap-pet-overlay/android/src/main/assets/pet/NOTICE.md)
- **池塘引擎**（`src/pond/`）：移植自 [nagomi](https://github.com/msk1039/nagomi)（PolyForm Noncommercial 1.0.0），**不在 MIT 范围内**
- **广告规则**：参考 [GKD_subscription](https://github.com/Lin-arm/GKD_subscription)（构建时拉取并经安全审计）
- 图表 [Recharts](https://github.com/recharts/recharts) · 插画 [unDraw](https://undraw.co) · 组件语法参考 shadcn/ui Charts / Tremor

## 📸 截图维护

`docs/screenshots/` 由 [`tools/capture-screenshots.mts`](tools/capture-screenshots.mts) 自动采集（web 预览 = APK 同一套 WebView 渲染，390×844 @2x）。当前仓库截图保留了核心五分区基线（暂不含自由音乐与最近改版细节），界面大幅更新后可按下方命令重截：

```bash
npm run dev &          # 若 dev server 未在跑
npx tsx tools/capture-screenshots.mts
```

| 文件 | 内容 | 采集方式 |
|---|---|---|
| `sleep-tab.png` | 睡眠分区 · 晨间评分环 | 假时钟 08:00 + 近 3 周种子数据 |
| `auto-proposal-card.png` | 自动提议卡 | 假时钟 07:50 + 亮屏事件 mock（旅程1 配方） |
| `sleep-monitor.png` / `sound-mixer.png` | 床头监测 / 音景混音器 | 睡眠页点按对应入口 |
| `trends-tab.png` / `ai-tab.png` / `eyecare-tab.png` / `settings-tab.png` | 四分区首屏 | 底栏导航 |
| `moments-postcard.jpg` | 旅行明信片 | 需种子旅行状态，**当前为 v1.38 真机旧图** |

