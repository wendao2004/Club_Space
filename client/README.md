# 社团空间客户端（Tauri 2）

把 WebLearning 封装为原生窗口客户端的壳工程。客户端本身不复制业务代码，只加载 NAS 上现有的 HTTPS 站点，因此登录会话、SSE、听歌房同步、iframe 移植应用与网页端完全一致。

## 已实现（Windows 桌面）

- 启动页选择服务器：预置「外网（Tailscale）」与「局域网（192.168.1.112）」两个入口，也可输入任意 `http/https` 地址。
- 记住服务器地址：保存在 `%APPDATA%\cn.clubspace.client\server-url.txt`，下次打开直接进入。
- 原生菜单「社团空间」：
  - 切换服务器…（`Ctrl+Shift+S`）——打开连接设置窗口，保存后主窗口立即重连
  - 重新加载（`Ctrl+R`）
  - 退出（`Ctrl+Q`）
- 支持网页内 `window.open` 弹出新窗口（预览/独立页面）与 HTML5 拖拽上传（`dragDropEnabled: false`）。
- 图标由 `web/public/icon.svg` 生成（Windows `.ico` / macOS `.icns` / 移动端资源）。

## 构建 Windows 安装包

前置：Node.js、Rust（MSVC 工具链）、WebView2 Runtime（Win11 自带）。

```powershell
cd client
npm install --registry=https://registry.npmmirror.com
npx tauri build
```

产物：

- 安装包：`client/src-tauri/target/release/bundle/nsis/社团空间_0.1.0_x64-setup.exe`
- 免安装可执行文件：`client/src-tauri/target/release/club-space-client.exe`

安装包当前为当前用户安装（`currentUser`，无需管理员权限），语言简体中文。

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
