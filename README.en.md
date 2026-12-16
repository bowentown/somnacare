<div align="center">

[简体中文](README.md) | **English**

<img src="native-resources/icon-512.png" width="104" alt="SomnaCare icon" />

# SomnaCare · 极光睡眠

**Know your sleep. And yourself.**

A **100% offline-first** Android sleep rhythm, bedtime companion & eye-care app —  
10 seconds to log a night, insights grounded strictly in real data, and a whale-girl companion on your home screen who wants you to sleep early.

[![Build APK](https://github.com/bowentown/somnacare/actions/workflows/build-apk.yml/badge.svg)](../../actions/workflows/build-apk.yml)
[![Release](https://img.shields.io/github/v/release/bowentown/somnacare?label=Release&color=3b82f6)](../../releases/latest)
[![Platform](https://img.shields.io/badge/Android-7.0%2B%20(API%2024)-3ddc84)](#-install)
[![Tests](https://img.shields.io/badge/Verified-15%20Guardrails%20·%20300%20Unit%20·%2084%20E2E-10b981)](#quality--verification)
[![License](https://img.shields.io/badge/License-MIT-f59e0b)](#-license--credits)

<br />

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/sleep-tab.png" width="215" alt="Sleep tab · morning score dial & koi pond" /><br><sub><b>Today's Sleep</b> · Morning dial & koi pond</sub></td>
    <td align="center"><img src="docs/screenshots/trends-tab.png" width="215" alt="Trends · 24h circadian palace & summary" /><br><sub><b>Sleep Trends</b> · 24h rhythm dial & weekly summary</sub></td>
    <td align="center"><img src="docs/screenshots/music-player-vinyl.jpg" width="215" alt="Free Music · real-device vinyl player" /><br><sub><b>Free Music</b> · Vinyl stage & offline cache (Device)</sub></td>
  </tr>
</table>

**[📥 Install](#-install) · [📱 Native Experience](#-native-android-experience) · [✨ Features](#-features) · [📸 Gallery](#-screenshots) · [🔒 Privacy & Honesty](#-privacy--data-honesty) · [❓ FAQ](#-faq) · [🔧 Build](#-run--build-from-source)**

</div>

---

## 📖 What Is SomnaCare

**SomnaCare** turns "how did I sleep last night?" into a 10-second ritual, turns every recorded night into readable circadian insights, and helps you wind down with synthesized soundscapes, breathing guides, and background music.

It is built on three core commitments:

- **🔌 Offline-First Core** — all sleep records, statistical modeling, soundscape synthesis, eye-care filtering, desktop pet behavior, and local rule evaluations run strictly on-device with no account system and no silent background telemetry. Network access occurs only on user-initiated actions (update checks, manual GKD rule refresh, cloud AI chat with your own API key, or user-imported music sources & lyrics).
- **📏 Data Honesty** — phones lack actigraphy or EEG sensors, so SomnaCare never pretends to "measure" deep sleep or REM. Sleep stages and five-dimension scores are model estimates clearly labeled throughout the UI; nights with zero logs never fabricate reports, and the AI fact guard rejects hallucinated personal sleep metrics wholesale.
- **🔒 Privacy by Default** — zero audio ever leaves the device; the local "Think Tomorrow" bedtime note stays strictly on-device and out of backups; exported JSON backups automatically strip API keys, private music server passwords, auth headers, and tokenized URLs; storage write failures never report fake success.

---

## 📱 Native Android Experience

Beyond the WebView UI, SomnaCare ships with **7 local Android Capacitor plugins** that bring bedtime companionship to your lock screen and home screen:

<table>
  <tr>
    <td width="46%" align="center">
      <img src="docs/screenshots/native-desktop-showcase.jpg" width="340" alt="Real Android home screen showing bilingual floating desktop lyrics, whale-girl pet, and 7-night SRI sleep widget" />
      <br />
      <sub><i>Real Android device (Deep Sea theme): Floating lyrics · Desktop pet · Home widget</i></sub>
    </td>
    <td width="54%" valign="middle">
      <ul>
        <li><b>Floating Bilingual Desktop Lyrics</b>: Native system overlay with 250ms binary-search line sync, stroke/capsule styles, single or dual-line bilingual display, click-through lock mode, and one-tap unlock from the notification shade.</li>
        <br />
        <li><b>Whale-Girl Desktop Pet</b>: Dedicated hardware-rendered <code>SurfaceView</code> thread with time-of-day weighted behaviors (tea, reading, late-night sleep nudges, streak cheers), zero-idle suspension when screen-off/occluded, and one-tap favorite music controls.</li>
        <br />
        <li><b>4 Themed Home-Screen Widgets</b>: Rounded cards synced to all 4 themes displaying 7-night rhythm ratings, SRI regularity score, sleep debt, streaks, and quick manual logging.</li>
      </ul>
    </td>
  </tr>
</table>

---

## ✨ Features

| | Feature | Summary |
|---|---|---|
| 🌙 | **10-Second Logging** | Tap before bed & upon waking, quick morning manual logging, and nap tracking — strictly derived from real timestamps |
| 🤖 | **Auto Proposal** (optional) | Grant "Usage access" to infer last night's sleep window from screen on/off moments — review and confirm in one tap |
| ⌚ | **Bedside Night Clock** | Dark full-screen monitor with live ambient sound-level & spectrum visualization (100% local, zero audio upload) |
| 🕯️ | **Wind-Down Ritual & "Think Tomorrow"** | 4-7-8 / Box / 4-6 breathing guide, daily auto-resetting wind-down checklist, and a local CBT-I cognitive offload note (collapsed by default, never exported) |
| 🔊 | **9 Live Sleep Soundscapes** | Real-time Web Audio synthesis (rain, ocean, forest, pink/brown noise, singing bowl, etc.) with multi-layer mixing and zero audio assets |
| 🎵 | **Free Music** (optional extension) | Bring-your-own-source player supporting LX `.js` scripts, Subsonic/Navidrome & custom HTTPS APIs — seamless screen-off playback, bilingual desktop lyrics, and offline cache |
| 📊 | **Trends & Unified Details** | 24h rhythm palace, bedtime/wake dumbbell chart, score trends, interactive month calendar, unified single-record detail sheet, and clinical/weekly share cards |
| ✨ | **AI Sleep Advisor** | Zero-config offline rule engine + optional DeepSeek / OpenAI-compatible cloud chat with a strict personal-fact hallucination guard |
| 🐋 | **Whale Pet & Dream Roaming** | Interactive floating companion, live Three.js koi pond, 200-destination travel codex, and AI friend postcards unlocked by consistent sleep |
| 👁️ | **Eye Care Hub** | System-wide warm screen filter (auto-pauses for camera/fullscreen video), 20-20-20 break reminders, and daily screen-time reports |
| ⏰ | **Exact Alarms & Gentle Reminders** | Native exact alarms with 30s gentle fade-in (restored after reboot), plus independent toggles for bedtime crescent alerts, morning confirm, and weekly recall |
| 🚫 | **Ad Skipper** (optional) | Local accessibility rules auto-tap splash/popup close buttons (GKD-inspired rules with ad-text anchors & tapjacking guards; off by default) |
| 🎨 | **4 Themes & 4 Widgets** | Midnight Blue / Pure Black OLED / Warm Amber / Deep Sea — app icon and all 4 widgets re-tint together |

<details>
<summary><b>🎵 Free Music Technical Highlights (Hardened in v1.56.2)</b></summary>

- **Zero Built-In Copyrighted Media**: Bring your own LX-compatible `.js` scripts (isolated Web Worker + in-process QuickJS sandbox), self-hosted Subsonic / Navidrome server, or custom HTTPS REST endpoints. Private library tracks remain strictly bound to their source and never leak metadata to public lyric APIs.
- **0ms Seamless Screen-Off Engine**: Native foreground service combining in-process QuickJS with Google Media3 ExoPlayer (`WAKE_MODE_NETWORK` + separate fast-resolve and prefetch-download pools), two-stage local pre-download, and automatic offline-cached queue fallback if the OS restricts background networking.
- **Auto-Cache & Collision-Resistant Storage**: 500MB LRU offline cache protecting active tracks, atomic audio + bilingual LRC storage, and `prefix + SHA-256` cache keys.
- **True Shuffle & Monotonic Sleep Timer**: Fisher-Yates shuffle without in-round repeats + cross-round playback history for accurate "Previous Track"; monotonic sleep fade-out timer enforced consistently across track ends, buffering, and seamless transitions.
- **Everyday Polish**: Login-free QQ Music / NetEase public playlist import (order-preserving & deduplicated), official bilingual lyric matching with ±0.5s offset calibration, and in-place private source re-authentication after backup restores.

</details>

---

## 📸 Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/auto-proposal-card.png" width="185" alt="Auto sleep proposal card" /><br><sub>Auto Proposal · One-tap confirm</sub></td>
    <td align="center"><img src="docs/screenshots/sleep-monitor.png" width="185" alt="Bedside night monitor" /><br><sub>Bedside Monitor · Local sound meter</sub></td>
    <td align="center"><img src="docs/screenshots/winddown-ritual.png" width="185" alt="Wind-down ritual & breathing" /><br><sub>Wind-Down · Breathing & checklist</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/sound-mixer.png" width="185" alt="Sleep soundscape mixer" /><br><sub>Soundscapes · 9-layer live synth</sub></td>
    <td align="center"><img src="docs/screenshots/ai-tab.png" width="185" alt="AI sleep advisor" /><br><sub>AI Advisor · Offline engine & chat</sub></td>
    <td align="center"><img src="docs/screenshots/eyecare-tab.png" width="185" alt="Eye care hub" /><br><sub>Eye Care · Filter & 20-20-20 breaks</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/settings-tab.png" width="185" alt="Grouped settings" /><br><sub>Settings · Grouped subpages & themes</sub></td>
    <td align="center"><img src="docs/screenshots/moments-postcard.jpg" width="185" alt="Travel postcard" /><br><sub>Dream Roaming · Postcards (Device)</sub></td>
    <td align="center"><img src="docs/screenshots/music-player-vinyl.jpg" width="185" alt="Free Music vinyl player" /><br><sub>Free Music · Vinyl player (Device)</sub></td>
  </tr>
</table>

---

## 📥 Install

1. Open the [**Releases page**](../../releases/latest) and download the latest `SomnaCare-vX.X.X.apk` (no login required);
2. Tap to install on Android (enable "Install unknown apps" the first time);
3. Open the app and complete the 30-second onboarding.

> - **Requirements**: Android 7.0 (API 24)+; global eye-care overlay works best on Android 10+.
> - **Lossless Upgrades**: CI builds use a fixed release signing key with monotonically increasing `versionCode`; install newer APKs directly over existing builds without losing any data.
> - **Distribution**: Because of the local accessibility service and system overlay capabilities, SomnaCare is distributed exclusively via open-source GitHub Releases rather than Google Play.

---

## 🚀 Quick Start: Your First Night

**Before Bed (30 seconds)**
1. Open **Wind-Down Ritual** from the **Sleep** tab for 3 cycles of 4-7-8 breathing and park lingering worries in the local **"Think Tomorrow"** note;
2. Optionally turn on **Soundscapes** or **Free Music** (with a 30-minute fade-out timer) and launch **Bedside Night Clock** — or leave it closed and rely on tomorrow's auto proposal or manual entry.

**In the Morning (10 seconds)**
3. Open the app to confirm the auto-proposed sleep window (or tap `+ Log`), updating your score dial, schedule delta, and koi pond instantly;
4. Switch to **Trends** to explore the 24h rhythm palace, dumbbell chart, and interactive month calendar.

---

## 🔒 Privacy & Data Honesty

- **Local-Only Storage**: All 45 persistence keys are governed by a unified `STORAGE_CATALOG` registry with zero accounts, zero analytics SDKs, and zero background phoning home;
- **Transparent Modeling**: Deep/Light/REM stages are 90-minute ultradian cycle estimates clearly marked as "model estimates, not medical diagnosis" and never replace polysomnography (PSG);
- **Zero Audio Upload**: Bedside sound sampling runs locally; sound events, dream notes, and the "Think Tomorrow" note are strictly excluded from AI payloads;
- **Sanitized Backups & Atomic Rollback**: Backup v3 strips API keys, custom endpoints, Subsonic passwords, HTTP auth headers, LX script tokens, signed URLs, and non-whitelisted track extras; restores freeze async writes and roll back atomically on write failures;
- **Corruption Safety**: Corrupted JSON payloads are preserved in a raw backup key before recovering cleanly — never silently overwritten.

<details>
<summary><b>🔐 Android Permissions & Exact Purposes</b></summary>

| Permission | Purpose |
|---|---|
| `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` | Exact wake-up alarms and on-time bedtime/morning reminders |
| `POST_NOTIFICATIONS` | Alarm channel, eye-care filter status, media playback controls, and reminder notifications |
| `WAKE_LOCK` | Keep alarms ringing and background music track transitions / pre-downloads reliable while screen-off |
| `RECORD_AUDIO` | Bedside monitor ambient sound-level sampling only (opt-in, refusable, local-only) |
| `RECEIVE_BOOT_COMPLETED` | Automatically restore alarm, reminder, and widget schedules after reboot |
| `SYSTEM_ALERT_WINDOW` | Global eye-care filter, bedtime crescent overlay, whale desktop pet, and floating desktop lyrics |
| `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MEDIA_PLAYBACK` / `SPECIAL_USE` | Foreground services for eye-care overlay, pet window, alarm playback, and Media3 background music |
| `PACKAGE_USAGE_STATS` (optional) | Aggregated screen on/off timestamps for auto sleep proposals & pre-bed screen comparisons (never reads screen content) |
| `INTERNET` | Strictly user-triggered: ① in-app APK update checks/downloads; ② cloud AI chat with your own key; ③ user-imported HTTPS music sources & lyrics |
| `REQUEST_INSTALL_PACKAGES` | Launch Android's package installer after an in-app update finishes downloading |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | Optional whitelist to improve survival of background music playback, pet overlay, and accessibility service on aggressive OEM ROMs |
| Accessibility (`AdSkipService`, off by default) | Reads foreground view trees only when explicitly enabled to tap ad-close controls using local rules |

</details>

---

## ❓ FAQ

<details>
<summary><b>How accurate is the sleep tracking?</b></summary>

Bedtime and wake timestamps come from your direct confirmation or system screen on/off events. Deep/light/REM percentages are **model estimates** from 90-minute ultradian cycles, labeled throughout the app — great for spotting long-term schedule regularity, not a medical device.
</details>

<details>
<summary><b>How do I keep Free Music seamless with the screen off?</b></summary>

`v1.56.2` runs an in-process QuickJS engine, two-stage Media3 ExoPlayer local pre-downloading, and offline-cached queue fallback. On OEM ROMs with aggressive background networking limits (HyperOS / ColorOS / OriginOS), set SomnaCare's battery policy to **Unrestricted** and keep **Auto-Cache Played Tracks** enabled.
</details>

<details>
<summary><b>How do backups and private music libraries work across devices?</b></summary>

Export a full JSON backup from **Settings → Data Backup & Diagnostics** and import it on your new phone. For security, backups strip private music passwords and auth headers; after restoring, tap the **key icon** on the source card in **Free Music → Sources** to re-authenticate in place while preserving the original source ID so all favorites work immediately.
</details>

<details>
<summary><b>Does the AI advisor cost money or require internet?</b></summary>

No. The built-in clinical rule engine is free and 100% offline. For conversational coaching, add your own DeepSeek or OpenAI-compatible API key (stored locally, connects directly to your configured endpoint).
</details>

---

## 🏗️ Architecture & Quality Verification

```mermaid
flowchart LR
  UI["React 19 + TypeScript + Tailwind 4<br/>5 Tabs · Lazy Subpages · 4 Themes"] --> Store["Unified Stores & 46-Key Registry<br/>Backup v3 Atomic Rollback · Sanitization"]
  UI --> Bridge["Single Native Bridge<br/>nativeBridge.ts"]
  Bridge --> Core["cap-sleep-core<br/>Alarms · Reminders · Updates · Icons"]
  Bridge --> Widget["cap-sleep-widgets<br/>4 Themed Home Widgets"]
  Bridge --> Eye["cap-eye-care<br/>Global Filter · Break Alerts"]
  Bridge --> Pet["cap-pet-overlay<br/>SurfaceView Desktop Pet"]
  Bridge --> Music["cap-music-player<br/>Media3 · In-Process QuickJS · Lyrics"]
  Bridge --> Signal["cap-usage-signal & cap-ad-skip<br/>Screen Signals · Local Ad Skipper"]
```

### Quality & Verification

Automated verification is treated as a first-class engineering pillar:

- **Vitest Domain Unit Suite**: **46 test files / 300 tests** (verified across dual timezones) covering sleep modeling, SRI/MSFsc, auto-proposal heuristics, date-schema migration idempotency, atomic backup rollback, storage write-failure handling, AI fact guarding, and Free Music sandbox/concurrency/upgrade-retention regressions;
- **15 Static & Build Guardrails** (`npm run verify` + `npm run verify:css`): legacy WebView safety (zero `oklch`, `transform` fallbacks, `class-gen`, main-bundle budget), WCAG AA contrast verified against real CSS tokens, zero clinical-claim enforcement, single native-bridge enforcement, and APK hardening (with mutation self-checks);
- **Android Native Verification**: all **7 local plugins** compile cleanly in CI with **6 JVM JUnit 4 test suites** (alarms, eye-care, widgets, ad-skip, usage signals, and Media3 music/cache logic);
- **Playwright Browser E2E**: **12 test files / 84 end-to-end tests** covering all 5 tabs, swipe gestures, 320px narrow viewports, full auto-proposal journeys, backup round-trips, Free Music workflows, and a zero-console-error watchdog.

---

## 🔧 Run & Build from Source

```bash
git clone https://github.com/bowentown/somnacare.git
cd somnacare
npm install --legacy-peer-deps
npm run dev              # Web preview at http://localhost:3000
```

```bash
npm run lint             # TypeScript type check
npm test                 # Vitest unit suite
npm run verify           # 11 static safety/contrast/a11y/native guardrails
npm run build            # Production Web bundle
npm run verify:css       # 4 artifact CSS/compat/bundle guardrails
npx playwright test      # Full browser E2E suite
```

Build Android APK (requires JDK 21 & Android SDK):

```bash
npm run build && npx cap add android && npx cap sync android
cd android && ./gradlew assembleDebug
```

> Pushing to `main` automatically verifies and builds the APK in GitHub Actions; pushing a `v*` tag publishes to [Releases](../../releases). See [AGENTS.md](AGENTS.md) for architecture boundaries and guardrail conventions.

---

## ⚠️ Disclaimer

SomnaCare is an independent personal open-source project for educational and personal use. All sleep analyses, stage breakdowns, and regularity scores are model estimates and do not constitute medical diagnosis or advice; please consult a qualified clinician for sleep disorders. The Free Music extension neither bundles nor distributes copyrighted media — users supply and remain responsible for their own sources.

## 📄 License & Credits

- **Code**: [MIT License](LICENSE) (see [NOTICE.md](NOTICE.md) for artwork & third-party exceptions)
- **Character Art** (whale-girl desktop pet assets): **excluded from MIT** — non-commercial license with attribution; see [`pet/NOTICE.md`](plugins/cap-pet-overlay/android/src/main/assets/pet/NOTICE.md)
- **Koi Pond Engine** (`src/pond/`): ported from [nagomi](https://github.com/msk1039/nagomi) (PolyForm Noncommercial 1.0.0), **excluded from MIT**
- **Ad-Skip Rules**: inspired by [GKD_subscription](https://github.com/Lin-arm/GKD_subscription) (fetched & audited at build time)
- **Ecosystem**: [Recharts](https://recharts.org) · [Three.js](https://threejs.org) · [Media3 ExoPlayer](https://developer.android.com/media/media3) · [unDraw](https://undraw.co) · [Lucide](https://lucide.dev)
