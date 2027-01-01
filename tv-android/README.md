# 社团空间 Android TV 客户端（原生，不依赖 WebView）

面向 **微鲸 W50A**（YunOS 5.0.2 / Android API 21）这类没有可用系统 WebView 的老电视写的原生客户端：
**听歌房 + 短剧 + 投屏观看**。纯 Kotlin + Android 原生 View，播放用 **Media3 ExoPlayer**，输入用**自绘屏幕键盘**——
整条链路不碰 `android.webkit.WebView`，也不依赖系统输入法。桌面/应用列表显示名：**社团空间**。

- 当前版本：**2.4.4**（`wl-tv-2.4.4.apk`，约 3.1 MB，已签名，`minSdk 19` / `targetSdk 34`，versionCode 12）
- 包名 / 签名：`cn.clubspace.tv`，keystore `keystore/wl-tv.jks`（别丢，升级必须同一把 key）
- 默认服务器：`https://192.168.1.243:9443`（连接 NAS 上的社团空间，证书由内置社团根 CA 信任）

## 为什么不是 WebView 壳

之前的 1.x 是 WebView 壳（加载 `https://192.168.1.243:9443/tv/`）。在微鲸 W50A 上**一打开就闪退**，定位结果：

- `logcat -b crash`：`NameNotFoundException: com.android.webview`（`WebViewFactory.getFactoryClass`）
- YunOS 厂商**禁用了系统 WebView**：`/system/app/webview/webview.apk` 还在（Chromium **37**，2015 年版本），
  但 `dumpsys package com.android.webview` 显示 `User 0: installed=false enabled=0`；`pm enable` 被 `SecurityException` 拒绝，
  且设备无 root；连系统输入法 `com.aliyun.mobile.ime` 都因为同样的原因在后台崩溃循环。
- 即使能启用 Chromium 37 也跑不了 Vue 3（没有 Proxy / ES Module），所以 WebView 路线在这台电视上是死路。

1.x 的壳保留在 git 历史和 `wl-tv-1.0.0.apk` / `wl-tv-1.1.0.apk` 里（1.1.0 只会把崩溃原因显示在屏幕上，不再闪退）。
标准 Android TV 盒子/新电视如果想用 WebView 版，可看 `web/src/tv/` 的 `/tv/` 页面（本项目网页端仍保留）。

## 功能

顶栏左侧「**短剧**」按钮进入短剧；返回键逐级退回（播放 → 详情 → 列表 → 听歌房）。

### 听歌房
- **登录**：用户名 / 密码 /（两步验证时的）6 位动态口令；服务器地址可在登录页第一行修改；登录后 30 天免登录（Cookie 持久化）
- **正在播放**：封面、歌名、点播人、进度条与时间、状态（播放中/已暂停/缓冲中/正在对时/出错）、加入/退出听歌房
- **全厅同步**：服务端权威（`positionMs` / `startedAt` / `playedToken`）；启动先对时（5 次 `/api/music/time` 取 RTT 最小样本），
  每 250ms 校正，偏差超阈值直接 seek；暂停/继续/切歌/±15 秒/从头播都走服务端
- **队列**：按序号列出，**两次 OK 撤下**（3 秒内确认，防误触）
- **歌单**：全站歌单列表 → 详情（整单「播放全部」或单曲按 OK 排入）
- **在线曲库**：关键词搜索（B 站音源，30 条），按 OK 排进队列；**拼音输入法**（见下）
- **文件曲库**：文件系统里的音频列表，按 OK 排进队列
- **播放体验**：整首下载到本地缓存后播放（上限 600MB LRU，正在播的不删），队列头自动预取；下载/播放失败自动重试 2 次；
  音量为应用内音量（记忆），静音；应用重开自动静默重进房间；主界面崩溃信息落盘并在下次启动显示（`WlApp.kt`）
- **按键**：见下表

