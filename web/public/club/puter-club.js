/**
 * 宿主提供的 `window.puter` 兼容垫片 —— 所有移植应用共用这一份。
 *
 * 背景：HeyPuter/everything 里的办公类应用（documents / presentation / pdf /
 * spreadsheet / whiteboard / notes）都是「前端直连 Puter 云」的架构。它们把
 * 平台调用收在各自的封装层里（`lib/puter.js`、`cloud.js`、`storage.js` …），
 * 而那些封装层只读全局 `puter`。所以**不改上游一行 JS**，只要在 `main.js`
 * 之前放一个形状相同的对象，应用就以为自己在 Puter 上跑。
 *
 * 数据落到宿主自己的存储：`/api/<app>/*`（见 server/src/routes/app-storage.ts）。
 *
 * 用法（应用自己的 index.html，必须在 main.js 之前）：
 *
 *   <script src="/club/puter-club.js" data-app="documents"></script>
 *
 * 三个可选属性：
 *   data-app     应用名，决定接口前缀 /api/<app>。不给就取地址第一段。
 *   data-env     `app` 表示"我在桌面窗口里"，上游据此隐藏退出登录与外部面板。
 *   data-folder  应用自己的文件目录名，只有「另存为」用它（见 FOLDER）。
 *
 * 放在宿主的 `web/public/club/` 而不是各应用的目录里，有两个原因：
 *  1. 一份实现，五个消费者 —— 修一次 bug 全部生效，不会各自漂移；
 *  2. **许可边界**。移植进来的应用多是 AGPL-3.0-only，这个垫片是我们自己写的
 *     适配层，放在宿主侧（MIT）比塞进 AGPL 目录里更清楚。
 *
 * 刻意**不提供**的四块能力：
 *
 *   puter.ai / puter.hosting / puter.email / puter.workers
 *
 * 上游每一项都用 `typeof puter?.ai?.chat === 'function'` 这样的可选链探测
 * （见 documents 的 lib/puter.js 的 canUseAi / canHost），对象不存在时对应
 * 功能自动从界面消失，不会报错。这比"提供假实现"诚实：假 AI 会让人以为按钮能用。
 */
