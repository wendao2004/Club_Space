# esp32sim（浏览器内 ESP32 模拟器）

上游：[mikroverk/esp32sim](https://github.com/mikroverk/esp32sim) · MIT · 集成版本 **0.5.0**（commit `8c40715c6dab566327b8f96c13f387eb8a11d57c`）。

把 ESP32 / ESP32-S3 / C3 / C6 / P4 / S31 的真实固件（mask ROM → bootloader → 应用）跑在浏览器 Web Worker 里的 WebAssembly 模拟器。无需服务端进程，所有固件文件只在浏览器内读取，不上传服务器。

## 接入方式

- `web/` 是上游 `web/` 的静态快照，额外补齐了运行时需要的资源（见下表）。
- 为避免浏览器下载管理器（如 IDM）拦截 `.bin` / `.wasm` 请求（返回 204 或挂起），随包固件从 `.bin` 重命名为 `.fwb`，WASM 从 `esp32sim.wasm` 重命名为 `esp32sim.wasmfw`，并同步更新 `web/wasm/fw/*.json` 与 `web/emu.js` 引用；手动选择固件不受影响。
- 生产 Caddy 的 CSP 禁止内联脚本（`script-src 'self' 'wasm-unsafe-eval'`），上游 `run.html` / `index.html` / `webble/index.html` 的内联 `<script>` 与 `onclick` 已全部外置为同源 `.js` 文件（`run-inline-*.js`、`index-inline-*.js`、`webble/index-inline-*.js`）。
- 界面汉化：`zh-cn.js` 为宿主同款运行期翻译引擎（副本），`zh-cn-esp32sim.js` 为 esp32sim 词表；`emu.js` / `workbench.js` / `gpiotrace.js` / `netmon.js` 的动态状态与表单文案已直接汉化，23 个演示标题/说明在 `demos.json` 中为中文。
- 固件选择：配置面板不再使用本机 `<input type=file>`，改为 6 个下拉框（ROM ELF / bootloader / 分区表 / 应用镜像 / 应用 ELF / 脚本）。选项来自平台文件管理器文件（递归读取 `/api/files?space=shared|private`，下载走 `/api/files/:id/download`）以及 `wasm/fw/catalog.json` 内置固件库；不登录时仍可用内置演示固件。
- `build.mjs` 把它原样复制到 `server/public/apps/esp32sim/`，由服务端按 `/esp32sim/` 前缀托管（`server/src/config.ts` 的 `STATIC_APPS`）。
- 宿主窗口：`web/src/apps/Esp32SimApp.vue`，同源 iframe 打开 `/esp32sim/run.html?wasm`。
- 应用入口：桌面/开始菜单「ESP32 模拟器」，应用 id `esp32sim`。

## 运行时资源与校验和

以下资源不在上游 git 树里：Mask ROM 与 xterm.js 从上游官方资源下载并校验，WASM 从上游源码本地构建。

| 文件 | 来源 | SHA-256 |
| --- | --- | --- |
| `web/wasm/esp32sim.wasmfw` | 由上游 commit `8c40715` 的 `esp32sim-wasm` crate 用 `cargo build --release --target wasm32-unknown-unknown -p esp32sim-wasm` 本地构建（5.5 MB） | `9208c18b6894d89b96407e455d6201790e6211a0b12feec2905b9613dc2fc145` |
| `web/wasm/fw/*_rom.elf`（8 个芯片） | espressif/esp-rom-elfs 20260528（Apache-2.0） | 见上游 `tools/fetch-rom-elfs.sh`，逐个校验通过 |
| `web/vendor/xterm/xterm.js` / `xterm.css` / `LICENSE` | xterm.js 5.5.0（MIT） | 与上游 `tools/fetch-web-vendor.sh` 一致 |

Mask ROM 的 8 个文件哈希（与上游 `tools/fetch-rom-elfs.sh` 相同）：

```
920b70635440517866aab2230964a570d2cf2b676658d93c52fbac108c1cca31  esp32_rev300_rom.elf
c0ce0f338d1de1bdc6efbef1591779a2a42c1ab7d759d3c6ae8ae63a7dd34cfd  esp32s3_rev0_rom.elf
19ac22e08707df926fb0cf4c54795d4067b983fae8635f396ded173a6d78fc3c  esp32c3_rev3_rom.elf
49693d745eb4b4e6e6c77be4f5213765d545d8c7a1d9742a8a619bf596c4e27a  esp32c5_rev100_rom.elf
788e1d38724aeb8fd974fa10c4a7b089c02627d35342ce84b9e0b12b239f3551  esp32c6_rev0_rom.elf
948f2c7d108d04a9c3a982f9c1c498fb17f2c4a68abc51f87782592034d7ce44  esp32p4_rev0_rom.elf
90e723f71fe4701adee7e40bfab6971d8ecf5e356f4d5a81e77743248abc3a97  esp32p4_rev300_rom.elf
a52ad7513deb656a910a5740125f1cce2c7941f11ce57213b7b43aea93d5ab87  esp32s31_rev0_rom.elf
```

## 演示与固件

`web/wasm/fw/demos.json` 已恢复并汉化为全部 **23 个演示**，所需固件/模型全部随包下载并校验：

- 8 个芯片的 mask ROM ELF（espressif/esp-rom-elfs Apache-2.0）
- xterm.js 5.5.0（MIT，`web/vendor/xterm/`）
- 随上游仓库提交的示例固件（`web/wasm/fw/public/`，含各自 NOTICE）
- 额外外部固件（均已下载到仓库并校验哈希）：
  - `ESP32_GENERIC-20260824-v1.29.0.fwb`（MicroPython v1.29.0，MIT，micropython.org）
  - `linux-esp32s3-native-full.fwb`（Linux-on-esp32-S3 0.7，GPL-3.0，`svermigo/Linux-on-esp32-S3` commit `9a543fb` 的 `images/linux-esp32s3-native-full.bin`）
  - `local/model_q4.fwb`（pocket-tank 模型，MIT，`mediacutlet/pocket-tank` commit `5cc33b1` 的 `model/out/model_q4.bin`）
  - `public/p4-hosted-*.fwb`、`public/c6-hosted-*.fwb`、`public/p4-scintilla-lcd35*.fwb`（`mikroverk/esp32sim-firmware` commit `cb50c062` 的 `p4/`，哈希与上游 `tools/fetch-p4-firmware.sh` 一致）

所有 `.bin` 因 IDM 拦截改名为 `.fwb` 并同步更新清单引用；演示可通过页面下拉/链接一键启动，也可在配置面板手动选择。Linux 镜像为 GPL-3.0，源码与版权声明见上游 `svermigo/Linux-on-esp32-S3`；其余第三方许可见 `web/wasm/fw/public/*-NOTICE*.txt`。

## 许可

- esp32sim 本体：MIT，见 `LICENSE`。
- xterm.js：MIT，见 `web/vendor/xterm/LICENSE`。
- Mask ROM ELF：Apache-2.0（espressif/esp-rom-elfs）。
- 各演示固件/第三方组件许可见 `web/wasm/fw/public/*-NOTICE*.txt` 与上游 `docs`。