### 短剧
- **浏览**：推荐流（6 列封面网格，封面走 `/api/drama/cover` 带会话下载 + 内存 LRU）、关键词搜索（自绘**拼音键盘**）、翻页「加载更多」；列表请求带序号防竞态
- **详情**：封面、简介、标签/热度、**多季切换**、选集（每页 100 集，「加载更多」追加）；打开详情 1.2 秒后自动预热最可能播放的一集（`warm=1`）
- **播放**：服务端转码（H.265 加密源 → H.264/AAC MP4），转码/排队期间显示进度并每 1.2 秒轮询；就绪后 **ExoPlayer** 拉 `/api/drama/stream/...`（带会话 Cookie）
- **体验**：下一集自动预热（2.5 秒后）；播完自动连播下一集；每 5 秒记录观看进度，重进同一集自动续播；清晰度可选（360p/480p/540p/720p/1080p，默认 480p，记忆上次选择）
- **播放时隐藏控件**：播放中顶部标题条与底部控制条 3.5 秒后自动隐藏（同时保持系统状态栏/导航栏收起），只留纯视频画面；按遥控器任意方向键/OK/菜单键唤出控件（媒体键操作也会短暂唤出），暂停、转码、缓冲、出错或切清晰度时自动保持显示
- **遥控器**：方向键选焦点、OK 播放/暂停、返回退出播放回详情；媒体键：播放/暂停、上一集/下一集、快进/快退 ±10 秒
- 进入短剧时停止听歌房本地播放与轮询（不退出房间）；返回听歌房时自动恢复，若已被心跳 TTL 移出则自动静默重进

### 投屏（观看端）
- 顶栏「**投屏**」按钮进入（听歌房页签区按 ← 到达「短剧」，方向键可移到「投屏」）
- **列表**：每 3 秒轮询 `/api/screen/casts`，显示局域网内正在进行的投屏（标题、发起人、分辨率、帧率、观看人数），方向键选择、OK 观看
- **观看（H.264 首选）**：电脑端 WebCodecs 投屏时走 `/api/screen/casts/:id/h264` 长流（14 字节头：关键帧标志/PTS/宽高/长度 + Annex-B 访问单元），
  `MediaCodec`（`video/avc`）从关键帧解析 SPS/PPS 填 `csd-0/csd-1` 配置，硬解码输出到 **`TextureView` 的 SurfaceTexture**（GPU 合成进窗口层）；
  开启 `low-latency`、`KEY_MAX_INPUT_SIZE=1MB`（关键帧可达 100-250KB，默认输入缓冲装不下会 BufferOverflow 黑屏）、PTS 按毫秒递增、输出短超时轮询；连接先收到服务端补发的整段 GOP 秒开；队列积压 >8 包丢弃等下一个关键帧；解码异常时屏幕显示原因并自动重试；
  **防闪退加固**：Surface 失效立即停解并释放（不再对销毁的 Surface 渲染）、configure/start 失败就地释放解码器、输入缓冲不足时**不再循环重建解码器**（2.4.1 曾因此每 2 秒建/毁一次 MediaCodec 导致老电视闪退），改为丢帧等下一个关键帧并在屏幕提示改用「兼容 · JPEG」；API<21 用 `getInputBuffers()` 兜底
  列表里旧状态（jpeg）连到 `/stream` 收到 409 时自动切到 H.264 路径，反之亦然
- **观看（JPEG 回落）**：全屏 ImageView 显示；数据走 MJPEG 长流（`/api/screen/casts/:id/stream`，`multipart/x-mixed-replace`），
  `HttpURLConnection` 带会话 Cookie 与内置 CA 信任读输入流，按 `--wlframe` 边界切出每帧 JPEG → `BitmapFactory` 解码
  （不引入 WebSocket 库，也不依赖 WebView）
- **声音**：另一条 HTTP 长流 `/api/screen/casts/:id/audio`（6 字节头 + PCM16LE 连续包），后台线程切包直接写 `AudioTrack`
  （未压缩 PCM，约 120ms 缓冲；采样率/声道变化自动重建 Track；支持单声道/立体声）
- **全屏**：进入观看与收到首帧时再次收起系统状态栏/导航栏（`FLAG_FULLSCREEN` + immersive sticky），按键后也会重新收起
- **断线自动重连**：画面与音频流结束/超时都会自动重试；投屏结束时服务端返回 404 → 显示「投屏已结束」，按返回键回到列表；
  回到后台（onPause）断开两条长流并释放 AudioTrack，回前台自动续连
- 进入投屏时暂停听歌房播放与轮询（不退出房间），返回听歌房后自动恢复

