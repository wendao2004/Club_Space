const tauri = window.__TAURI__
const invoke = tauri?.core?.invoke
const listen = tauri?.event?.listen

const currentEl = document.getElementById('current-version')
const noteEl = document.getElementById('update-note')
const notesEl = document.getElementById('update-notes')
const progressWrap = document.getElementById('update-progress')
const progressBar = document.getElementById('progress-bar')
const progressText = document.getElementById('progress-text')
const primaryBtn = document.getElementById('update-primary')
const secondaryBtn = document.getElementById('update-secondary')
const statusEl = document.getElementById('update-status')

let phase = 'checking' // checking | available | latest | installing | error
let installing = false

function setStatus(text, isError = false) {
  statusEl.textContent = text
  statusEl.classList.toggle('status--error', isError)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GB'
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MB'
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB'
  return Math.round(bytes) + ' B'
}

function showProgress(percent, text) {
  progressWrap.hidden = false
  const pct = Math.max(0, Math.min(100, percent ?? 0))
  progressBar.style.width = pct + '%'
  progressText.textContent = text ?? `已下载 ${pct}%`
}

function resetProgress() {
  progressWrap.hidden = true
  progressBar.style.width = '0%'
  progressText.textContent = ''
}

async function checkForUpdate() {
  phase = 'checking'
  installing = false
  primaryBtn.disabled = true
  primaryBtn.textContent = '检查中…'
  secondaryBtn.textContent = '关闭'
  notesEl.hidden = true
  resetProgress()
  setStatus('')
  noteEl.textContent = '正在检查更新…'

  if (!invoke) {
    noteEl.textContent = '当前不在桌面客户端中，无法检查更新。'
    primaryBtn.textContent = '重试'
    primaryBtn.disabled = false
    return
  }

  try {
    const info = await invoke('check_update')
    currentEl.textContent = 'v' + (info.currentVersion || '?')
    if (info.available) {
      phase = 'available'
      noteEl.textContent = `发现新版本 v${info.version}（当前 v${info.currentVersion}）`
      notesEl.textContent = info.notes || '这个版本没有附加更新说明。'
      notesEl.hidden = false
      primaryBtn.textContent = '立即更新'
      primaryBtn.disabled = false
      secondaryBtn.textContent = '稍后'
      setStatus('点击「立即更新」后会自动下载、安装并重启客户端。')
    } else {
      phase = 'latest'
      noteEl.textContent = `当前已经是最新版本（v${info.currentVersion}）`
      primaryBtn.textContent = '重新检查'
      primaryBtn.disabled = false
      secondaryBtn.textContent = '关闭'
      setStatus('')
    }
  } catch (err) {
    phase = 'error'
    noteEl.textContent = '检查更新失败'
    setStatus(err instanceof Error ? err.message : String(err ?? '未知错误'), true)
    primaryBtn.textContent = '重试'
    primaryBtn.disabled = false
  }
}

async function startInstall() {
  if (installing) return
  installing = true
  phase = 'installing'
  primaryBtn.disabled = true
  primaryBtn.textContent = '更新中…'
  secondaryBtn.disabled = true
  resetProgress()
  showProgress(0, '正在准备更新…')
  setStatus('正在下载更新包，请保持网络连接。')

  try {
    await invoke('install_update')
  } catch (err) {
    // Windows 安装器启动后客户端进程会退出；如果还能收到错误，说明没有走到安装。
    installing = false
    phase = 'error'
    primaryBtn.disabled = false
    primaryBtn.textContent = '重试'
    secondaryBtn.disabled = false
    setStatus(err instanceof Error ? err.message : String(err ?? '更新失败'), true)
  }
}

if (listen) {
  listen('update-progress', (event) => {
    const data = event.payload || {}
    if (!installing) return
    const percent = typeof data.percent === 'number' ? data.percent : null
    if (data.stage === 'installing') {
      showProgress(100, '下载完成，正在安装更新并重启客户端…')
      setStatus('安装程序即将启动，客户端会自动重启。')
    } else {
      const total = typeof data.total === 'number' && data.total > 0 ? data.total : null
      const downloaded = Number(data.downloaded ?? 0)
      const text = total
        ? `正在下载更新包… ${percent ?? 0}%（${formatBytes(downloaded)} / ${formatBytes(total)}）`
        : `正在下载更新包… ${formatBytes(downloaded)}`
      showProgress(percent ?? 0, text)
    }
  }).catch(() => undefined)

  listen('update-error', (event) => {
    if (!installing) return
    installing = false
    phase = 'error'
    primaryBtn.disabled = false
    primaryBtn.textContent = '重试'
    secondaryBtn.disabled = false
    setStatus(String(event.payload ?? '更新失败'), true)
  }).catch(() => undefined)
}

primaryBtn.addEventListener('click', () => {
  if (phase === 'available') void startInstall()
  else void checkForUpdate()
})

secondaryBtn.addEventListener('click', async () => {
  if (installing) return
  if (invoke) {
    try {
      await invoke('close_update_window')
      return
    } catch {
      // fallback
    }
  }
  window.close()
})

void checkForUpdate()
