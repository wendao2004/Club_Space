/**
 * WebLearning 平台同步与本地存储隔离（TypeWords 集成层）。
 *
 * - 浏览器本地 IndexedDB（idb-keyval 默认 keyval-store）与 localStorage 按当前登录用户隔离，
 *   避免同一台设备切换账号时看到上一个用户的背单词进度。
 * - 登录状态下通过同源 /api/typewords/sync 按用户增量同步 dict/setting/练习缓存，
 *   取代上游默认的 Supabase（无鉴权、全站共享）同步。
 * - 未登录（例如直接打开静态地址）仍可使用本地数据，不会发同步请求。
 */

let userPromise: Promise<{ id: string } | null> | null = null

export function getClubUser(): Promise<{ id: string } | null> {
  if (!userPromise) {
    userPromise = (async () => {
      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        if (!res.ok) return null
        const data = (await res.json()) as { user?: { id?: unknown } }
        const id = data?.user?.id
        return typeof id === 'string' && id ? { id } : null
      } catch {
        return null
      }
    })()
  }
  return userPromise
}

export async function clubSyncAvailable(): Promise<boolean> {
  return (await getClubUser()) !== null
}

export type ClubSyncRow = {
  type: string
  data?: unknown
  data_version?: number | null
  updated_at?: string
}

/** 按当前用户隔离 localStorage：在 iframe 自己的 Window realm 内重写 Storage 原型，不影响宿主页面。 */
function installLocalStorageScope(scope: string): void {
  if (typeof localStorage === 'undefined' || (window as any).__clubStoragePatched) return
  const prefix = `tw:${scope}:`
  const proto = Storage.prototype
  const origGet = proto.getItem
  const origSet = proto.setItem
  const origRemove = proto.removeItem
  const scopedKey = (key: string) => (key.startsWith('tw:') ? key : prefix + key)
  proto.getItem = function (key: string) {
    return origGet.call(this, scopedKey(key))
  }
  proto.setItem = function (key: string, value: string) {
    return origSet.call(this, scopedKey(key), value)
  }
  proto.removeItem = function (key: string) {
    return origRemove.call(this, scopedKey(key))
  }
  ;(window as any).__clubStoragePatched = true
}

/** 在应用初始化前确定当前用户并隔离本地存储（IndexedDB keyval-store + localStorage）。 */
export async function installClubScope(): Promise<void> {
  const user = await getClubUser()
  const scope = user ? `u-${user.id}` : 'anon'
  installLocalStorageScope(scope)
  if (typeof indexedDB !== 'undefined' && !(window as any).__clubIdbPatched) {
    const origOpen = indexedDB.open.bind(indexedDB)
    const dbName = `typewords-keyval-${scope}`
    indexedDB.open = function (name: string, version?: number) {
      return arguments.length > 1 ? origOpen(name === 'keyval-store' ? dbName : name, version) : origOpen(name === 'keyval-store' ? dbName : name)
    } as typeof indexedDB.open
    ;(window as any).__clubIdbPatched = true
  }
}

export async function fetchClubSyncRows(types: string[], metaOnly = false): Promise<ClubSyncRow[]> {
  const res = await fetch(`/api/typewords/sync${metaOnly ? '?meta=1' : ''}`, {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`同步接口返回 HTTP ${res.status}`)
  const data = (await res.json()) as { rows?: ClubSyncRow[] }
  const rows = Array.isArray(data?.rows) ? data.rows : []
  return rows.filter(row => types.includes(String(row.type)))
}

export async function upsertClubSyncRows(rows: ClubSyncRow[]): Promise<void> {
  const res = await fetch('/api/typewords/sync', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ rows }),
  })
  if (!res.ok) throw new Error(`同步保存失败（HTTP ${res.status}）`)
}