### 渲染为什么用 TextureView（2.4.4）
- 微鲸 W50A（YunOS 5.0 / MStar）上 MediaCodec 解码本身正常（logcat 可见 OMX.MS.AVC.Decoder 稳定出帧 ~50fps，
  SurfaceFlinger 里也有 SurfaceView 的 YV12 硬件层），但窗口层的 transparentRegion 为空（SurfaceView 没打洞），
   视频层被黑底窗口盖住，表现出「解码在跑但 TV 一直黑屏」
- 改用 `TextureView` + `SurfaceTexture`（普通 View 层、GPU 合成，不依赖打洞和 HWC overlay）后实测出画面；
  `CastView` 里 `surfaceTextureAvailable/Destroyed` 维护 `h264Surface`，`screencap` 也能直接截到视频内容
- 诊断日志（`adb logcat -s WlTv`）：openWatch / surfaceTexture 生命周期 / configure 与 codec 名 / 每 2 秒入队出队帧数 / 首帧 / 错误堆栈

### 崩溃日志（无需 adb）
- 任何未捕获异常由 `WlApp.CrashLog` 记录：写 `files/last-crash.txt` 与 `Android/data/cn.clubspace.tv/files/crash.txt`，
  并同步 `POST {server_url}/api/tv/crash`（最多等 2.2 秒，服务端落到 `DATA_DIR/tv-crash.log`，`docker exec wl-app cat /data/tv-crash.log` 可看）
- 下次启动应用时若存在上次崩溃记录，会弹窗显示堆栈（看一次即清除），可直接拍照反馈
- 原生层崩溃（如 MediaCodec SIGSEGV）不会触发 Java 捕获，此时只能依赖系统日志或换用「兼容 · JPEG」模式

## 遥控器按键

| 按键 | 作用 |
|---|---|
| 方向键 | 焦点导航（听歌房顶部 5 个页签：左右即切换；下键或 OK 进入内容区；**页签区按 ← 到「短剧」/「投屏」按钮，OK 进入**；投屏列表上下选投屏） |
| OK / 确认 | 激活焦点 / 打开自绘键盘（在线曲库、登录）/ 列表行操作 / 投屏列表里观看选中的投屏 |
| 返回 | 关闭键盘 → 投屏：观看→列表→听歌房 → 短剧：播放→详情→列表→听歌房 → 歌单详情退回列表 → 其他页签回到「正在播放」→ 根界面连按两次退出应用 |
| 播放/暂停、播放、暂停 | 听歌房：暂停 / 继续（厅级状态）；短剧播放页：本机暂停 / 继续 |
| 下一首 | 听歌房：切歌（`/api/music/skip`）；短剧播放页：下一集 |
| 上一首 | 听歌房：当前曲从头播放（seek 0）；短剧播放页：上一集 |
| 快进 / 快退 | 听歌房：全厅跳 ±15 秒；短剧播放页：本机跳 ±10 秒 |
| 频道 + / − | 听歌房应用内音量 ±5%（不劫持电视系统音量） |
| 静音 | 听歌房应用内静音开关 |
| 菜单键 | 听歌房：立即重新对时（「正在对时…」提示） |

## 输入法：为什么自绘键盘

W50A 的系统输入法 `com.aliyun.mobile.ime` 自己就在崩溃循环（后台线程调 `CookieManager` → 撞上被禁用的 WebView）。
实测在普通 `EditText` 上按 OK：`mShowRequested=true` 但 `mInputShown=false`，输入法窗口根本不会出现。
所以所有输入都走 `KeyBoardView.kt`：

- **ASCII 模式**（登录/服务器地址/密码）：字母（Aa 切换大小写）、数字、符号（`-_ . : / @ # ! ? % & =`）、退格、清空、完成
- **拼音模式**（在线曲库搜索）：字母先进入拼音缓冲区，顶部候选栏按 `res/raw/pinyin_dict.txt`（410 个音节、GB2312 常用字按常用度排序）列出候选字；
  上方向键进候选栏、左右选字、OK 上屏；候选多于 15 个时有「更多▸」翻页；按「空格」把字母原样输出（英文关键词）；「完成」= 应用并触发搜索

## 技术要点 / 踩过的坑

