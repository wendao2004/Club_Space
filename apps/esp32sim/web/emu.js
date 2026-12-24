// Page-side glue for the WebAssembly build. Active when the page is opened with `?wasm`; then
// window.EmuLink replaces the WebSocket transport in run.html, and a firmware panel is added.
// Firmware comes from the visitor's disk (file inputs) or from a manifest `wasm/fw/<name>.json`
// (`?wasm&fw=<name>`) listing files to fetch — for your own hosting; never publish blobs you
// may not redistribute (the Espressif mask ROM, third-party firmware).
(() => {
  const q = new URLSearchParams(location.search);
  // wasm mode: asked for explicitly, or the page is on a static host that cannot be the native emulator
  if (!q.has('wasm') && !/\.github\.io$/.test(location.hostname)) return;
  const worker = new Worker('wasm/worker.js', { type: 'module' });
  let onmessage = null, setStatus = () => {}, ready = false, started = false;
  // A manifest that cannot load keeps its message: the page may attach its status line after the
  // failure, and the module finishing its download must not replace it with "wasm loaded".
  let failure = '';
  const fail = (msg) => { failure = msg; setStatus(msg); };
  // A demo file a checkout lacks: name the script that fetches it. The Pages site should have them
  // all, so there a 404 is a deploy problem and gets no checkout advice.
  const checkout = !location.hostname.endsWith('github.io');
  const missing = (u, status) => `资源 ${u}：${status}` + (status !== 404 ? ''
    : !checkout ? ' — missing from this site'
    : /_rom\.elf$|^linux-esp32s3-native-full\.bin$/.test(u) ? ' — not in this checkout: run tools/fetch-demo-assets.sh'
    : /^local\/model_q4\.bin$/.test(u) ? ' — not in this checkout: run tools/fetch-pocket-tank.sh'
    : /^ESP32_GENERIC-.*\.bin$/.test(u) ? ' — not in this checkout: run tools/fetch-micropython.sh'
    : '');
  const KINDS = { rom: 0, bootloader: 1, ptable: 2, app: 3, elf: 4, flash: 5, script: 6, picture: 7 };
  const pending = new Map();
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.touchTrace) { window.recordTouchTrace?.(m.touchTrace); return; }
    if (m.text !== undefined) { onmessage && onmessage(m.text); return; }
    if (m.bin !== undefined) {
      try {
        if (m.frameTrace) window.recordTouchTrace?.(m.frameTrace);
        onmessage && onmessage(m.bin);
        if (m.frameTrace) window.recordTouchTrace?.({ stage: 'canvas-drawn', atMs: performance.timeOrigin + performance.now(), cycles: m.frameTrace.cycles });
      } finally { if (m.ack) worker.postMessage({ op: 'frame-ack' }); }
      return;
    }
    if (m.log !== undefined) { console.log(m.log); onmessage && onmessage(JSON.stringify({ t: 'emu', msg: m.log })); return; }
    if (m.ble !== undefined) { onmessage && onmessage(JSON.stringify({ t: 'emu', msg: '[ble] ' + m.ble })); return; }
    if (m.ready) { ready = true; setStatus(failure || 'WASM 已加载，请选择固件'); flush(); }
    if (m.created !== undefined) { const r = pending.get('created'); pending.delete('created'); r && r(m.created); }
    if (m.loaded !== undefined) { const r = pending.get('load' + m.loaded); pending.delete('load' + m.loaded); r && r(m.ok); }
    if (m.started !== undefined) { started = m.started; setStatus(started ? 'WebAssembly 运行中' : '启动失败：' + (m.error || '请查看控制台')); }
    if (m.stopped !== undefined) { started = false; setStatus('已停止，代码 ' + m.stopped); }
    if (m.netText) { onmessage && onmessage(JSON.stringify({ t: 'serial', src: 'node' + m.netText.node, data: m.netText.data })); }
    if (m.netStat) { onmessage && onmessage(JSON.stringify({ t: 'net', ...m.netStat })); }
    if (m.pace) { const el = document.getElementById('pace'); if (el) el.textContent = `${(m.pace.mips || 0).toFixed(1)} Minsn/s` + (m.pace.speed == null ? '' : m.pace.speed < 0.95 ? ` · ⚠ 实时速度的 ${Math.floor(m.pace.speed * 100)}%` : ' · 实时运行'); }
  };
  const queue = []; const flush = () => { while (ready && queue.length) worker.postMessage(...queue.shift()); };
  const post = (msg, transfer) => { queue.push([msg, transfer || []]); flush(); };
  const ask = (key, msg, transfer) => new Promise((res) => { pending.set(key, res); post(msg, transfer); });

  window.EmuLink = {
    connect(handler, status) {
      // the status line is in the header, behind the configuration dialog: mirror it into the dialog too
      onmessage = handler; setStatus = (s) => { status(s); const el = document.getElementById('fw_status'); if (el) el.textContent = s; }; if (failure) setStatus(failure);
      fetch('wasm/esp32sim.wasmfw').then((r) => { if (!r.ok) throw new Error('wasm/esp32sim.wasmfw: ' + r.status + (r.status === 404 ? ' — build it: tools/wasm-build.sh' : '')); return r.arrayBuffer(); })
        .then((buf) => worker.postMessage({ op: 'init', wasm: buf, frameAck: true, touchTrace: q.has('touchTrace') }, [buf]))
        .catch((e) => setStatus('无法加载 WASM：' + e.message));
      return { send: (d, timing) => { if (!started) return; if (typeof d === 'string') post({ op: 'text', data: d, touchTrace: timing }); else { const b = d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d; post({ op: 'bin', data: b }, [b]); } } };
    },
  };

  // Everything below touches the DOM; this script is loaded at the top of <body>, before the
  // header and main exist, so it waits for the document. EmuLink above is what run.html's
  // own script (at the end of <body>) needs, and that is defined synchronously.
  document.addEventListener('DOMContentLoaded', () => {
  // no firmware yet: no board to draw. The board announcement at boot switches the layout.
  document.body.classList.add('bare'); document.querySelector('h1').textContent = 'ESP32\u2011S3 模拟器';
  // ---- firmware panel
  const panel = document.createElement('section');
  panel.id = 'fwpanel';
  panel.innerHTML = `<style>
    #fwpanel{margin:12px 18px 0;padding:12px 16px;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:10px;font-size:13px}
    #fwpanel .row{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin:6px 0}
    #fwpanel label{display:inline-flex;gap:6px;align-items:center}
    #fwpanel select{max-width:250px;padding:3px 6px}
    #fwpanel .go{padding:6px 14px;font-weight:600}
    #fwpanel .note{color:#6b7280}</style>
    <div class="row"><b>WebAssembly 模拟器</b><span class="note">全部在此标签页内运行，不上传固件；固件来自平台文件系统或随项目内置的固件库</span><span id="pace" class="note"></span></div>
    <div class="row" id="fw_demos" style="display:none"><span>演示：</span></div>
    <div class="row">
      <label>开发板 <select id="fw_board"><option>waveshare-lcd4b</option><option>waveshare-amoled18-v2</option><option>waveshare-amoled175</option><option>stopwatch</option><option value="cardputer-adv">Cardputer ADV</option><option>atech14</option><option>waveshare-cam</option><option value="none">裸 ESP32-S3</option><option>esp32</option><option>wroom32</option><option>ttgo-tdisplay</option><option>cyd</option><option>ulanzi-tc001</option><option>ai-thinker-cam</option><option>esp32c3</option><option>esp32c6</option><option>waveshare-c6-lcd147</option><option>xiao-esp32c6</option><option>esp32p4</option><option>esp32p4-rev3</option><option>waveshare-p4-lcd35</option><option>esp32s31</option><option>mosaico</option></select></label>
      <label>Flash（MB） <input id="fw_flash" type="number" value="16" min="1" max="32" style="width:52px"></label>
      <label>PSRAM（MB） <input id="fw_psram" type="number" value="8" min="0" max="32" style="width:52px"></label>
      <label>WiFi <input id="fw_wifi" placeholder="ssid=…,psk=…; 多个 AP 用 ; 分隔" style="width:190px" title="虚拟接入点，格式 ssid=名称,psk=密码,chan=信道；多个用 ; 分隔"></label>
      <label>桩函数 <input id="fw_stubs" placeholder="esp_wifi_start=0" style="width:150px"></label>
      <label><input id="fw_appdirect" type="checkbox"> 跳过 ROM，直接启动应用</label>
    </div>
    <div class="row" id="fw_files">
      <label>ROM ELF <select id="fw_rom"></select></label>
      <label>bootloader <select id="fw_bootloader"></select></label>
      <label>分区表 <select id="fw_ptable"></select></label>
      <label>应用镜像 <select id="fw_app"></select></label>
      <label>应用 ELF（符号） <select id="fw_elf"></select></label>
      <label>脚本 <select id="fw_script"></select></label>
      <button class="go" id="fw_go">▶ 启动</button><span class="note" id="fw_status"></span>
    </div>
    <div class="row note" id="fw_fsnote">正在读取平台文件系统…</div>
    <div class="row note">下拉框中的文件来自平台文件管理器的共享/个人文件，以及随项目内置的固件库；不会打开本机文件选择器。再次启动会替换当前模拟器，已选文件保持不变。 <a href="https://github.com/mikroverk/esp32sim/blob/main/docs/quick-start.md" target="_blank">快速开始 ↗</a></div>`;
  document.body.insertBefore(panel, document.querySelector('main'));
  const $ = (id) => document.getElementById(id);
  // The memory the demos use for each board (the CLI's defaults: S3 8 / 2, P4 16 / 0, S31 2 / 0, the others 4 / 0);
  // picking a board sets them, the visitor can still change them. The S31's PSRAM is the board's (the
  // Mosaico's 16 MB in package), whatever the form says.
  const MEMORY = { 'waveshare-lcd4b': [16, 8], 'waveshare-amoled18-v2': [16, 8], 'waveshare-amoled175': [16, 8], 'waveshare-cam': [16, 8], stopwatch: [16, 8], 'cardputer-adv': [8, 0], atech14: [8, 2], none: [8, 2],
    esp32: [4, 0], wroom32: [4, 0], 'ttgo-tdisplay': [4, 0], cyd: [4, 0], 'ulanzi-tc001': [4, 0], 'ai-thinker-cam': [4, 0], esp32c3: [4, 0], esp32c6: [4, 0], 'waveshare-c6-lcd147': [4, 0], 'xiao-esp32c6': [4, 0],
    esp32p4: [16, 0], 'esp32p4-rev3': [16, 0], 'waveshare-p4-lcd35': [16, 32], esp32s31: [2, 0], mosaico: [16, 16] };
  $('fw_board').onchange = () => { const m = MEMORY[$('fw_board').value]; if (m) { $('fw_flash').value = m[0]; $('fw_psram').value = m[1]; } };
  // The mask ROM the site hosts for the chip a board name implies (the files tools/fetch-demo-assets.sh
  // puts in wasm/fw/): used when the visitor picks no ROM ELF of their own.
  const romFor = (board) => board === 'esp32c3' ? 'esp32c3_rev3_rom.elf' : board === 'esp32p4' ? 'esp32p4_rev0_rom.elf' : board === 'esp32p4-rev3' || board === 'waveshare-p4-lcd35' ? 'esp32p4_rev300_rom.elf'
    : /^(esp32s31|s31|mosaico|esp-mosaico)$/.test(board) ? 'esp32s31_rev0_rom.elf' : /c6/.test(board) ? 'esp32c6_rev0_rom.elf'
    : /^(esp32|esp32dev.*|wroom32|esp32-wroom-32|ttgo-tdisplay|tdisplay|cyd|esp32-2432s028|ulanzi-tc001|tc001|ai-thinker-cam|esp32cam)$/.test(board) ? 'esp32_rev300_rom.elf' : 'esp32s3_rev0_rom.elf';
  const FW_FIELDS = ['rom', 'bootloader', 'ptable', 'app', 'elf', 'script'];
  let builtinCatalog = null;
  const fsFiles = { shared: [], private: [] };
  const fsErrors = { shared: '', private: '' };

  function rebuildFwSelects() {
    for (const key of FW_FIELDS) {
      const sel = $('fw_' + key); if (!sel) continue;
      const prev = sel.value;
      sel.replaceChildren(new Option('— 不选择 —', ''));
      for (const [space, label] of [['shared', '共享文件'], ['private', '我的文件']]) {
        const list = fsFiles[space]; if (!list.length) continue;
        const g = document.createElement('optgroup'); g.label = `${label}（${list.length}）`;
        for (const f of list) g.appendChild(new Option(`${f.path}（${f.size ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : '0 KB'}）`, `fs:${space}:${f.id}`));
        sel.appendChild(g);
      }
      const builtin = builtinCatalog?.[key] || [];
      if (builtin.length) {
        const g = document.createElement('optgroup'); g.label = '内置固件（随项目提供）';
        for (const item of builtin) g.appendChild(new Option(item.label, 'builtin:' + item.path));
        sel.appendChild(g);
      }
      if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
    }
  }

  async function loadSpaceFiles(space) {
    const out = [];
    async function walk(parent, prefix) {
      const url = `/api/files?space=${space}${parent ? `&parent=${encodeURIComponent(parent)}` : ''}`;
      const r = await fetch(url, { headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      for (const e of data.entries || []) {
        const p = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.kind === 'folder') await walk(e.id, p);
        else out.push({ id: e.id, name: e.name, path: p, size: e.size || 0 });
      }
    }
    await walk(null, '');
    return out;
  }

  async function refreshProjectFiles() {
    const note = $('fw_fsnote');
    await Promise.all([
      loadSpaceFiles('shared').then((v) => { fsFiles.shared = v; fsErrors.shared = ''; }).catch((e) => { fsErrors.shared = e.message; }),
      loadSpaceFiles('private').then((v) => { fsFiles.private = v; fsErrors.private = ''; }).catch((e) => { fsErrors.private = e.message; }),
    ]);
    rebuildFwSelects();
    const total = fsFiles.shared.length + fsFiles.private.length;
    if (total) note.textContent = `已读取平台文件系统：共享文件 ${fsFiles.shared.length} 个，个人文件 ${fsFiles.private.length} 个；另含内置固件。`;
    else if (fsErrors.shared || fsErrors.private) note.textContent = '未登录或无法读取平台文件系统（共享/个人文件为空）；仍可直接使用随项目内置的固件。';
    else note.textContent = '平台文件系统中暂时没有文件，未上传固件时可直接使用随项目内置的固件。';
  }

  async function readSelectedBytes(value) {
    if (!value) return null;
    if (value.startsWith('builtin:')) {
      const path = value.slice(8);
      const r = await fetch(`wasm/fw/${path}`, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`内置固件 ${path} 下载失败（HTTP ${r.status}）`);
      return await r.arrayBuffer();
    }
    if (value.startsWith('fs:')) {
      const id = value.split(':')[2];
      const r = await fetch(`/api/files/${encodeURIComponent(id)}/download`);
      if (!r.ok) throw new Error(`平台文件下载失败（HTTP ${r.status}）`);
      return await r.arrayBuffer();
    }
    throw new Error('未知的文件来源');
  }

  fetch('wasm/fw/catalog.json', { cache: 'no-cache' }).then((r) => r.ok ? r.json() : null).then((c) => { if (c) { builtinCatalog = c; rebuildFwSelects(); } }).catch(() => {});
  refreshProjectFiles();

  // Preserve the value text so the Rust parser owns all return-value rules.
  function stubSpec(spec, symbols = {}) {
    const split = spec.indexOf('='), name = split < 0 ? spec : spec.slice(0, split);
    return (symbols[name] || name) + (split < 0 ? '' : spec.slice(split));
  }
  function replaceBoard(cfg) {
    // Release input against the old machine before the worker replaces it.
    window.dispatchEvent(new Event('esp32sim-board-replacing'));
    started = false;
    window.EmuLink.console = cfg.console || '';
  }

  async function boot(cfg, files) {
    // booting again replaces the running machine (the worker deletes it on `create`); the page keeps
    // its console and the dialog keeps its files
    setStatus(started ? '正在使用新固件重启…' : '正在加载固件…');
    let experiments;
    try { const { experimentsFromParams } = await import('./wasm/experiments.mjs'); experiments = experimentsFromParams(q, cfg.board); }
    catch (err) { setStatus(err.message); return; }
    replaceBoard(cfg);
    const ok = await ask('created', { op: 'create', board: cfg.board, smoothDisplay: cfg.smoothDisplay === true, imuMotion: cfg.imuMotion | 0, flash_mb: cfg.flash_mb, psram_mb: cfg.psram_mb, jit: q.get('jit') !== '0', experiments });
    if (!ok) { setStatus('无法创建模拟器：请检查开发板与内存大小（上限 32 MiB）'); return; }
    for (const [kind, data, at] of files) {
      // `c6:KIND` is the co-processor's image (the module's COPROC_KIND bit), as is a flash offset with bit 31 set
      const k = kind.startsWith('c6:') ? KINDS[kind.slice(3)] | 0x100 : KINDS[kind];
      const key = at !== undefined ? 'loadat' + at : 'load' + k;
      const good = await ask(key, at !== undefined ? { op: 'load', at, data } : { op: 'load', kind: k, data }, [data]);
      if (!good) { setStatus('加载失败：' + (at !== undefined ? 'flash@0x' + at.toString(16) : kind) + '（请查看控制台）'); return; }
    }
    for (const st of cfg.stubs || []) post({ op: 'stub', spec: stubSpec(st, cfg.symbols) });
    // one access point per line; with WiFi the station's frames go to the Network panel, as with --web
    if (cfg.wifi) post({ op: 'wifi', spec: cfg.wifi, netmon: true });
    if (cfg.wifiNearby) post({ op: 'wifi-nearby', spec: cfg.wifiNearby });
    // a manifest's `ble`: the virtual BLE controller, located by that ELF's symbols (web/webble drives its peer)
    if (cfg.ble) post({ op: 'ble-virtual', elf: cfg.ble }, [cfg.ble]);
    post({ op: 'start', appDirect: !!cfg.appDirect });
  }
  // A network manifest boots several motes on one medium (esp32sim_net_*): the same files go to
  // every node, each with its own MAC, position and power-on offset.
  async function bootNet(cfg, files, nodeFiles) {
    if (q.has('timing') || q.has('quantum')) { setStatus('网络模式不支持 timing/quantum 参数'); return; }
    setStatus('正在创建网络…');
    replaceBoard(cfg);
    const r = await ask('created', { op: 'net-create', nodes: cfg.nodes, board: cfg.board, flash_mb: cfg.flash_mb, slice_ns: cfg.slice_ns || 0 });
    if (!r) { setStatus('无法创建网络'); return; }
    for (let i = 0; i < cfg.nodes.length; i++) {
      // a node's own image of a kind replaces the shared one (a server next to a client)
      const own = (nodeFiles && nodeFiles[i]) || [];
      const mine = files.filter(([k]) => !own.some(([ok]) => ok === k)).concat(own);
      for (const [kind, data] of mine) {
        const copy = data.slice(0);   // each node keeps its own image: the buffer is transferred
        const good = await ask('load' + 'n' + i + ':' + KINDS[kind], { op: 'net-load', node: i, kind: KINDS[kind], data: copy }, [copy]);
        if (!good) { setStatus(`节点 ${i}：加载 ${kind} 失败`); return; }
      }
      for (const st of [].concat(cfg.nodes[i].stubs || cfg.stubs || [])) post({ op: 'net-stub', node: i, spec: stubSpec(st, cfg.nodes[i].symbols || cfg.symbols) });
    }
    post({ op: 'net-start' });
  }

  $('fw_go').onclick = async () => {
    const files = [];
    for (const k of FW_FIELDS) {
      const value = $('fw_' + k).value;
      if (!value) continue;
      setStatus(`正在读取 ${{ rom: 'ROM ELF', bootloader: 'bootloader', ptable: '分区表', app: '应用镜像', elf: '应用 ELF', script: '脚本' }[k] || k}…`);
      try { files.push([k, await readSelectedBytes(value)]); }
      catch (e) { setStatus('读取固件失败：' + e.message); return; }
    }
    if (!files.some((x) => x[0] === 'app')) { setStatus('请先选择应用镜像（app）'); return; }
    const board = $('fw_board').value;
    if (!$('fw_appdirect').checked && !files.some((x) => x[0] === 'rom')) {
      const u = romFor(board);
      setStatus(`正在获取内置 mask ROM（${u}）…`);
      const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }).catch(() => null);
      if (!r || !r.ok) { setStatus(`获取内置 ROM 失败（${u}）——请在上方选择 ROM ELF，或勾选“跳过 ROM，直接启动应用”`); return; }
      files.unshift(['rom', await r.arrayBuffer()]);
    }
    boot({ board, flash_mb: +$('fw_flash').value, psram_mb: +$('fw_psram').value, wifi: $('fw_wifi').value.split(';').map((x) => x.trim()).filter(Boolean).join('\n'), stubs: $('fw_stubs').value.split(/[ ,]+/).filter(Boolean), appDirect: $('fw_appdirect').checked }, files);
  };
  fetch('wasm/fw/demos.json', { cache: 'no-cache' }).then((r) => r.ok ? r.json() : []).then((demos) => {
    const row = $('fw_demos'); if (!demos.length) return; row.style.display = '';
    let parent = '';
    for (const d of demos) {
      const a = document.createElement('a'); const u = new URL(location.href); u.searchParams.set('wasm', ''); u.searchParams.set('fw', d.fw); a.href = u.toString(); a.textContent = d.title; a.title = d.note || ''; row.appendChild(a);
      // "…logged in for you" continues the entry above it: name the tab "Linux 6.11 on the ESP32-S3 — logged in for you"
      const name = d.title.startsWith('…') ? `${parent} — ${d.title.slice(1)}` : d.title;
      if (!d.title.startsWith('…')) parent = d.title;
      if (d.fw === q.get('fw')) { window.EmuLink.demoTitle = name; document.title = name + ' · esp32sim'; }
    }
  }).catch(() => {});
  // ---- manifest: ?wasm&fw=name → wasm/fw/name.json
  const fw = q.get('fw');
  if (fw) {
    (async () => {
      const man = await (await fetch(`wasm/fw/${fw}.json`, { cache: 'no-cache' })).json();   // manifests are tiny: always revalidate, so a removed demo disappears at once
      if (/^guides\/[\w-]+\.js$/.test(man.guide || '')) document.head.append(Object.assign(document.createElement('script'), { src: man.guide }));   // the demo's instructions
      const board = man.board || 'none';
      const flashMb = man.flash_mb || 8;
      const psramMb = man.psram_mb ?? (board === 'cardputer-adv' ? MEMORY[board][1] : 2);
      $('fw_board').value = board; $('fw_flash').value = flashMb; $('fw_psram').value = psramMb; $('fw_wifi').value = [].concat(man.wifi || []).join('; '); $('fw_stubs').value = (man.stubs || []).join(' '); window.EmuLink.terminal = !!man.terminal; window.EmuLink.lineHint = man.line_hint || ''; window.EmuLink.displayRotate = man.display_rotate; window.EmuLink.netmonOpen = !!man.netmon_open; if (man.line_hint) $('line').placeholder = man.line_hint;   // the page opens on the Terminal tab for a manifest that says so
      const files = [];
      for (const [kind, url] of Object.entries(man.files || {})) for (const u of [].concat(url)) { const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(u, r.status)); return; } files.push([kind, await r.arrayBuffer()]); }
      // flash_at: { "0x610000": "public/energydata.json" } — a data partition's contents
      for (const [off, u] of Object.entries(man.flash_at || {})) { const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(u, r.status)); return; } files.push(['flash', await r.arrayBuffer(), parseInt(off, 16)]); }
      // coproc: { files: {...}, flash_at: {...} } — the ESP32-C6 next to a P4 (board `esp32p4…+c6`)
      for (const [kind, u] of Object.entries((man.coproc || {}).files || {})) { const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(u, r.status)); return; } files.push(['c6:' + kind, await r.arrayBuffer()]); }
      for (const [off, u] of Object.entries((man.coproc || {}).flash_at || {})) { const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(u, r.status)); return; } files.push(['flash', await r.arrayBuffer(), (parseInt(off, 16) | 0x80000000) >>> 0]); }
      // `wifi`: an access point or a list of them; `wifi_nearby`: the networks around them (--wifi-nearby specs)
      const cfg = { board, flash_mb: flashMb, psram_mb: psramMb, console: man.console, wifi: [].concat(man.wifi || []).join('\n'), wifiNearby: [].concat(man.wifi_nearby || []).join('\n'), stubs: man.stubs || [], symbols: man.symbols || {}, appDirect: !!man.app_direct, nodes: man.nodes, slice_ns: man.slice_ns, imuMotion: man.imu_motion | 0 };
      if (man.ble) { const r = await fetch(`wasm/fw/${man.ble}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(man.ble, r.status)); return; } cfg.ble = await r.arrayBuffer(); }
      const nodeFiles = [];
      for (const node of man.nodes || []) { const own = []; for (const [kind, url] of Object.entries(node.files || {})) for (const u of [].concat(url)) { const r = await fetch(`wasm/fw/${u}`, { cache: 'no-cache' }); if (!r.ok) { fail(missing(u, r.status)); return; } own.push([kind, await r.arrayBuffer()]); } nodeFiles.push(own); }
      const wait = () => ready ? (man.nodes ? bootNet(cfg, files, nodeFiles) : boot(cfg, files)) : setTimeout(wait, 50);
      wait();
    })().catch((e) => fail('manifest: ' + e.message));
  }
  });
})();
