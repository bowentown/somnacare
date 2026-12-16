<div align="center">

**简体中文** | **[English Documentation →](README.en.md)**

<img src="native-resources/icon-512.png" width="104" alt="极光睡眠 SomnaCare 图标" />

# 极光睡眠 · SomnaCare

**懂睡眠，更懂你。**

一款 **100% 离线优先** 的 Android 睡眠节律、睡前伴听与护眼伴侣——  
10 秒完成记录，洞察只基于真实数据，一只鲸鱼娘桌宠在主屏陪你早睡。

[![Build APK](https://github.com/bowentown/somnacare/actions/workflows/build-apk.yml/badge.svg)](../../actions/workflows/build-apk.yml)
[![Release](https://img.shields.io/github/v/release/bowentown/somnacare?label=Release&color=3b82f6)](../../releases/latest)
[![Platform](https://img.shields.io/badge/Android-7.0%2B%20(API%2024)-3ddc84)](#-下载安装)
[![Tests](https://img.shields.io/badge/验证-15%20门禁%20·%20300%20单测%20·%2084%20E2E-10b981)](#质量与验证)
[![License](https://img.shields.io/badge/License-MIT-f59e0b)](#-许可证与致谢)

<br />

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/sleep-tab.png" width="215" alt="今日睡眠 · 晨间评分环与锦鲤池" /><br><sub><b>今日睡眠</b> · 晨间评分环与锦鲤池</sub></td>
    <td align="center"><img src="docs/screenshots/trends-tab.png" width="215" alt="趋势 · 24h 节律环与睡眠宫殿" /><br><sub><b>节律趋势</b> · 24h 节律环与周报</sub></td>
    <td align="center"><img src="docs/screenshots/music-player-vinyl.jpg" width="215" alt="自由音乐 · 真机黑胶播放舞台" /><br><sub><b>自由音乐</b> · 黑胶舞台与离线缓存（真机）</sub></td>
  </tr>
</table>

**[📥 下载安装](#-下载安装) · [📱 真机原生体验](#-真机原生体验) · [✨ 功能一览](#-功能一览) · [📸 界面预览](#-界面预览) · [🔒 隐私与诚实](#-隐私与数据诚实) · [❓ 常见问题](#-常见问题) · [🔧 源码构建](#-从源码运行与构建)**

</div>

---

## 📖 这是什么

**极光睡眠（SomnaCare）**是一件贴身的小事：把「记录昨晚睡得怎么样」压缩到 10 秒钟，再把积累的每一晚变成看得懂的作息节律洞察，并在睡前用音景、呼吸与伴听音乐温和地陪你降速。

它建立在三条长期承诺上：

- **🔌 核心离线优先** —— 所有睡眠记录、统计建模、助眠音景、护眼滤镜、桌宠与本地规则评估全部在手机端运行，无账号系统、无后台静默上传。网络请求仅发生在你主动配置并触发的扩展动作（检查更新、手动刷新 GKD 规则、自填 Key 的云端 AI 对话，或你自行导入的自由音乐音源与歌词检索）。
- **📏 数据诚实** —— 手机没有体动或脑波传感器，就不会假装「测出」深睡和 REM。所有分期与五维评分均为节律模型估算并在界面明确标注；零记录的夜晚不生成假报告，云端 AI 编造个人睡眠数字会被守卫整条拦截。
- **🔒 隐私默认** —— 不上传任何环境录音；「明早再想」睡前便签永不离开本机且不进备份；全量 JSON 备份自动剥离 API 密钥、私服密码、鉴权头与带令牌的链接；写盘失败绝不假成功。

---

## 📱 真机原生体验

除前端 WebView 界面外，SomnaCare 内置 **7 个本地 Android 原生插件**，把伴睡体验延伸到锁屏与手机主屏：

<table>
  <tr>
    <td width="46%" align="center">
      <img src="docs/screenshots/native-desktop-showcase.jpg" width="340" alt="真机主屏实拍：双语悬浮桌面歌词、鲸鱼娘桌宠与近 7 晚节律小组件" />
      <br />
      <sub><i>Android 真机实拍（静谧深海主题）：桌词 · 桌宠 · 桌面小组件同框</i></sub>
    </td>
    <td width="54%" valign="middle">
      <ul>
        <li><b>双语悬浮桌面歌词</b>：原生系统浮窗 250ms 逐句二分同步，支持描边/胶囊双样式、单双行切换、锁定防误触穿透与通知栏一键解锁。</li>
        <br />
        <li><b>鲸鱼娘悬浮桌宠</b>：独立硬件渲染线程（SurfaceView），随时间段切换喝茶/看书/深夜劝睡行为；熄屏或无位移自动休眠零空转，支持一键播控收藏歌单。</li>
        <br />
        <li><b>4 款主题桌面小组件</b>：圆角适配四套主题配色，在主屏直览近 7 晚节律等级、SRI 规律指数、缺觉统计、连续达标与一键补录入口。</li>
      </ul>
    </td>
  </tr>
</table>

---

## ✨ 功能一览

| | 功能 | 说明 |
|---|---|---|
| 🌙 | **10 秒记一晚** | 支持睡前开始/醒后结束、晨起手动补录与小睡记录，按真实起止时刻计算，绝不虚构拉长 |
| 🤖 | **自动提议**（可选） | 授权「使用情况访问」后，基于亮灭屏事件推算昨晚作息；醒来核对点一下即完成入账 |
| ⌚ | **床头夜钟伴眠** | 全屏暗色床头时钟 + 本地麦克风声级与频谱可视化（纯本地计算，零音频上传） |
| 🕯️ | **睡前仪式与「明早再想」** | 4-7-8 / 盒式 / 4-6 呼吸引导、每晚跨日自动归零的睡前清单，以及 CBT-I 认知卸载本机便签（默认收起、永不入备份） |
| 🔊 | **9 种实时助眠音景** | 雨声、海浪、夜林、粉红/棕噪、颂钵等 9 种 Web Audio 实时合成声景多层混音，零音频文件断网可用 |
| 🎵 | **自由音乐**（可选扩展） | 零内置版权流媒体，支持洛雪（LX）`.js` 脚本、Subsonic / Navidrome 与自定义 HTTP 音源；熄屏无缝连播、双语桌词与离线缓存 |
| 📊 | **趋势与统一详情** | 24h 节律宫殿、起卧哑铃图、得分曲线、月历点选、单条记录详情抽屉与就诊摘要/周报分享卡导出 |
| ✨ | **AI 睡眠顾问** | 零配置本地临床规则引擎（完全离线）+ 可选 DeepSeek / OpenAI 兼容云端直连，内置事实守卫杜绝编造数字 |
| 🐋 | **鲸鱼娘桌宠 & 梦境漫游** | 主屏悬浮陪伴 + 互动锦鲤池塘 + 200 站旅行图鉴与 AI 好友朋友圈明信片，早睡达标攒能量解锁新旅程 |
| 👁️ | **护眼健康台** | 全局系统护眼滤镜（支持相机/全屏视频自动暂避）、20-20-20 远眺提醒与用眼时长日报 |
| ⏰ | **精确闹钟与提醒** | Android 原生精确闹钟 + 30 秒渐强铃声，重启自动恢复调度；就寝提醒、晨间确认与温和断记召回均可独立开关 |
| 🚫 | **广告跳过**（可选） | 本地无障碍规则自动点击开屏/弹窗关闭按钮（参考 GKD 规则，带广告词锚点与误触防护，默认关闭） |
| 🎨 | **四套主题 & 4 款小组件** | 极光午夜 / 纯黑 OLED / 琥珀暖夜 / 静谧深海，App 图标与 4 款桌面小组件随主题联动换色 |

<details>
<summary><b>🎵 展开了解「自由音乐」扩展的技术特性（v1.56.2 重构加固）</b></summary>

- **严格自带音源边界**：应用不内置任何版权曲库。支持导入洛雪（LX）协议 `.js` 脚本（隔离 Web Worker + 进程内 QuickJS 沙箱）、自建 Subsonic / Navidrome 私有曲库及通用 HTTPS REST 接口；私有曲目严格绑定原音源，删源或离线播放绝不向公开词库外发元信息。
- **熄屏 0ms 无缝连播引擎**：原生前台服务结合进程内 QuickJS 与 Google Media3 ExoPlayer（`WAKE_MODE_NETWORK` + 独立快速解析池与预下载池），两阶段提前把下一首预载/落盘到本地，并在网络彻底中断时自动切至队列内已离线缓存曲目兜底续播。
- **听过自动缓存 & 抗碰撞存储**：默认 500MB LRU 自动淘汰最久未听缓存（保护在播曲目），音频与双语 LRC 歌词原子落盘，文件名采用 `前缀 + SHA-256` 抗碰撞键。
- **真洗牌 & 可靠助眠定时**：Fisher-Yates 一轮不重复洗牌 + 跨轮真实历史回退「上一首」；单调时钟助眠渐弱定时跨曲终、缓冲与无缝切歌统一截停，绝不整夜空播。
- **开箱即用的体验细节**：免登录导入 QQ 音乐 / 网易云公开歌单（完整保序与双重去重）、官方中英双语歌词匹配、±0.5s 歌词偏移校准、备份恢复后私库「需重新认证」就地更新入口。

</details>

---

## 📸 界面预览

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/auto-proposal-card.png" width="185" alt="自动提议卡" /><br><sub>自动提议 · 一键确认昨晚睡眠</sub></td>
    <td align="center"><img src="docs/screenshots/sleep-monitor.png" width="185" alt="床头夜钟伴眠" /><br><sub>床头夜钟 · 本地声级可视化</sub></td>
    <td align="center"><img src="docs/screenshots/winddown-ritual.png" width="185" alt="睡前仪式与呼吸引导" /><br><sub>睡前仪式 · 呼吸引导与放空便签</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/sound-mixer.png" width="185" alt="助眠音景多层混音" /><br><sub>助眠音景 · 9 种实时合成混音</sub></td>
    <td align="center"><img src="docs/screenshots/ai-tab.png" width="185" alt="AI 睡眠顾问" /><br><sub>AI 顾问 · 本地规则与云端对话</sub></td>
    <td align="center"><img src="docs/screenshots/eyecare-tab.png" width="185" alt="护眼健康台" /><br><sub>护眼健康台 · 滤镜与远眺提醒</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/settings-tab.png" width="185" alt="分组偏好页" /><br><sub>偏好 · 分组菜单与四套主题</sub></td>
    <td align="center"><img src="docs/screenshots/moments-postcard.jpg" width="185" alt="梦境漫游明信片" /><br><sub>梦境漫游 · 旅行明信片（真机）</sub></td>
    <td align="center"><img src="docs/screenshots/music-player-vinyl.jpg" width="185" alt="自由音乐黑胶播放页" /><br><sub>自由音乐 · 黑胶播放台（真机）</sub></td>
  </tr>
</table>

---

## 📥 下载安装

1. 前往 [**Releases 页面**](../../releases/latest)，下载最新的 `SomnaCare-vX.X.X.apk`（无需登录）；
2. 在 Android 手机上直接点开安装（首次侧载需允许「安装未知来源应用」）；
3. 打开 App，跟完 30 秒引导即可开始使用。

> - **系统要求**：Android 7.0（API 24）及以上；全局护眼滤镜建议 Android 10+。
> - **无损覆盖升级**：CI 采用固定 Release 签名，`versionCode` 随构建递增，新版本直接覆盖安装，睡眠记录、图鉴与音源配置全部保留。
> - **分发说明**：因包含无障碍服务与系统悬浮窗等本地能力，不符合 Google Play 审核政策，仅通过 GitHub Releases 开源构建与侧载分发。

---

## 🚀 快速上手：你的第一晚

**睡前（30 秒）**
1. 在 **睡眠** 页打开 **睡前仪式** 做 3 轮 4-7-8 呼吸，把盘旋的待办写进 **「明早再想」** 本机便签后放心收起；
2. 可按需打开 **助眠音景** 或 **自由音乐**（设好 30 分钟渐弱定时），再开启 **床头夜钟伴眠**；也可以什么都不开，明早靠自动提议或手动补录。

**醒来（10 秒）**
3. 打开 App：核对自动提议的入睡/醒来时刻（或点右上角 `+ 补录`），一键入账；
4. 评分环、作息目标偏差与锦鲤池即时更新；切换到 **趋势** 即可浏览 24h 节律宫殿、哑铃图与月历详情。

**之后（按需开启）**
- 桌面添加极光睡眠小组件，或在 **偏好** 中按需开启鲸鱼娘桌宠、就寝弯刀月提醒、护眼滤镜或自由音乐扩展；所有自动化项默认保守，随时可关。

---

## 🔒 隐私与数据诚实

- **数据仅存手机本地**：全应用 45 个持久化键纳入统一存储台账（`STORAGE_CATALOG`），无账号、无统计 SDK、无静默上报；
- **模型估算明确标注**：深睡/浅睡/REM 分期基于真实起止点与 90 分钟超昼夜节律推演，界面全程标注「模型估算，非医疗诊断」，不能替代多导睡眠监测（PSG）；
- **音频零外传**：床头监测声级完全本地计算；AI 请求载荷严格排除声事件、梦境笔记与「明早再想」便签；
- **备份文件严格脱敏与原子回滚**：Backup v3 导出时自动剥离 API 密钥、自定义端点、Subsonic 密码、HTTP 鉴权头、LX 脚本下载令牌、带签名的封面直链及非白名单扩展字段；导入前冻结异步写入并在失败时整库原子回滚；
- **损坏自护**：本地存储 JSON 损坏时先保留原始备份副本再安全恢复空态，绝不静默丢数据。

<details>
<summary><b>🔐 查看全部 Android 权限及精确用途</b></summary>

| 权限 | 用途说明 |
|---|---|
| `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` | 闹钟精确唤醒与就寝/晨间准点提醒 |
| `POST_NOTIFICATIONS` | 闹钟铃声、护眼滤镜、自由音乐媒体控播与提醒常驻通知 |
| `WAKE_LOCK` | 熄屏后维持闹钟响铃流程与自由音乐后台切歌/预下载不断流 |
| `RECORD_AUDIO` | 仅床头夜钟页环境声级采样（手动开启、可拒绝、本地计算不上传） |
| `RECEIVE_BOOT_COMPLETED` | 手机重启后自动恢复闹钟、提醒与小组件刷新调度 |
| `SYSTEM_ALERT_WINDOW` | 全局护眼滤镜、就寝弯刀月动画、鲸鱼娘桌宠悬浮窗与双语桌面歌词 |
| `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` / `SPECIAL_USE` | 护眼滤镜、桌宠、闹钟响铃与 Media3 后台音乐播放前台服务 |
| `PACKAGE_USAGE_STATS`（可选授权） | 自动睡眠提议与睡前用机对照的亮灭屏时刻聚合（仅读时间戳，不读屏幕内容） |
| `INTERNET` | 仅在主动操作时使用：① 检查并下载新版本 APK；② 自填 Key 的云端 AI 对话；③ 自由音乐中你自行导入的自定义 HTTPS 音源与歌词检索 |
| `REQUEST_INSTALL_PACKAGES` | 应用内更新下载完成后调起系统安装器 |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | 可选加入电池无限制白名单，提升后台音乐连播、桌宠与无障碍服务存活率 |
| 无障碍服务（`AdSkipService`，默认关闭） | 仅在用户显式启用后读取前台界面树自动点击广告关闭按钮，规则全本地运行 |

</details>

---

## ❓ 常见问题

<details>
<summary><b>睡眠数据准确吗？</b></summary>

入睡与醒来时刻来自你的真实确认（或系统亮灭屏事件推算）；深睡 / 浅睡 / REM 占比是基于 90 分钟超昼夜节律模型的**估算值**，界面全程如实标注。适合长期观察作息规律与趋势，不能替代专业医疗检测。
</details>

<details>
<summary><b>自由音乐熄屏挂后台如何最稳？</b></summary>

`v1.56.2` 已启用进程内 QuickJS 音源引擎、Media3 ExoPlayer 提前预载落盘以及断网自动切离线缓存曲目兜底。若使用对后台省电管控较严的国产 ROM（如 HyperOS / ColorOS / OriginOS），建议在系统应用设置里为 SomnaCare 开启 **「电池策略：无限制」与「允许后台联网」**，并保持「听过自动缓存」开启。
</details>

<details>
<summary><b>换手机、重装或恢复私服音乐怎么办？</b></summary>

在 **偏好 → 数据备份与诊断** 一键导出全量 JSON 备份，新机导入即可完整恢复记录、档案、图鉴与音乐收藏（覆盖安装升级本身绝不丢数据）。为防泄露，备份会自动剥离私服密码与鉴权头；恢复后在 **自由音乐 → 音源** 点击私库卡片上的 **钥匙图标** 即可保留原音源 ID 就地重新认证，既有收藏无需重绑。
</details>

<details>
<summary><b>AI 顾问要花钱吗？必须联网吗？</b></summary>

完全不需要。内置的本地临床规则引擎免费且 100% 离线可用；如需更自然的长对话或个性化文案，可在设置中填入你自己的 DeepSeek 或 OpenAI 兼容 API Key 直连对应接口（旧版端侧模型已下线并自动平滑迁移至本地规则引擎）。
</details>

<details>
<summary><b>会耗电吗？广告跳过会不会误点？</b></summary>

自动记录只读取系统聚合的亮屏历史，不常驻轮询；桌宠在熄屏、被弹窗遮挡或画面无变化时自动停帧；广告跳过默认关闭，内置广告词锚点、目标尺寸上限与防点击劫持保护，规则纯本地运行。
</details>

---

## 🏗️ 架构与质量验证

```mermaid
flowchart LR
  UI["React 19 + TypeScript + Tailwind 4<br/>五分区 · 懒加载二级页 · 4 主题"] --> Store["统一状态与 46 键存储台账<br/>Backup v3 原子回滚 · 隐私脱敏"]
  UI --> Bridge["唯一原生桥入口<br/>nativeBridge.ts"]
  Bridge --> Core["cap-sleep-core<br/>闹钟 · 提醒 · 更新 · 换图标"]
  Bridge --> Widget["cap-sleep-widgets<br/>4 款主题桌面小组件"]
  Bridge --> Eye["cap-eye-care<br/>全局滤镜 · 远眺提醒"]
  Bridge --> Pet["cap-pet-overlay<br/>SurfaceView 桌宠悬浮窗"]
  Bridge --> Music["cap-music-player<br/>Media3 · 进程内 QuickJS · 桌词"]
  Bridge --> Signal["cap-usage-signal & cap-ad-skip<br/>亮屏信号 · 本地广告跳过"]
```

### 质量与验证

这个项目把**自动化验证与门禁**当作与功能同等重要的工程基础设施：

- **Vitest 领域单测**：**46 个测试文件 / 300 条用例**（含双时区验证），覆盖睡眠模型、SRI/MSFsc、自动提议引擎、夜归属迁移幂等、备份原子回滚与写盘失败保护、AI 事实守卫、以及自由音乐沙箱/并发状态机/升级保留与恢复副本全链路回归；
- **15 条静态与产物门禁**（`npm run verify` + `npm run verify:css`）：覆盖旧 WebView 兼容（零 `oklch`、`transform` 回退、`class-gen`、主包体预算）、真实 CSS 色板 WCAG AA 对比度、禁止临床医疗声称、唯一原生桥入口与 APK 构建加固（关键门禁自带反向变异自检）；
- **Android 原生验证**：**7 个本地插件**全量编译，**6 个核心原生模块**配备 JUnit 4 JVM 单测（闹钟、护眼、小组件、跳广告、使用信号、Media3 音乐与缓存逻辑）；
- **Playwright 浏览器 E2E**：**12 个测试文件 / 84 条端到端用例**，覆盖五分区渲染、跟手滑动、320px 窄屏、自动提议全链路、备份往返、自由音乐端到端流程与零控制台错误看门狗。

<details>
<summary><b>📂 查看项目目录结构</b></summary>

```text
somnacare/
├── src/
│   ├── app/               # 应用根壳、SubpageHost 懒加载二级页栈与全局浮层
│   ├── shared/            # Store、46 键统一存储台账与 Backup v3、唯一原生桥、主题与共享 UI
│   ├── features/          # sleep / trends / intervention(含睡前仪式与明早再想) / coach / eyecare / pet / updates / extensions(ad-skip, music)
│   ├── settings/          # 分组式偏好主菜单与二级配置页
│   └── pond/              # 懒加载锦鲤池塘引擎
├── plugins/               # 7 个本地 Capacitor Android 插件（含 6 模块 JUnit 4 JVM 单测）
│   ├── cap-sleep-core/    # 精确闹钟、提醒、应用更新、主题换图标
│   ├── cap-sleep-widgets/ # 4 款圆角主题桌面小组件
│   ├── cap-eye-care/      # 全局护眼滤镜、智能暂避与远眺提醒
│   ├── cap-pet-overlay/   # 鲸鱼娘桌宠悬浮窗、硬件渲染线程与一键音乐控播
│   ├── cap-ad-skip/       # 无障碍广告跳过与 GKD 规则引擎
│   ├── cap-usage-signal/  # 亮屏使用行为信号聚合
│   └── cap-music-player/  # Media3 ExoPlayer、进程内 QuickJS 沙箱、抗碰撞缓存与双语桌面歌词
├── tools/                 # 15 条静态/产物门禁、宿主补丁、截图与图标生成、GKD 规则刷新
├── docs/screenshots/      # README 界面与真机展示截图
├── tests/                 # tests/unit（Vitest 单测）与 tests/e2e（Playwright 端到端回归）
└── .github/workflows/     # CI：push 自动校验并构建 APK；打 v* tag 自动发布 Release
```

</details>

---

## 🔧 从源码运行与构建

```bash
git clone https://github.com/bowentown/somnacare.git
cd somnacare
npm install --legacy-peer-deps
npm run dev              # Web 预览 http://localhost:3000
```

```bash
npm run lint             # TypeScript 类型检查
npm test                 # Vitest 全部单元测试
npm run verify           # 11 条静态安全/对比度/无障碍/原生护栏
npm run build            # 生产构建（dist/ 可直接作为 Web 预览部署）
npm run verify:css       # 4 条产物 CSS/旧内核兼容/主包体门禁
npx playwright test      # 浏览器 E2E 全量回归
```

构建 Android APK（需 JDK 21 与 Android SDK）：

```bash
npm run build && npx cap add android && npx cap sync android
cd android && ./gradlew assembleDebug
```

> 不想本地配 Android 环境？推送 `main` 分支即触发 GitHub Actions 自动测试并构建 APK；打 `v*` 标签自动发布到 [Releases](../../releases)。Release 签名密钥通过 GitHub Secrets 注入（仓库不含任何密钥）。开发约定与门禁接线详见 [AGENTS.md](AGENTS.md)。

---

## ⚠️ 免责声明

本项目为个人开源作品，仅供学习与个人日常使用。所有睡眠分析、分期与规律度结果均为模型估算值，不构成医疗诊断或治疗建议；如有持续睡眠障碍请及时咨询专业医生。自由音乐扩展不内置或分发任何受版权保护的音频内容，所有音源均由用户自行配置并承担合规责任。

## 📄 许可证与致谢

- **代码**：[MIT License](LICENSE)（第三方与素材例外详见 [NOTICE.md](NOTICE.md)）
- **角色美术**（鲸鱼娘桌宠素材）：**不在 MIT 范围内**，非商业授权、须保留署名，署名链见 [`pet/NOTICE.md`](plugins/cap-pet-overlay/android/src/main/assets/pet/NOTICE.md)
- **池塘引擎**（`src/pond/`）：移植自 [nagomi](https://github.com/msk1039/nagomi)（PolyForm Noncommercial 1.0.0），**不在 MIT 范围内**
- **广告规则**：参考 [GKD_subscription](https://github.com/Lin-arm/GKD_subscription)（构建期拉取并经安全审计）
- **开源生态**：[Recharts](https://recharts.org) · [Three.js](https://threejs.org) · [Media3 ExoPlayer](https://developer.android.com/media/media3) · [unDraw](https://undraw.co) · [Lucide](https://lucide.dev)

<details>
<summary><b>📸 截图维护说明（供贡献者参考）</b></summary>

`docs/screenshots/` 中 App 内界面截图由 [`tools/capture-screenshots.mts`](tools/capture-screenshots.mts) 在 `390×844 @2x` 下基于生产渲染自动采集；原生桌面浮窗与真机实拍图（`native-desktop-showcase.jpg`、`music-player-vinyl.jpg`、`moments-postcard.jpg`）由 Android 真机截取。界面迭代后可运行：

```bash
npm run build && npm run preview -- --port 4173 &
SCREENSHOT_BASE_URL=http://localhost:4173 PLAYWRIGHT_CHANNEL=chrome npx tsx tools/capture-screenshots.mts
```

</details>