| 现象 | 原因与处理 |
|---|---|
| WebView 闪退 | YunOS 禁用系统 WebView → 改原生 View + 自绘键盘，彻底不碰 WebView |
| MediaPlayer 进度永远从头 | B 站在线音源是 **fMP4（moof 分片）**，W50A 的 MediaPlayer 对 `seekTo` 不生效（stride 反复重试仍为 0）→ 用 **ExoPlayer（media3 1.2.1）**，Mp4Extractor 支持 fMP4 索引与 seek |
| 播放自建 CA 证书 | `HttpURLConnection` 用内置 `res/raw/wl_ca.crt` + 系统信任库组合 TrustManager；音频用 HttpURLConnection 整首下载到 `files/audio/` 再由 ExoPlayer 播本地文件，跳过 MediaPlayer 不认 CA 的问题 |
| 系统输入法不出现 | 见上，自绘键盘 |
| 关闭键盘后页面自己跳回「正在播放」 | 从窗口移除当前聚焦的键盘时，系统同步把焦点踢给窗口第一个可聚焦视图（第一个页签），触发页签 onFocusChange → `HomeView.suppressTabFocus` 在移除期间屏蔽自动切换 |
| 撤下队列 415 | `HttpURLConnection` 的 DELETE 带 `Content-Length: 0` 且无 `Content-Type`，Fastify 5 返回 415 → 请求改为带空 JSON 体 `{}`（`Api.removeQueue`） |
| 登录页「密码」按不下去 | 两步验证行 GONE 时 `nextFocusDownId` 指向隐藏行 → `updateFocusChain()` 动态跳过 |
| 应用重开显示「未加入听歌房」 | 服务端 120s 心跳 TTL 已把人判出去 → `want_in_room` 为真时启动后立即静默重进（`maybeRejoin`） |
| 短剧流在 Android 5.x 报证书错误 | `network_security_config` 只对 API 24+ 生效；ExoPlayer 的 `DefaultHttpDataSource` 走进程默认 `HttpsURLConnection` → `WlApp.onCreate` 调 `installGlobalSslTrust()` 把内置社团根 CA 装到默认 SSLSocketFactory |
| 短剧播放请求 401 | 出流接口需要会话 → `DefaultHttpDataSource.Factory.setDefaultRequestProperties` 带上 `Cookie`（与 Api 同一份 `wl_session`） |
| 短剧转码慢 | NAS 实测 480p 一集约 1~2 分钟（161 秒片长，6 核 ARM 约 300% CPU）→ 详情页提前 `warm=1` 预热、默认 480p、可切换清晰度 |
| 系统每分钟一堆输入法崩溃日志 | 电视原有问题（`com.aliyun.mobile.ime`），与客户端无关；日志缓冲很快被刷满，抓日志要 `adb logcat -c` 后尽快抓 |

## 构建

环境放在 `C:\devtools`（同前：JDK 17、Gradle 8.7、Android SDK platform 34 + build-tools 34.0.0）：

```bat
set JAVA_HOME=C:\devtools\jdk17\jdk-17.0.2
set ANDROID_HOME=C:\devtools\android-sdk
C:\devtools\gradle-8.7\bin\gradle.bat -p tv-android assembleRelease
:: 产物：tv-android\app\build\outputs\apk\release\app-release.apk（约 3.1 MB）
:: 发布时复制为 tv-android\wl-tv-2.4.4.apk
```

- 依赖：`androidx.media3:media3-exoplayer:1.2.1`（Gradle 仓库走 `maven.aliyun.com` 镜像优先），`android.useAndroidX=true`；其余只有 Kotlin 标准库
- `debug` 构建签名同 release（同一 key），可 `adb install -r` 覆盖；debug 包可 `run-as` 读写 prefs，方便联调

## 安装 / 配置

```bash
adb connect 192.168.1.70:5555        # W50A 已开网络 ADB
adb install -r tv-android/wl-tv-2.4.4.apk
adb shell am start -n cn.clubspace.tv/.MainActivity
```

- 装好后在电视桌面（当贝桌面/Leanback）能看到「社团空间」图标/横幅
- 首次打开：登录页第一行输入服务器地址（默认 `https://192.168.1.243:9443`），再用自绘键盘输入用户名/密码登录；
  管理员账号若绑了两步验证，会先走「验证并登录」再输 6 位动态口令