(() => {
  /** 应用名：优先取 script 标签上的 data-app，否则用路径第一段（/documents/ → documents）。 */
  const script = document.currentScript;
  const APP =
    script?.dataset?.app ||
    (location.pathname.split('/').filter(Boolean)[0] ?? '');
  if (!APP) {
    console.warn('[club] 无法确定应用名，puter 垫片未安装');
    return;
  }
  const API = `/api/${APP}`;

  /**
   * `data-env="app"` 让应用以为自己在**桌面窗口**里（Puter 的 env='app'）。
   *
   * 差别不在存储，而在账号界面：env='app' 时上游会认为"窗口由桌面托管、会话
   * 必然存在"，于是隐藏「退出登录」、把账号菜单降级成只读资料、并且让指向
   * puter.com 的「应用」面板按钮自己站开（那些面板是外网 iframe，内网打不开）。
   *
   * 默认 'web'：不是所有应用在 env='app' 下行为都更好（有的会去接管窗口关闭
   * 按钮），所以逐应用显式选择，而不是全局改。
   */
  const ENV = script?.dataset?.env === 'app' ? 'app' : 'web';

  /**
   * 应用自己的文件目录名，与上游 `lib/puter.js` 里的 FOLDER 常量一致
   * （pdf 是 `PDF Editor`，spreadsheet 是 `Spreadsheets`）。
   *
   * 只有「另存为」用它。垫片不能替应用决定目录名，所以由 script 标签传：
   *   <script src="/club/puter-club.js" data-app="pdf" data-folder="PDF Editor">
   * 不传就写根目录 —— 仍然可用，只是文件不在应用自己的列表里。
   */
  const FOLDER = String(script?.dataset?.folder ?? '').replace(/^\/+|\/+$/g, '');

  /** 去掉首尾斜杠：宿主只认相对路径。 */
  const norm = (p) => String(p ?? '').replace(/^\/+/, '').replace(/\/+$/, '');

  /** 路径逐段编码：文件名里有中文、空格、`#` 都要能过。 */
  const blobUrl = (path) =>
    `${API}/blob/${norm(path)
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/')}`;

  const notFound = (p) =>
    Object.assign(new Error(`${p} does not exist`), { code: 'subject_does_not_exist' });

  async function call(target, init = {}) {
    const res = await fetch(target, { credentials: 'same-origin', ...init });
    if (res.status === 404) throw notFound(target);
    if (res.status === 409) throw Object.assign(new Error('A file with that name already exists'), { code: 'file_exists' });
    if (res.status === 401) throw Object.assign(new Error('Not signed in'), { code: 'unauthorized' });
    if (res.status === 413) throw Object.assign(new Error('Storage limit reached'), { code: 'storage_limit_reached' });
    if (!res.ok) {
      let message = `${APP} api ${res.status}`;
      try {
        const body = await res.json();
        if (body?.error) message = String(body.error);
      } catch { /* 非 JSON 错误体就用状态码 */ }
      throw new Error(message);
    }
    return res;
  }

  /** 宿主的 Item 翻成 Puter 的 FSItem 形状（上游读 is_dir / path / size / modified）。 */
  const fsItem = (it) => ({
    name: it.name,
    path: it.path,
    size: it.size,
    modified: it.modified,
    is_dir: !!it.isDir,
    isDir: !!it.isDir,
  });

  /* ---------------------------------------------------------------- 投递文件 */

  /**
   * 宿主用 `?file=<应用内相对路径>` 告诉应用"打开这个文件"，可重复。
   *
   * 走的是上游本来就有的桌面投递契约（`ui.onItemsOpened` / `ui.onLaunchedWithItems`），
   * 所以**应用侧一行都不用改**：它注册回调，我们把 FSItem 喂进去，它自己
   * 打开标签页 / 进编辑视图。
   *
   * 两个时序细节：
   *   - 回调是在 `main.js` 里注册的，而本脚本先于它执行，所以先记下路径，
   *     等有人注册再投递（只投一次）；
   *   - 投递推迟一个宏任务，让注册方把 `booted` 之类的状态先摆好 ——
   *     上游对"还没 boot 就收到文件"有兜底（记成 launchedPath），但没必要
   *     每次都走那条兜底路径。
   */
  const LAUNCH_PATHS = new URLSearchParams(location.search).getAll('file').filter(Boolean);
  let launchHandler = null;
  let launchDelivered = false;

  /**
   * 把投递结果告诉宿主（那个 iframe 的父窗口）。
   *
   * 为什么需要回话：宿主不知道应用到底收没收到文件。看起来一模一样的两种
   * 情况 —— "应用不支持这个格式，静默留在首页" 和 "文件被打开了" —— 在窗口里
   * 都只是"应用界面"，用户只会说"没打开"。有了这条消息，宿主能在没送达时
   * 给出明确提示（换个应用打开），而不是让人对着首页发愣。
   */
  function reportLaunch(ok, detail) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'wl-launch', app: APP, ok, ...detail }, location.origin);
      }
    } catch {
      // 跨源（不该发生：宿主是同源 iframe）就算了，回话只是锦上添花
    }
  }

  async function deliverLaunch() {
    if (launchDelivered || !launchHandler || !LAUNCH_PATHS.length) return;
    launchDelivered = true;
    const items = [];
    for (const p of LAUNCH_PATHS) {
      try {
        const res = await call(`${API}/stat?path=${encodeURIComponent(norm(p))}`);
        items.push(fsItem(await res.json()));
      } catch {
        // 文件不存在（被删了、或者宿主给了个过期 id）：当作没投递，
        // 应用照常进首页。比弹一个"打不开"更不容易让人卡住。
      }
    }
    if (items.length) launchHandler(items);
    reportLaunch(items.length > 0, { count: items.length });
  }

  function subscribeLaunch(handler) {
    if (typeof handler !== 'function') return;
    launchHandler = handler;
    setTimeout(deliverLaunch, 0);
  }

  // 带 `?file=` 却始终没人注册回调 = 这个应用不认这份文件（上游没实现投递，
  // 或者启动路径上根本没走到注册那一行）。8 秒足够覆盖最慢的启动。
  if (LAUNCH_PATHS.length) {
    setTimeout(() => {
      if (!launchDelivered) reportLaunch(false, { reason: launchHandler ? 'stat-failed' : 'no-handler' });
    }, 8000);
  }

  /* ---------------------------------------------------------------- 会话 */
  let sessionPromise = null;
  function session() {
    sessionPromise ||= fetch('/api/bootstrap', {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    return sessionPromise;
  }

  window.puter = {
    env: ENV,
    appID: `club-${APP}`,
    /** 启动参数。上游读法是 `(puter && puter.args) || {}`，没有就当空。 */
    args: {},

    auth: {
      /**
       * 会话是同源 cookie，由 `/api/bootstrap` 回答。
       *
       * 必须是 async：上游写的是 `await Promise.resolve(puter.auth.isSignedIn())`，
       * 返回 Promise 它会等；返回一个"还没拿到会话时先报 false"的同步值，
       * 首屏就会闪一下登录页。
       */
      async isSignedIn() {
        const info = await session();
        return !!info?.user;
      },
      async signIn() {
        // 没有可以弹的登录窗：会话由宿主管理，过期了要回桌面重新登录。
        throw Object.assign(new Error('请回社团空间主界面重新登录'), { code: 'unauthorized' });
      },
      signOut() { /* 会话属于宿主，应用无权注销 */ },
      async getUser() {
        const info = await session();
        return info?.user ?? null;
      },
      async getProfilePicture() { return null; },
    },

    kv: {
      async get(key) {
        try {
          const res = await call(`${API}/kv/${encodeURIComponent(key)}`);
          return (await res.json())?.value ?? null;
        } catch {
          // 设置是锦上添花，读不到就当没有 —— 与上游对 kv 失败的处理一致。
          return null;
        }
      },
      async set(key, value) {
        await call(`${API}/kv/${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value }),
        });
        return true;
      },
      async del(key) {
        try {
          await call(`${API}/kv/${encodeURIComponent(key)}`, { method: 'DELETE' });
        } catch { /* 删一个不存在的设置不算失败 */ }
        return true;
      },

      /**
       * 列出键（或键值对）。Puter 的 `kv.list(pattern, returnValues)`。
       *
       * 通配符只支持 `*`（contacts 的 `contact:*`、calendar 的
       * `cal:mail:inv:*` 都是这个形状）；服务端把整棵 kv 目录一次端回来，
       * 过滤在这里做 —— 个人规模（几百条）不值得在服务端做 glob。
       *
       * `returnValues` 为真时返回 `[{ key, value }]`，否则返回键名数组；
       * 与 Puter 一致。值为 null 的条目（旧版 del 的残留）一律隐藏。
       */
      async list(pattern = '*', returnValues = false) {
        let items = [];
        try {
          const res = await call(`${API}/kv`);
          items = (await res.json())?.items ?? [];
        } catch {
          return returnValues ? [] : [];
        }
        const re = new RegExp(`^${String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
        const hits = items.filter((it) => re.test(it.key) && it.value !== null && it.value !== undefined);
        return returnValues ? hits.map((it) => ({ key: it.key, value: it.value })) : hits.map((it) => it.key);
      },
    },

    fs: {
      async mkdir(path) {
        // 宿主写文件时自动建父目录，这里只需要回答"这个目录在不在"。
        const p = norm(path);
        try {
          const res = await call(`${API}/stat?path=${encodeURIComponent(p)}`);
          return fsItem(await res.json());
        } catch {
          return { name: p.split('/').pop(), path: p, size: 0, modified: Date.now(), is_dir: true, isDir: true };
        }
      },

      async readdir(path) {
        const p = norm(path);
        const res = await call(`${API}/list?path=${encodeURIComponent(p)}`);
        const body = await res.json();
        return (body.items || []).map(fsItem);
      },

      async read(path) {
        const res = await call(blobUrl(path));
        const blob = await res.blob();
        // 宿主统一按 application/octet-stream 存，类型按扩展名还原：引擎按扩展名
        // 判断格式，但 <img>/<embed> 预览要看 MIME。
        const type = mimeFor(path);
        return type && type !== blob.type ? new Blob([blob], { type }) : blob;
      },

      async write(path, data, opts = {}) {
        const blob = data instanceof Blob ? data : new Blob([data ?? '']);
        const query = new URLSearchParams();
        if (opts.dedupeName) query.set('dedupe', '1');
        else if (opts.overwrite === false) query.set('overwrite', '0');
        const qs = query.toString();
        const res = await call(`${blobUrl(path)}${qs ? `?${qs}` : ''}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: blob,
        });
        return fsItem(await res.json());
      },

      async delete(path, { recursive = false } = {}) {
        // 宿主一律递归删：它同时承担"删目录"和"删一个文件"，对文件无差别。
        void recursive;
        await call(blobUrl(path), { method: 'DELETE' });
      },

      async rename(path, newName) {
        const res = await call(`${API}/rename`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ from: norm(path), name: newName }),
        });
        return fsItem(await res.json());
      },

      async stat(path) {
        // 按 id 查（{ uid }）在这套存储里没有对应物：上游据此判断"文件被改名了
        // 要不要跟过去"，抛 notFound 会让它退回按路径判断的老路，行为正确。
        if (path && typeof path === 'object') throw notFound(path.uid);
        const p = norm(path);
        const res = await call(`${API}/stat?path=${encodeURIComponent(p)}`);
        return fsItem(await res.json());
      },

      /**
       * 带时效的签名地址，Puter 用它给 `<img>` / `<video>` 直接取文件。
       * 这里同源直读，不需要签名，也就没有过期时间 —— 参数收下但不用。
       */
      async getReadURL(path) {
        return blobUrl(path);
      },
    },

    ui: {
      setWindowTitle(title) {
        document.title = title || APP;
      },
      /** 关闭按钮：iframe 里没有桌面回调，交给宿主（用户点窗口的 ×）。 */
      onWindowClose() {},
      /** 桌面把文件拖到图标上打开时的投递入口，见上面的 deliverLaunch。 */
      onItemsOpened(handler) {
        subscribeLaunch(handler);
      },
      onLaunchedWithItems(handler) {
        subscribeLaunch(handler);
      },
      showFeedbackDialog() {},

      /**
       * 应用间互调（calendar ↔ contacts ↔ tasks 的"服务协议"）。
       *
       * 上游在 `p.env === 'app'` 且这些方法存在时才走互调；全部给无害桩后，
       * 应用老老实实跑成独立应用，互调那条路永远不开 —— 正是内网想要的行为。
       * parentApp 必须能被安全调用：calendar 把它包在 try/catch 里，返回 null
       * 就是"没人启动我"。
       */
      launchApp() {
        return null;
      },
      parentApp() {
        return null;
      },
      /** 桌面窗口的显示控制：宿主里没有对应概念，窗口归用户管。 */
      showWindow() {},
      hideWindow() {},
      /** 画中画只在 `env === 'app'` 下才会被上游探测，这里给空桩只是保险。 */
      requestPictureInPicture() {},
      exitPictureInPicture() {},

      /**
       * 「从本机打开」——上游用它把用户电脑里的文件读进来。
       *
       * Puter 的这个对话框返回的是**云端** FSItem，调用方拿到 `item.path` 后
       * 会再调 `fs.read(path)` 读一遍。所以这里不能直接返回浏览器的 File：
       * 先把它传进应用自己的存储，再返回那条记录，读回路径才对得上。
       *
       * 落点选 `_imports/`：应用自己的库只列它自己的目录（`PDF Editor/`、
       * `Spreadsheets/`），导入的中间文件不该混进去。用户真正保存时会写进
       * 正规目录，`_imports/` 只是兜底（应用没保存就崩了，文件还在）。
       *
       * 取消时**返回 null 而不是抛错**：两个上游调用方都是 `if (!item) return`
       * 的写法，抛错会被当成故障弹提示。
       */
      async showOpenFilePicker({ accept = '', multiple = false } = {}) {
        const files = await pickLocalFiles(accept, multiple);
        if (!files.length) return null;
        const items = [];
        for (const file of files) {
          const path = `_imports/${Date.now()}-${file.name}`;
          const res = await call(blobUrl(path), {
            method: 'PUT',
            headers: { 'content-type': 'application/octet-stream' },
            body: file,
          });
          items.push(fsItem(await res.json()));
        }
        return multiple ? items : items[0];
      },

      /**
       * 「另存为」——上游用来把导出结果交给用户。
       *
       * 两件事一起做：
       *  1. 写进应用自己的目录（`data-<app>` 给的 FOLDER），这样它立刻出现在
       *     应用的文件列表里，返回的 path 也就是"这份文件现在在哪"；
       *  2. 同时触发一次浏览器下载 —— 内网用户没有别的办法把文件拿出系统。
       */
      async showSaveFilePicker(blob, suggestedName) {
        const name = String(suggestedName || 'untitled');
        const path = FOLDER ? `${FOLDER}/${name}` : name;
        const res = await call(`${blobUrl(path)}?dedupe=1`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: blob,
        });
        const item = fsItem(await res.json());
        download(blob, item.name);
        return item;
      },
    },

    exit() {
      console.info(`[${APP}] exit`);
    },
  };

  /**
   * 用浏览器原生的 `<input type=file>` 代替 Puter 的云盘对话框。
   *
   * 用 DOM 而不是 `showOpenFilePicker()` API：后者只在 Chromium 的安全上下文
   * 里可用，而这里多半是内网 IP 上的 http，不算安全上下文。input 到处都能跑。
   *
   * 用户取消时 `change` 不会触发，靠 `window` 的 `focus` 兜底 —— 对话框关掉
   * 后焦点会回到窗口，这时再等一小会儿看有没有选到文件。
   */
  function pickLocalFiles(accept, multiple) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (accept) input.accept = accept;
      input.multiple = !!multiple;
      input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px';
      document.body.appendChild(input);

      let settled = false;
      const done = (files) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('focus', onFocus);
        input.remove();
        resolve(files);
      };
      function onFocus() {
        // 焦点回来时 change 可能还没派发，给一个宏任务让它先跑。
        setTimeout(() => done([]), 300);
      }
      input.addEventListener('change', () => done(Array.from(input.files ?? [])));
      input.addEventListener('cancel', () => done([]));
      window.addEventListener('focus', onFocus);
      input.click();
    });
  }

  /** 把 Blob 交给浏览器下载。不用 `puter.ui` 那套，纯粹是拿文件出门用。 */
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name || 'download';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // 立刻 revoke 会让部分浏览器（Safari）来不及取数据，留一拍。
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  /** 扩展名 → MIME。只覆盖这些应用会写的那几种，认不出来就交给浏览器嗅探。 */
  function mimeFor(path) {
    const ext = String(path).toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
    return (
      {
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.pdf': 'application/pdf',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
        '.json': 'application/json',
      }[ext] ?? ''
    );
  }

  /**
   * 预热一次会话请求。
   *
   * 应用启动时必然要问一次登录状态，那时会打 `/api/bootstrap`；这里提前发出去，
   * 首屏少等一个 RTT。`session()` 有缓存，后面那次不会重复请求。
   */
  session();
})();
