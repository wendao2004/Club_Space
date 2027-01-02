# Ohmwork（交互式电子电路学堂）

上游：[linjiejim/ohmwork](https://github.com/linjiejim/ohmwork) · **MIT** · 集成版本 commit `e0c4e432713b6b37bc264dd6bccaef478af72651`（2026-12-25）。

用可以动手拨弄的仿真、动画和立体视图学电子电路的静态课程站：5 个阶段、14 章、64 节课（电的基础 → 半导体/模拟 → 数字/单片机/传感器/电机 → 射频/原理图/PCB → Arduino Uno、Raspberry Pi Pico、ESP32-DevKitC 拆板），另带 12 个计算器、符号速查、术语表，以及可调用 DeepSeek 的 AI 助教与「电路台」。本项目把它作为独立静态应用托管在 `/ohmwork/`，桌面壳通过同源 iframe 打开。

## 目录

- `web/`：**预构建静态产物**（上游 `npm run build` 的 `dist/`，已按 `/ohmwork/` 前缀构建，重写规则见下），`build.mjs` 把它复制到 `server/public/apps/ohmwork/`。Docker 构建不会重新安装 React/Vite 依赖。
- `upstream.patch`：相对上游 commit `e0c4e43` 的全部源码改动（3 个文件 + 1 个新文件），重新构建时按它打补丁。
- `build.mjs` / `package.json`：按项目移植应用约定输出到 `server/public/apps/ohmwork/`；纯复制，无任何依赖。
- `LICENSE`：上游 MIT 许可原文。

## 与上游相比的改动（即 `upstream.patch`）

1. **托管前缀 `/ohmwork/`**：`vite.config.ts` 增加 `base: "/ohmwork/"`。资源 URL、每页预加载的 modulepreload、助教按需读取的课文原文（`dist/lesson-source/`）全部跟着 base 走。
2. **路由 basename**：`src/main.tsx` 的 `BrowserRouter` 传入 `basename = BASE_URL`（即 `/ohmwork`），所有 `Link` / `navigate` / `useHref` 自动带前缀；英文版 `/ohmwork/en/...` 不受影响。
3. **去掉内联脚本，满足宿主严格 CSP**：`index.html` 里防止主题闪烁的那段内联 `<script>` 外置为 `public/theme-init.js`（普通同步脚本，构建后为 `/ohmwork/theme-init.js`）。生产 CSP 的 `script-src` 保持 `'self' 'wasm-unsafe-eval'`，**不**为本站开 `'unsafe-inline'`。

除此之外上游 JS 未改：弹层、路由、MDX 课程与交互组件、three.js 立体场景全部原样。

## 运行边界

- **纯静态、无自有后端**：不注册 `/api/ohmwork/*`，学习进度、主题、助教 key 都在浏览器本地（`localStorage`），登录与跨设备同步（上游可选的账号中心 `VITE_ACCOUNT_BASE`）**未开启**，构建里也没有 Cloudflare 统计脚本。
- **AI 助教**：由读者在设置里填自己的 DeepSeek API key，key 加密存在浏览器里，请求从浏览器**直连** `https://api.deepseek.com`，不经过本站；没有 key 时助教入口不可用，其余功能不受影响。为此 `deploy/Caddyfile` 给 `/ohmwork/*` 单独放开了 `connect-src` 里的 `https://api.deepseek.com`（与 `/bento/` 的例外同一种写法），其余指令与全站一致。内网无公网出口时助教自然不可用。
- **上游 SEO 信息保留**：产物里每页的 `canonical` / `og:*` 仍指向上游站点 `https://ohmwork.linjiejim.com`（上游 `src/site/site.config.ts` 的 `origin`），只是元数据，不影响本站访问。
- **外链**：课程正文里的器件手册链接等指向厂商网站，内网打不开，按普通链接处理。

## 测试

`scripts/ohmwork-test.mjs`（HTTP/静态层）检查：`/ohmwork` 重定向、首页与深层课程页可访问、资源全部带 `/ohmwork/` 前缀、无外网脚本/样式引用、无内联脚本与内联事件属性、课文原文（助教用）可取、不注册 `/api/ohmwork/*`、Caddyfile 的 `/ohmwork/*` 例外只放开 DeepSeek。

## 重新构建（需要网络与足够内存）

```bash
# 1. 取上游源码并打补丁
git clone https://github.com/linjiejim/ohmwork.git /tmp/ohmwork
cd /tmp/ohmwork && git checkout e0c4e432713b6b37bc264dd6bccaef478af72651
git apply /path/to/apps/ohmwork/upstream.patch

# 2. 安装依赖（jim-learn 0.6.0 来自 GitHub release；release 下载不通时可从源码 tag v0.6.0 构建：
#    npm install && npm run build && npm pack，再把 package.json 里的 jim-learn 换成该 tgz 的 file: 路径）
npm install

# 3. 构建并把产物覆盖到 web/
npm run build
rm -rf /path/to/apps/ohmwork/web && cp -r dist /path/to/apps/ohmwork/web

# 4. 回到仓库根构建并验证
node apps/ohmwork/build.mjs
```

## 许可

Ohmwork 采用 **MIT**（见 `LICENSE`）。拆板子课程里改绘自厂家设计文件的部分沿用原许可，写在各课末尾的「图从哪来」；课程中引用的第三方链接与资料归各自权利人。