- 也可用 adb 指定服务器地址（会写入偏好，之后一直生效）：
  `adb shell am start -n cn.clubspace.tv/.MainActivity --es server_url http://192.168.1.185:3110`
  （Tailscale 场景可填 `https://wl-club-nas.tail41ea86.ts.net:9443`，证书 SAN 已包含该域名）
- 换网络/换 NAS IP 时在登录页改地址即可；会话 Cookie 与新服务器不通用，会要求重新登录

## 联调方法（不依赖正式账号，已验证可用）

1. 本机起测试服务端（全新数据目录）：
   `WL_DATA_DIR=<临时目录> WL_PORT=3110 WL_HOST=127.0.0.1 node server/src/index.ts`
2. 用 curl 注册测试用户、`/api/music/join`、`/api/music/online/search`、`/api/music/queue` 排歌（在线曲目由 NAS/本机外网拉流）
3. `adb reverse tcp:3110 tcp:3110`，电视上 `--es server_url http://127.0.0.1:3110`
4. 电视上直接看 `adb exec-out screencap -p`、`adb shell input keyevent ...` 驱动遥控器，`logcat -s WlTv:*` 看日志
5. 联调完 `adb reverse --remove-all`，卸载/切回正式地址（正式版预置默认就是 NAS）

## 文件结构

```
tv-android/app/src/main/
├── AndroidManifest.xml                 # LEANBACK_LAUNCHER + LAUNCHER，横屏，adjustResize
├── java/cn/clubspace/tv/
│   ├── MainActivity.kt                 # 应用壳：登录/听歌房/短剧切换、键盘浮层、全局媒体键、返回逻辑
│   ├── Api.kt                          # HTTP（自建 CA + Cookie）、听歌房/曲库/歌单/短剧接口与数据类 + 全局 CA 信任
│   ├── MusicController.kt              # 房间轮询/对时/下载缓存/ExoPlayer 同步播放/音量
│   ├── HomeView.kt                     # 听歌房 5 页签：正在播放 / 队列 / 歌单 / 在线曲库 / 文件（顶栏含短剧入口）
│   ├── DramaView.kt                    # 短剧：推荐/搜索网格、详情（多季/选集）、ExoPlayer 播放与续播
│   ├── CoverLoader.kt                  # 短剧封面下载 + 降采样 + 内存 LRU（带会话 Cookie）
│   ├── LoginView.kt                    # 登录页（服务器地址 / 用户名 / 密码 / 动态口令）
│   ├── KeyBoardView.kt                 # 自绘键盘：ASCII 模式 + 拼音模式（候选栏）
│   ├── Ui.kt                           # 配色/圆角背景/行控件/字段行/进度条/CoverView
│   ├── WlApp.kt                        # 全局未捕获异常落盘（files/last-crash.txt、外部 crash.txt）
├── res/raw/wl_ca.crt                   # 社团根 CA 公钥（换根 CA 后必须替换并重编）
├── res/raw/pinyin_dict.txt             # 410 音节精简拼音字表（由 pinyin-pro dict1 生成，GB2312 排序）
└── res/drawable-xhdpi/{banner.png,ic_launcher.png}
```

## 注意

- `res/raw/wl_ca.crt` 是社团根 CA 公钥。**换根 CA 后要重新拷一份**并重编，否则连不上 NAS。
- `keystore/wl-tv.jks`（密码 `wlclub-tv`，仅内网侧载）是升级签名的唯一凭据，别丢。
- 电视的 YunOS 会不断重启崩溃的输入法进程，属系统固件问题，客户端无需处理。
- 播放和排歌均复用网页端同一套服务端语义（`/api/music/*`、`/api/music/online/*`），与电脑/手机端全厅同步。
- 已知限制：不支持在电视上新建/编辑歌单（需在电脑或手机端操作）；不做逐字节音频同步（与网页端一致，对时 + 漂移校正）；
  整首下载策略下，冷门长视频（如 1 小时合集）首次播放等待时间较长。
- 短剧依赖 NAS 上的 ffmpeg 与 `/api/drama/*` 接口（见仓库根 README「短剧」一节）；首次播放某一集需等待服务端转码，
  同一集再次观看直接读磁盘秒开。电视端不做登录名修改/注册等管理操作。
