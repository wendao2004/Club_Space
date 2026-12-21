const DEFAULT_SERVER = 'https://wl-nas.tail41ea86.ts.net:8443/'
const LS_KEY = 'wl.client.server'
const isSettings = document.body.dataset.mode === 'settings'
const invoke = window.__TAURI__?.core?.invoke

const form = document.getElementById('server-form')
const input = document.getElementById('server-url')
const submit = document.getElementById('connect')
const statusEl = document.getElementById('status')
const noteEl = document.getElementById('note')
const presets = [...document.querySelectorAll('.preset')]

function setStatus(text, isError = false) {
  statusEl.textContent = text
  statusEl.classList.toggle('status--error', isError)
}

function normalizeServer(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw new Error('请输入服务器地址')
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error('地址格式不正确，例如 https://wl-nas.tail41ea86.ts.net:8443/')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('只支持 http:// 或 https:// 地址')
  }
  if (!url.hostname) throw new Error('缺少服务器主机名')
  if (url.username || url.password) throw new Error('服务器地址不能包含用户名或口令')
  url.hash = ''
  if (!url.pathname) url.pathname = '/'
  return url.toString()
}

function pickPreset() {
  const current = input.value.trim()
  for (const btn of presets) {
    btn.classList.toggle('preset--active', btn.dataset.preset === current)
  }
}

async function loadServer() {
  if (invoke) {
    try {
      return await invoke('load_server_url')
    } catch {
      // 非 Tauri 环境或旧版本时回落到 localStorage
    }
  }
  try {
    return localStorage.getItem(LS_KEY)
  } catch {
    return null
  }
}

async function saveServer(url) {
  if (invoke) {
    await invoke('save_server_url', { url })
    return
  }
  try {
    localStorage.setItem(LS_KEY, url)
  } catch {
    // 忽略不可用的 localStorage
  }
  window.location.replace(url)
}

async function boot() {
  document.title = isSettings ? '社团空间 · 连接设置' : '社团空间'
  if (isSettings) {
    noteEl.textContent = '修改后保存并重新连接主窗口；也可以在这里重新选择外网或局域网入口。'
    submit.textContent = '保存并重新连接'
  }
  const saved = await loadServer()
  if (isSettings) {
    input.value = saved || DEFAULT_SERVER
    pickPreset()
    input.focus()
    input.select()
    return
  }
  if (saved) {
    try {
      const normalized = normalizeServer(saved)
      setStatus('正在连接服务器…')
      window.location.replace(normalized)
      return
    } catch {
      // 损坏的配置回到选择页
    }
  }
  input.value = DEFAULT_SERVER
  pickPreset()
  input.focus()
  input.select()
}

for (const btn of presets) {
  btn.addEventListener('click', () => {
    input.value = btn.dataset.preset
    pickPreset()
    setStatus('')
    input.focus()
  })
}

input.addEventListener('input', () => {
  pickPreset()
  setStatus('')
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  let url
  try {
    url = normalizeServer(input.value)
  } catch (err) {
    setStatus(err instanceof Error ? err.message : '服务器地址不合法', true)
    return
  }
  input.value = url
  submit.disabled = true
  setStatus('正在保存并连接…')
  try {
    await saveServer(url)
  } catch (err) {
    submit.disabled = false
    setStatus(err instanceof Error ? err.message : String(err ?? '连接失败'), true)
  }
})

boot()
