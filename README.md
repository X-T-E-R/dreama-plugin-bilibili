# 哔哩哔哩插件 for Dreama

在 [Dreama](https://github.com/yexrob/dreama)（VR 头显里把 2D 视频实时变成 3D 的影院播放器）里看哔哩哔哩：推荐、热门、排行榜、番剧和电影，扫码登录后同步观看历史、收藏和播放进度。

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

> **非官方插件**：本项目与哔哩哔哩（上海宽娱数码科技有限公司）没有任何关联，也未获其认可。它只调用网页版公开使用的接口，不破解、不绕过任何付费或版权保护。

## 功能

- **首页货架**：继续观看（登录后）、推荐（可无限下拉）、热门、排行榜、番剧、分区。
- **分类浏览**：推荐、热门、排行榜、番剧、电影，以及各分区的最新视频。
- **搜索**：视频和番剧搜索，搜索建议，翻页。
- **播放**：DASH 音视频分离流，H.264 / HEVC / AV1 按头显支持自动选择；多 P 视频和番剧剧集；可设默认清晰度。
- **字幕**：视频自带的 CC 字幕（B 站只对登录用户提供）。
- **弹幕**：通过 `/x/v2/dm/web/seg.so` 按 6 分钟分段读取未压缩 Protobuf 弹幕，映射到宿主请求的时间窗口，支持滚动、顶部、底部弹幕与颜色保留。
- **扫码登录**：在头显里显示二维码，用手机 B 站 App 扫码。登录后：
  - 账号可用的最高画质（大会员画质需要账号本身是大会员）
  - CC 字幕
  - 观看历史和继续观看，播放进度回传
  - 收藏夹
- **不支持的内容会明确提示**：DRM 加密的番剧和电影、需要大会员而账号没有权限的内容，会直接说明原因，不会尝试绕过。

登录信息（Cookie）只保存在头显上这个插件自己的存储里，不写进日志，不附在视频流请求上，只发往 `api.bilibili.com`、`passport.bilibili.com`、`s.search.bilibili.com` 这三个域名（见 `manifest.json` 的 `permissions`，Dreama 的插件沙箱会强制执行）。

## 安装

需要 Dreama 已经装在头显上（见 [Dreama 的 README](https://github.com/yexrob/dreama#快速开始)）。

**从 Release 安装（推荐）**

1. 在 [Releases](https://github.com/yexrob/dreama-plugin-bilibili/releases) 下载最新的 `bilibili.d3plugin`。
2. 任选一种方式装进头显：
   - 用 adb 推到应用目录：
     ```bash
     adb push bilibili.d3plugin /sdcard/Android/data/dev.dreama.player/files/plugins/
     # Debug 版 Dreama 用 dev.dreama.player.debug
     ```
   - 或者在头显里「设置 › 播放源与插件 › 插件 › 添加插件 › 从文件安装 › 粘贴 HTTPS 地址」，填 Release 里 `bilibili.d3plugin` 的下载地址。
3. 在「从文件安装」页面点「刷新」，选中 `bilibili.d3plugin`，核对权限后确认安装。

**从源码打包**

```bash
git clone https://github.com/yexrob/dreama.git
git clone https://github.com/yexrob/dreama-plugin-bilibili.git
(cd dreama/tools/plugin-kit && npm ci)
cd dreama-plugin-bilibili
npm run pack        # 产出 dist/bilibili.d3plugin
```

## 开发

插件运行在 Dreama 的 QuickJS 沙箱里，开发工具 `d3plugin` 在 Dreama 仓库的 `tools/plugin-kit/`。默认假设两个仓库并排放（`../dreama`），否则用 `PLUGIN_KIT_DIR` 指定 plugin-kit 目录。

```bash
npm test            # 离线测试：用 fixtures/ 里的录制响应跑完整流程（不联网）
npm run check       # 全面自检：manifest、沙箱边界、各接口的数据结构（会联网访问 B 站）
npm run serve       # 开发者模式：头显在局域网里实时加载这个目录
```

单独跑一个接口：

```bash
node ../dreama/tools/plugin-kit/bin/d3plugin.js run home .
node ../dreama/tools/plugin-kit/bin/d3plugin.js run search . --query 深度学习
```

- `fixtures/recorded-responses.json` 里全是编造的测试数据，**不要**把真实账号的响应、Cookie 或 `refresh_token` 放进来。
- 插件协议和 `ctx` API 见 Dreama 的 [插件开发指南](https://github.com/yexrob/dreama/blob/main/docs/plugin-dev.md) 和 [插件协议](https://github.com/yexrob/dreama/blob/main/docs/specs/plugin-protocol.md)。
- 接口参考了社区整理的 [bilibili-API-collect](https://github.com/SocialSisterYi/bilibili-API-collect)。B 站接口随时可能变化，发现失效欢迎提 Issue 或 PR。

## 许可证

[GPL-3.0-or-later](LICENSE)，与 Dreama 相同。

## 免责声明

- 「哔哩哔哩」「bilibili」及相关标识归其所有者所有。本插件仅供个人学习和在自己的设备上观看，请遵守哔哩哔哩的用户协议。
- 插件不提供、不存储、不转发任何视频内容；所有内容都由用户在自己的设备上直接从哔哩哔哩获取，受账号本身的权限限制。
