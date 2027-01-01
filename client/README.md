# 社团空间客户端（Tauri 2）

把 WebLearning 封装为原生窗口客户端的壳工程。客户端本身不复制业务代码，只加载 NAS 上现有的 HTTPS 站点，因此登录会话、SSE、听歌房同步、iframe 移植应用与网页端完全一致。

## 已实现（Windows 桌面）

- 启动页选择服务器：预置「外网（Tailscale）」与「局域网（192.168.1.112）」两个入口，也可输入任意 `http/https` 地址。
- 记住服务器地址：保存在 `%APPDATA%\cn.clubspace.client\server-url.txt`，下次打开直接进入。
- 原生菜单「社团空间」：
  - 检查更新…（`Ctrl+Shift+U`）——打开本地更新窗口，检查/下载/安装新版本
  - 切换服务器…（`Ctrl+Shift+S`）——打开连接设置窗口，保存后主窗口立即重连
  - 重新加载（`Ctrl+R`）
  - 退出（`Ctrl+Q`）
- 热更新：启动 4 秒后自动检查当前服务器 `/api/client/update`；有新版本时自动弹出本地更新窗口，下载并校验 minisign 签名后静默安装、自动重启。更新源就是当前连接的 NAS（外网/局域网入口都支持；客户端内置社团内网根 CA 公钥证书用于更新请求 TLS 校验，不关闭证书验证）
- 支持网页内 `window.open` 弹出新窗口（预览/独立页面）与 HTML5 拖拽上传（`dragDropEnabled: false`）。
- 文件下载：主窗口内下载统一弹出系统「另存为」对话框，默认目录为项目根目录（`client/src-tauri` 上两级，即仓库根）；可修改目录/文件名或取消。取消不落盘，写入失败会弹窗提示并向页面派发 `wl-download-finished` 事件（`detail: { url, path, success }`）。安装到其他机器且项目根不存在时回退到系统下载目录。
- 图标由 `web/public/icon.svg` 生成（Windows `.ico` / macOS `.icns` / 移动端资源）。

## 构建 Windows 安装包

前置：Node.js、Rust（MSVC 工具链）、WebView2 Runtime（Win11 自带）。

```powershell
cd client
npm install --registry=https://registry.npmmirror.com
$env:TAURI_SIGNING_PRIVATE_KEY = "D:/wl-deploy-scripts/wl-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npx tauri build
```

产物：

- 安装包：`client/src-tauri/target/release/bundle/nsis/社团空间_<version>_x64-setup.exe`
- 更新签名：同目录 `*.exe.sig`
- 免安装可执行文件：`client/src-tauri/target/release/club-space-client.exe`

安装包当前为当前用户安装（`currentUser`，无需管理员权限），语言简体中文。

> 更新签名私钥保存在本机 `D:/wl-deploy-scripts/wl-updater.key`（不进 git，需离线备份）；公钥写在 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。私钥丢失后将无法再发布可自动更新的版本。

## 发布一次热更新

1. 修改 `src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`package.json` 里的版本号（必须大于线上版本，例如 `0.1.4`）。
2. 按上一节带 `TAURI_SIGNING_PRIVATE_KEY` 执行 `npx tauri build`，生成安装包与 `.exe.sig`。
3. 生成 NAS 更新源目录并上传：

```powershell
node scripts/publish-update.mjs --out D:/wl-deploy-scripts/update-out --notes "本次更新说明"
# 上传到 /vol1/docker/wl-club/data/updates/（先传 exe，最后传 manifest.json）
```

4. 客户端下次启动或点「检查更新…」即会自动发现新版本并安装；服务端 `/api/client/update` 无需重启（每次请求现读 `data/updates/manifest.json`）。

更新窗口的校验链路：清单来自 NAS HTTPS → 安装包下载后由客户端内置公钥校验 minisign 签名 → 校验失败拒绝安装；安装通过 NSIS `/UPDATE /R` 静默执行并重启。

## 发布 GitHub Release（供手动下载）

热更新走 NAS 的 `/api/client/update`，与 GitHub Release 互不影响；GitHub Release 用于公开归档与手动下载。

- 标签建议：`client-v<version>`（例如 `client-v0.1.4`），标题：`社团空间 PC 客户端 v0.1.4`
- 附件：`社团空间_0.1.4_x64-setup.exe`（仓库里 `client/release/` 保留同一份，另附 `.exe.sig` 更新签名）
- 校验：`sha256sum client/release/社团空间_0.1.4_x64-setup.exe`
- 安装包为当前用户安装（无需管理员权限），目标机器需 WebView2 Runtime（Win11 自带，Win10 首次运行按提示安装）

## 手机端（Tauri 2 移动目标）

同一套 `src-tauri` 与 `launcher` 启动页可直接用于 Tauri 2 Android/iOS：

```bash
cd client
npx tauri android init   # 需要 JDK 17+ 与 Android SDK/NDK
npx tauri android build
npx tauri ios init       # 需要 macOS + Xcode
```

当前开发机未安装 JDK/Android SDK，因此本次仅交付了 Windows 桌面安装包并保留了移动端资源/入口函数（`#[cfg_attr(mobile, tauri::mobile_entry_point)]`）。手机端现在也可以先通过 PWA（浏览器「添加到主屏幕」）使用同一站点。

## 注意

- 外网入口 `https://wl-nas.tail41ea86.ts.net:8443/` 需要设备登录同一 Tailscale 账号；
- 局域网入口 `https://192.168.1.112:9443/` 需要设备已安装社团内网根证书；
- 客户端只是壳，前端更新只需重新部署 NAS，不用重新安装客户端；只有壳本身更新才需要重新发版。
