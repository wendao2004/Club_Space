/**
 * 后端 API 客户端。
 *
 * 统一在这里处理三件事：错误归一化、cookie 凭据、以及分片上传的切片循环。
 * 组件里不直接 fetch —— 否则错误处理会散落在几十个地方，最后没人处理。
 */

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(status: number, message: string, detail?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

/**
 * 401 的统一出口。
 *
 * 原来每个页面自己判 401（全站只有 5 处），其余请求遇到会话过期就只是
 * 弹一句"未登录"，界面还停在已登录状态 —— 用户以为是自己点错了，
 * 反复点同一个按钮，每次都失败。会话过期（12 小时）在这台 NAS 上
 * 是每天都会发生的事，不是边角场景。
 *
 * 用"注册回调"而不是在这里 import auth store：store 反过来 import api，
 * 直接互引会在模块初始化时形成循环，把其中一边变成 undefined。
 * 由 main.ts 在 pinia 装好之后注册。
 */
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

async function request<T>(
  path: string,
  options: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) }
  let body = options.body

  if (options.json !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(options.json)
  }

  let response: Response
  try {
    response = await fetch(path, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      credentials: 'same-origin',
    })
  } catch {
    // 网络层失败（后端没起、局域网断了）要和业务错误区分开，否则用户看到的是
    // 一堆 "Failed to fetch"，不知道该怎么办。
    throw new ApiError(0, '无法连接到服务器，请检查后端是否已启动或网络是否正常')
  }

  if (response.status === 204) return undefined as T

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    if (!response.ok) throw new ApiError(response.status, `请求失败（${response.status}）`)
    return (await response.arrayBuffer()) as unknown as T
  }

  const payload = (await response.json()) as unknown
  if (!response.ok) {
    // 会话过期：把界面切回登录页，而不是让用户对着一个"看起来还在登录"的界面反复点。
    // 排除 /api/auth/* —— 登录页里密码输错也是 401，那不是"会话过期"，
    // 触发全局登出只会把刚填的表单清空。
    if (response.status === 401 && !path.startsWith('/api/auth/')) unauthorizedHandler?.()

    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `请求失败（${response.status}）`
    throw new ApiError(response.status, message, payload)
  }
  return payload as T
}

// ---------------------------------------------------------------- 类型

export interface CurrentUser {
  id: string
  username: string
  displayName: string
  role: 'owner' | 'admin' | 'member'
}

export interface Bootstrap {
  siteName: string
  firstRun: boolean
  maxUploadBytes: number
  user: CurrentUser | null
}

export interface FileEntry {
  id: string
  parentId: string | null
  name: string
  kind: 'file' | 'folder'
  space: 'shared' | 'private'
  size: number
  mime: string | null
  sha256: string | null
  ownerId: string
  ownerName: string
  createdAt: number
  updatedAt: number
}

export interface FileListing {
  space: 'shared' | 'private'
  parentId: string | null
  breadcrumb: Array<{ id: string; name: string }>
  entries: FileEntry[]
}

export interface ToolDescriptor {
  id: string
  name: string
  description: string
  category: 'pdf' | 'image' | 'document' | 'utility' | 'media'
  accepts: string[]
  minInputs: number
  maxInputs: number
  params: Array<{
    key: string
    label: string
    type: 'text' | 'number' | 'select' | 'boolean'
    options?: Array<{ value: string; label: string }>
    default?: string | number | boolean
    placeholder?: string
    help?: string
  }>
  kind: 'inline' | 'external'
  available: boolean
  unavailableReason: string | null
}

export interface JobView {
  id: string
  kind: string
  state: 'queued' | 'running' | 'done' | 'failed' | 'canceled'
  progress: number
  error: string | null
  outputNodeIds: string[]
  data: unknown
  message: string | null
  createdAt: number
  finishedAt: number | null
}

// ---------------------------------------------------------------- 接口

export const api = {
  bootstrap: () => request<Bootstrap>('/api/bootstrap'),
  health: () => request<{ ok: boolean; audit: { healthy: boolean; chainOk: boolean; records: number } }>('/api/health'),

  register: (input: {
    username: string
    displayName: string
    password: string
    inviteCode?: string
  }) => request<{ user: CurrentUser }>('/api/auth/register', { json: input }),

  /**
   * 登录。
   *
   * 返回有两种形态：
   *   - `{ user }` —— 直接登录成功
   *   - `{ needTotp: true, challenge, displayName }` —— 账号绑定了两步验证，
   *     口令正确但**还不算登录**，需要拿 challenge + 动态口令再调 loginTotp 换会话
   */
  login: (input: { username: string; password: string }) =>
    request<
      | { user: CurrentUser }
      | { needTotp: true; challenge: string; displayName: string }
    >('/api/auth/login', { json: input }),

  /** 两步登录的第二步。 */
  loginTotp: (challenge: string, code: string) =>
    request<{ user: CurrentUser }>('/api/auth/login/totp', { json: { challenge, code } }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { json: {} }),

  me: () => request<{ user: CurrentUser }>('/api/auth/me'),

  /** 改自己的显示名。用户名不可改（它是登录身份与审计留痕的依据）。 */
  updateMe: (input: { displayName: string }) =>
    request<{ user: CurrentUser }>('/api/me', { method: 'PATCH', json: input }),

  /**
   * 改自己的口令。
   *
   * 必须提交旧口令：否则会话被窃时，攻击者不用知道口令就能把口令换掉。
   * 成功之后服务端会吊销本用户的全部会话 —— 包括当前这个，需要重新登录。
   */
  changePassword: (input: { oldPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/me/password', { json: input }),

  /** 轻量成员名册（仅 active）。给"代谁借"这类选人下拉用。 */
  members: () =>
    request<{ members: Array<{ id: string; username: string; displayName: string; role: 'owner' | 'admin' | 'member' }> }>(
      '/api/members',
    ),

  listFiles: (parentId: string | null, space: 'shared' | 'private' = 'shared') => {
    const params = new URLSearchParams({ space })
    if (parentId) params.set('parent', parentId)
    return request<FileListing>(`/api/files?${params.toString()}`)
  },

  createFolder: (input: { parentId: string | null; name: string; space: 'shared' | 'private' }) =>
    request<{ node: { id: string; name: string; kind: string } }>('/api/files/folder', { json: input }),

  renameNode: (id: string, name: string) =>
    request<{ node: { id: string; name: string } }>(`/api/files/${id}`, {
      method: 'PATCH',
      json: { name },
    }),

  moveNode: (id: string, parentId: string | null) =>
    request<{ node: { id: string } }>(`/api/files/${id}`, {
      method: 'PATCH',
      json: { parentId },
    }),

  deleteNode: (id: string) =>
    request<{ ok: boolean }>(`/api/files/${id}`, { method: 'DELETE' }),

  downloadUrl: (id: string) => `/api/files/${id}/download`,
  previewUrl: (id: string) => `/api/files/${id}/preview`,

  /**
   * 在线编辑保存：把整份新内容发回去，**改写**同一个文件。
   *
   * @param base 打开文件时拿到的 `updatedAt`。服务端拿它做乐观并发校验：
   *             期间被别人改过就回 409，而不是把别人的修改静默覆盖掉。
   *             不传则跳过这道校验（只有"新建后第一次保存"才该这样）。
   */
  saveFileContent: (id: string, bytes: Uint8Array, base?: number) => {
    const query = base ? `?base=${encodeURIComponent(String(base))}` : ''
    return request<{
      node: { id: string; name: string; size: number; mime: string | null; sha256: string | null; updatedAt: number }
    }>(`/api/files/${id}/content${query}`, {
      method: 'PUT',
      body: bytes as unknown as BodyInit,
      headers: { 'content-type': 'application/octet-stream' },
    })
  },

  listTools: () => request<{ tools: ToolDescriptor[] }>('/api/tools'),

  runTool: (toolId: string, input: {
    nodeIds: string[]
    params: Record<string, unknown>
    space?: 'shared' | 'private'
  }) => request<{ jobId: string }>(`/api/tools/${toolId}/run`, { json: input }),

  getJob: (id: string) => request<{ job: JobView }>(`/api/jobs/${id}`),

  listJobs: () => request<{ jobs: JobView[] }>('/api/jobs'),

  adminOverview: () =>
    request<{
      stats: { blobs: number; bytes: number; nodes: number }
      users: Array<{
        id: string
        username: string
        display_name: string
        role: string
        status: string
        created_at: number
        last_login_at: number | null
      }>
      invites: Array<{
        code: string
        role: string
        max_uses: number
        uses: number
        expires_at: number | null
        note: string | null
      }>
      audit: { records: number; chainOk: boolean; head: { seq: number; hash: string } }
      /** 存储明细：逻辑大小按文件聚合，物理占用看 stats.bytes。 */
      storage: {
        topFiles: Array<{
          id: string
          name: string
          size: number
          ownerId: string
          ownerName: string
          createdAt: number
        }>
        byOwner: Array<{ userId: string; name: string; files: number; bytes: number }>
        freeBytes: number
        totalBytes: number
        minFreeBytes: number
      }
      canManage: boolean
    }>('/api/admin/overview'),

  createInvite: (input: {
    role?: 'member' | 'admin'
    maxUses?: number
    expiresInDays?: number
    note?: string
  }) => request<{ code: string }>('/api/admin/invites', { json: input }),

  getAudit: (from = 0, limit = 200) =>
    request<{
      records: Array<{
        seq: number
        ts: number
        actorId: string | null
        category: string
        action: string
        target: string | null
        payload: string | null
        hash: string
      }>
    }>(`/api/admin/audit?from=${from}&limit=${limit}`),

  verifyAudit: () =>
    request<{ ok: boolean; checked: number; firstBadSeq: number | null; reason: string | null }>(
      '/api/admin/audit/verify',
    ),

  /** 作废一个邀请码。 */
  revokeInvite: (code: string) =>
    request<{ ok: boolean }>(`/api/admin/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  // ---------------------------------------------------------------- 成员管理（管理员）
  /** 改成员资料：显示名 / 角色 / 状态（启用停用）。未传的字段保持原样。 */
  adminUpdateUser: (
    id: string,
    input: { displayName?: string; role?: 'owner' | 'admin' | 'member'; status?: 'active' | 'disabled' },
  ) => request<{ user: CurrentUser }>(`/api/admin/users/${id}`, { method: 'PATCH', json: input }),

  /** 重置成员口令。新口令要过强度校验；服务端绝不回显、也绝不写进审计。 */
  adminResetPassword: (id: string, password: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${id}/password`, { json: { password } }),

  /** 强制成员下线（吊销其全部会话）。 */
  adminRevokeSessions: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${id}/sessions/revoke`, { json: {} }),

  /**
   * 当前用户的待办汇总（记账的待审批/被驳回、财物的逾期/即将到期）。
   *
   * 数字由服务端按**列表接口同一套筛选条件**算出来，前端只负责显示 ——
   * 前端自己再数一遍迟早会分叉，而"角标 3、点进去 2 条"会被直接判定成坏了。
   */
  todos: () => request<{ todos: TodoPayload; asOf: number }>('/api/todos'),

  // ---------------------------------------------------------------- 聊天
  chat: {
    /** SSE 事件流的地址。用 EventSource 连它，不要用 fetch。 */
    streamUrl: () => '/api/chat/stream',

    conversations: () =>
      request<{ conversations: ChatConversation[]; totalUnread: number }>('/api/chat/conversations'),

    contacts: () => request<{ contacts: ChatContact[] }>('/api/chat/contacts'),

    openDirect: (peerId: string) =>
      request<{ conversation: ChatConversation }>('/api/chat/conversations/direct', {
        json: { peerId },
      }),

    createGroup: (title: string, memberIds: string[]) =>
      request<{ conversation: ChatConversation }>('/api/chat/conversations/group', {
        json: { title, memberIds },
      }),

    getConversation: (id: string) =>
      request<{
        conversation: ChatConversation
        members: ChatContact[]
        receipts: ChatReceipt[]
      }>(`/api/chat/conversations/${id}`),

    /** 把成员拉进群聊（服务端会同时写一条系统消息）。 */
    addMembers: (id: string, userIds: string[]) =>
      request<{ added: ChatContact[]; members: ChatContact[] }>(
        `/api/chat/conversations/${id}/members`,
        { json: { userIds } },
      ),

    /** 退出群聊。单聊不允许退（服务端会拒绝并说明原因）。 */
    leaveConversation: (id: string) =>
      request<{ ok: boolean }>(`/api/chat/conversations/${id}/leave`, { method: 'POST' }),

    /**
     * 拉消息。
     *  - 不传参数：取最新一页
     *  - `before`：向上翻历史（传当前最早一条的 seq）
     *  - `since`：重连后补拉增量（传本地最大的 seq）
     */
    messages: (id: string, options: { before?: number; since?: number; limit?: number } = {}) => {
      const params = new URLSearchParams()
      if (options.before !== undefined) params.set('before', String(options.before))
      if (options.since !== undefined) params.set('since', String(options.since))
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      const qs = params.toString()
      return request<{ messages: ChatMessage[]; hasMore: boolean }>(
        `/api/chat/conversations/${id}/messages${qs ? `?${qs}` : ''}`,
      )
    },

    send: (
      conversationId: string,
      input: { kind?: 'text' | 'file'; body?: string; fileNodeId?: string; replyTo?: string },
    ) =>
      request<{ message: ChatMessage }>(`/api/chat/conversations/${conversationId}/messages`, {
        json: input,
      }),

    markRead: (conversationId: string, seq: number) =>
      request<{ lastReadSeq: number }>(`/api/chat/conversations/${conversationId}/read`, {
        json: { seq },
      }),

    editMessage: (messageId: string, body: string) =>
      request<{ message: ChatMessage }>(`/api/chat/messages/${messageId}`, {
        method: 'PATCH',
        json: { body },
      }),

    recallMessage: (messageId: string) =>
      request<{ message: ChatMessage }>(`/api/chat/messages/${messageId}/recall`, { json: {} }),

    typing: (conversationId: string) =>
      request<{ ok: boolean }>('/api/chat/typing', { json: { conversationId } }),

    search: (q: string) =>
      request<{ hits: ChatSearchHit[] }>(`/api/chat/search?q=${encodeURIComponent(q)}`),
  },

  // ---------------------------------------------------------------- 记账
  ledger: {
    categories: (includeArchived = false) =>
      request<{ categories: LedgerCategory[] }>(
        `/api/ledger/categories${includeArchived ? '?includeArchived=1' : ''}`,
      ),

    createCategory: (input: { name: string; kind: LedgerKind; icon?: string }) =>
      request<{ category: LedgerCategory }>('/api/ledger/categories', { json: input }),

    archiveCategory: (id: string, archived: boolean) =>
      request<{ ok: boolean }>(`/api/ledger/categories/${id}`, {
        method: 'PATCH',
        json: { archived },
      }),

    entries: (options: LedgerQueryOptions & { limit?: number; offset?: number } = {}) => {
      const params = new URLSearchParams(ledgerQueryString(options))
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.offset !== undefined) params.set('offset', String(options.offset))
      const qs = params.toString()
      return request<{ entries: LedgerEntry[]; total: number }>(
        `/api/ledger/entries${qs ? `?${qs}` : ''}`,
      )
    },

    getEntry: (id: string) => request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}`),

    createEntry: (input: LedgerEntryInput) =>
      request<{ entry: LedgerEntry }>('/api/ledger/entries', { json: input }),

    updateEntry: (id: string, input: Partial<LedgerEntryInput>) =>
      request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}`, {
        method: 'PATCH',
        json: input,
      }),

    deleteEntry: (id: string) =>
      request<{ ok: boolean }>(`/api/ledger/entries/${id}`, { method: 'DELETE' }),

    submitEntry: (id: string) =>
      request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}/submit`, { json: {} }),

    withdrawEntry: (id: string) =>
      request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}/withdraw`, { json: {} }),

    decideEntry: (id: string, decision: 'approve' | 'reject', note?: string) =>
      request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}/decide`, {
        json: { decision, note },
      }),

    payEntry: (id: string) =>
      request<{ entry: LedgerEntry }>(`/api/ledger/entries/${id}/pay`, { json: {} }),

    settleSplit: (entryId: string, userId: string, settled: boolean) =>
      request<{ ok: boolean }>(`/api/ledger/entries/${entryId}/splits/${userId}/settle`, {
        json: { settled },
      }),

    summary: (options: { from?: string; to?: string } = {}) => {
      const params = new URLSearchParams()
      if (options.from) params.set('from', options.from)
      if (options.to) params.set('to', options.to)
      const qs = params.toString()
      return request<{ summary: LedgerSummary }>(`/api/ledger/summary${qs ? `?${qs}` : ''}`)
    },

    debts: (eventId?: string) =>
      request<{ debts: LedgerDebt[] }>(
        `/api/ledger/debts${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''}`,
      ),

    /**
     * 导出 CSV 的下载地址（服务端已加 BOM，Excel 打开中文不乱码）。
     *
     * ⚠️ 接受的筛选条件与 `entries()` **完全一致**：导出的表必须就是列表里那张表。
     * 从前这里只收 from/to，于是"搜索 / 分类 / 状态 / 只看我的 / 待我审批"
     * 在导出时被静默丢掉 —— 用户筛出三行，下载到的是全部账目，
     * 而界面上的筛选摘要还挂着，他不会怀疑这张表。它不报错，只能靠对账发现。
     * 所以两边共用同一份 ledgerQueryString()。
     */
    exportUrl: (options: LedgerQueryOptions = {}) => {
      const qs = ledgerQueryString(options)
      return `/api/ledger/export.csv${qs ? `?${qs}` : ''}`
    },

    // ---- 活动 / 比赛 ----

    events: (options: { openOnly?: boolean } = {}) =>
      request<{ events: LedgerEvent[] }>(
        `/api/ledger/events${options.openOnly ? '?open=1' : ''}`,
      ),

    getEvent: (id: string) => request<{ event: LedgerEvent }>(`/api/ledger/events/${id}`),

    createEvent: (input: LedgerEventInput) =>
      request<{ event: LedgerEvent }>('/api/ledger/events', { json: input }),

    updateEvent: (id: string, input: Partial<LedgerEventInput>) =>
      request<{ event: LedgerEvent }>(`/api/ledger/events/${id}`, {
        method: 'PATCH',
        json: input,
      }),

    closeEvent: (id: string, closed: boolean) =>
      request<{ event: LedgerEvent }>(`/api/ledger/events/${id}/close`, { json: { closed } }),

    /**
     * 删除活动（仅管理员）。账目不删：归属它的账目退回日常账目，
     * 响应里的 detachedEntries 是解绑笔数。
     */
    deleteEvent: (id: string) =>
      request<{ ok: true; name: string; detachedEntries: number }>(`/api/ledger/events/${id}`, {
        method: 'DELETE',
      }),

    /** 按活动的完整汇总（收支合计 + 按分类 + 按人 + 逐笔明细）。 */
    eventSummary: (id: string) =>
      request<LedgerEventSummary>(`/api/ledger/events/${id}/summary`),

    /** 按活动导出 CSV 的下载地址（同样带 BOM 与公式注入转义）。 */
    eventExportUrl: (id: string) => `/api/ledger/events/${id}/export.csv`,
  },

  // ---------------------------------------------------------------- 财物管理
  assets: {
    categories: (includeArchived = false) =>
      request<{ categories: AssetCategory[] }>(
        `/api/assets/categories${includeArchived ? '?all=1' : ''}`,
      ),

    createCategory: (input: { name: string; icon?: string }) =>
      request<{ category: AssetCategory }>('/api/assets/categories', { json: input }),

    archiveCategory: (id: string, archived: boolean) =>
      request<{ ok: boolean }>(`/api/assets/categories/${id}/archive`, { json: { archived } }),

    items: (options: { categoryId?: string; q?: string; status?: AssetStatus; available?: boolean; onLoan?: boolean } = {}) => {
      const params = new URLSearchParams()
      if (options.categoryId) params.set('categoryId', options.categoryId)
      if (options.q) params.set('q', options.q)
      if (options.status) params.set('status', options.status)
      if (options.available) params.set('available', '1')
      if (options.onLoan) params.set('onLoan', '1')
      const qs = params.toString()
      return request<{ items: AssetItem[] }>(`/api/assets/items${qs ? `?${qs}` : ''}`)
    },

    item: (id: string) => request<{ item: AssetItem; loans: AssetLoan[] }>(`/api/assets/items/${id}`),

    createItem: (input: AssetItemInput) =>
      request<{ item: AssetItem }>('/api/assets/items', { json: input }),

    updateItem: (id: string, input: Partial<AssetItemInput>) =>
      request<{ item: AssetItem }>(`/api/assets/items/${id}`, { method: 'PATCH', json: input }),

    retireItem: (id: string, retired: boolean) =>
      request<{ item: AssetItem }>(`/api/assets/items/${id}/retire`, { json: { retired } }),

    loans: (
      options: {
        itemId?: string
        mine?: boolean
        open?: boolean
        overdue?: boolean
        /** 只看「N 天内到期、且还没逾期」的（服务端与待办角标共用同一个窗口） */
        dueWithin?: number
        /** 物品名/编号、借用人、用途的模糊搜索 */
        search?: string
        limit?: number
      } = {},
    ) => {
      const params = new URLSearchParams()
      if (options.itemId) params.set('itemId', options.itemId)
      if (options.mine) params.set('mine', '1')
      if (options.open) params.set('open', '1')
      if (options.overdue) params.set('overdue', '1')
      if (options.dueWithin !== undefined) params.set('dueWithin', String(options.dueWithin))
      if (options.search) params.set('search', options.search)
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      const qs = params.toString()
      return request<{ loans: AssetLoan[] }>(`/api/assets/loans${qs ? `?${qs}` : ''}`)
    },

    lend: (input: { itemId: string; qty?: number; borrowerId?: string; dueOn?: string; purpose?: string; note?: string }) =>
      request<{ loan: AssetLoan }>('/api/assets/loans', { json: input }),

    returnLoan: (id: string, input: { condition?: AssetCondition; note?: string } = {}) =>
      request<{ loan: AssetLoan }>(`/api/assets/loans/${id}/return`, { json: input }),

    /** 更正一条借还记录（管理员）：改借用人 / 数量 / 应还日期 / 用途 / 备注。 */
    updateLoan: (
      id: string,
      input: {
        qty?: number
        borrowerId?: string
        dueOn?: string | null
        purpose?: string | null
        note?: string | null
      },
    ) => request<{ loan: AssetLoan }>(`/api/assets/loans/${id}`, { method: 'PATCH', json: input }),

    /** 作废一条借还记录（管理员）。保留历史，仅从账面可用量里剔除。 */
    voidLoan: (id: string) =>
      request<{ loan: AssetLoan }>(`/api/assets/loans/${id}`, { method: 'DELETE' }),

    /** 恢复一条被作废的记录（管理员）。作废点错了的后悔药。 */
    restoreLoan: (id: string) =>
      request<{ loan: AssetLoan }>(`/api/assets/loans/${id}/restore`, { json: {} }),

    summary: () => request<{ summary: AssetSummary; overdue: AssetLoan[] }>('/api/assets/summary'),

    itemsCsvUrl: () => '/api/assets/export/items.csv',
    loansCsvUrl: () => '/api/assets/export/loans.csv',
  },

  // ---------------------------------------------------------------- 狼人杀
  werewolf: {
    rooms: (options: { open?: boolean } = {}) =>
      request<{ rooms: WerewolfRoom[] }>(
        `/api/games/werewolf/rooms${options.open ? '?open=1' : ''}`,
      ),

    room: (id: string) => request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}`),

    create: (title: string, playerCount = 9, botCount = 0) =>
      request<{ room: WerewolfRoom }>('/api/games/werewolf/rooms', {
        json: { title, playerCount, botCount },
      }),

    join: (id: string) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/join`, { json: {} }),

    leave: (id: string) =>
      request<{ room: WerewolfRoom | null }>(`/api/games/werewolf/rooms/${id}/leave`, { json: {} }),

    /** 房内文字发言。文本为空或此刻不能发言（夜晚的非狼、出局者、观战者）会被拒。 */
    chat: (id: string, text: string) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/chat`, { json: { text } }),

    kill: (id: string, target: number) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/kill`, { json: { target } }),

    check: (id: string, target: number) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/check`, { json: { target } }),

    /**
     * 女巫用药。
     *
     * 字段名是 heal / poisonTarget（与服务端的 WitchChoice 一致），
     * **不是** action/target —— 传错了不会报错，只会静默地什么都不做
     * （heal 恒为 undefined、poisonTarget 恒为 null），女巫看起来行动过了
     * 但药效没发生。所以这里把契约写在签名上。
     */
    witch: (id: string, choice: { heal?: boolean; poisonTarget?: number | null }) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/witch`, { json: choice }),

    vote: (id: string, target: number | null) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/vote`, { json: { target } }),

    shoot: (id: string, target: number | null) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/shoot`, { json: { target } }),

    /** 房主加电脑补位。count 默认 1；非房主 403 / 非 waiting 409 / 座位不够 409。 */
    addBot: (id: string, count = 1) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/bots`, { json: { count } }),

    /** 房主移除某个座位上的电脑。该座位不是 bot 时 400。 */
    removeBot: (id: string, seat: number) =>
      request<{ room: WerewolfRoom }>(`/api/games/werewolf/rooms/${id}/bots/${seat}`, {
        method: 'DELETE',
      }),
  },

  // ---------------------------------------------------------------- 游戏
  games: {
    rooms: (options: { status?: GameStatus; kind?: 'xiangqi' } = {}) => {
      const params = new URLSearchParams()
      if (options.status) params.set('status', options.status)
      if (options.kind) params.set('kind', options.kind)
      const qs = params.toString()
      return request<{ rooms: GameRoom[]; stats: GameStats }>(
        `/api/games/rooms${qs ? `?${qs}` : ''}`,
      )
    },

    createRoom: (input: {
      kind?: 'xiangqi'
      title?: string
      side?: GameColor
      /** 传了就是人机对战：电脑坐对面，开局即下。 */
      bot?: { level: GameBotLevel; side: GameColor }
    } = {}) => request<{ room: GameRoom }>('/api/games/rooms', { json: input }),

    getRoom: (id: string) => request<{ room: GameRoom }>(`/api/games/rooms/${id}`),

    joinRoom: (id: string, side?: GameColor) =>
      request<{ room: GameRoom }>(`/api/games/rooms/${id}/join`, { json: { side } }),

    /** 落子。合法性由服务端裁定，前端只提交意图。 */
    move: (id: string, from: string, to: string) =>
      request<{
        room: GameRoom
        move: GameMove
        finished: { winner: GameColor | null; reason: string } | null
      }>(`/api/games/rooms/${id}/move`, { json: { from, to } }),

    resign: (id: string) => request<{ room: GameRoom }>(`/api/games/rooms/${id}/resign`, { json: {} }),

    leave: (id: string) => request<{ room: GameRoom | null }>(`/api/games/rooms/${id}/leave`, { json: {} }),

    /** 某个棋子的合法着法（点击棋子时高亮用）。 */
    legal: (id: string, from: string) =>
      request<{ targets: string[] }>(`/api/games/rooms/${id}/legal?from=${encodeURIComponent(from)}`),
  },

  // ---------------------------------------------------------------- 运维（管理员）
  ops: {
    totpStatus: () => request<TotpStatus>('/api/admin/totp/status'),

    /**
     * 生成绑定用的秘密与新二维码。返回的秘密**只在这一次**出现。
     *
     * ⚠️ 账号**已绑定**时必须带上 currentCode（当前验证器上的 6 位码）——
     * 服务端不允许仅凭会话就把第二因子换掉。只接受动态口令、不接受登录口令，
     * 否则"口令泄漏"就等于 2FA 失效（登录本身不校验 TOTP）。
     * 唯一的例外是 broken（秘密已无法解密）的状态，那时才用 password 恢复。
     */
    totpSetup: (reauth: { currentCode?: string; password?: string } = {}) =>
      request<{ secret: string; formatted: string; otpauthUrl: string }>('/api/admin/totp/setup', {
        json: reauth,
      }),

    /** 完成绑定。同样是已绑定时必须带 currentCode/password。 */
    totpEnable: (code: string, reauth: { currentCode?: string; password?: string } = {}) =>
      request<{ ok: boolean }>('/api/admin/totp/enable', { json: { code, ...reauth } }),

    totpDisable: (code: string) =>
      request<{ ok: boolean }>('/api/admin/totp/disable', { json: { code } }),

    operations: () =>
      request<{
        enabled: boolean
        allowedServices: string[]
        templatesDir: string
        operations: AdminOperation[]
      }>('/api/admin/docker/operations'),

    /** 执行运维操作。变更类操作必须带 totpCode。 */
    execute: (operationId: string, params: Record<string, string> = {}, totpCode?: string) =>
      request<OperationResult>('/api/admin/docker/execute', {
        json: { operationId, params, totpCode },
      }),
  },

  // ---------------------------------------------------------------- 斗地主
  ddz: {
    rooms: (openOnly = false) =>
      request<{ rooms: DdzRoom[] }>(`/api/games/doudizhu/rooms${openOnly ? '?open=1' : ''}`),

    createRoom: (title = '') =>
      request<{ room: DdzRoom }>('/api/games/doudizhu/rooms', { json: { title } }),

    getRoom: (id: string) => request<{ room: DdzRoom }>(`/api/games/doudizhu/rooms/${id}`),

    join: (id: string) => request<{ room: DdzRoom }>(`/api/games/doudizhu/rooms/${id}/join`, { json: {} }),

    /** 叫地主（简化版：第一个叫的人拿到地主）。 */
    bid: (id: string, call: boolean) =>
      request<{ room: DdzRoom }>(`/api/games/doudizhu/rooms/${id}/bid`, { json: { call } }),

    /** 出牌。cardIds 是手牌里的牌 id —— 服务端会校验确实在你手里。 */
    play: (id: string, cardIds: number[]) =>
      request<{
        room: DdzRoom
        played: string[]
        typeLabel: string
        finished: { winnerSeat: number; landlordWon: boolean; reason: string } | null
      }>(`/api/games/doudizhu/rooms/${id}/play`, { json: { cardIds } }),

    pass: (id: string) => request<{ room: DdzRoom }>(`/api/games/doudizhu/rooms/${id}/pass`, { json: {} }),

    leave: (id: string) => request<{ room: DdzRoom | null }>(`/api/games/doudizhu/rooms/${id}/leave`, { json: {} }),
  },

  // ---------------------------------------------------------------- 你画我猜

  draw: {
    rooms: () => request<{ rooms: DrawRoom[] }>('/api/games/draw/rooms'),

    createRoom: (title = '', rounds = 2) =>
      request<{ room: DrawRoom }>('/api/games/draw/rooms', { json: { title, rounds } }),

    getRoom: (id: string) => request<{ room: DrawRoom }>(`/api/games/draw/rooms/${id}`),

    join: (id: string) => request<{ room: DrawRoom }>(`/api/games/draw/rooms/${id}/join`, { json: {} }),

    start: (id: string) => request<{ room: DrawRoom }>(`/api/games/draw/rooms/${id}/start`, { json: {} }),

    leave: (id: string) => request<{ room: DrawRoom }>(`/api/games/draw/rooms/${id}/leave`, { json: {} }),

    /** 画家选定要画的词（必须来自服务端下发的候选）。 */
    chooseWord: (id: string, word: string) =>
      request<{ room: DrawRoom }>(`/api/games/draw/rooms/${id}/word`, { json: { word } }),

    /** 画笔上报。调用方负责攒批（见 DrawApp 的 80ms 合并）。 */
    stroke: (id: string, op: DrawStrokeInput) =>
      request<{ ok: true }>(`/api/games/draw/rooms/${id}/strokes`, { json: op }),

    /** 中途进来 / 刷新：补发当前画布。 */
    canvas: (id: string) => request<{ strokes: DrawStrokeInput[] }>(`/api/games/draw/rooms/${id}/canvas`),

    /**
     * 旁观者登记 / 续期。
     *
     * 玩家不需要它（服务端按 players 推），但非成员打开进行中的房间时，
     * 不登记就收不到任何 game-draw / draw-stroke —— 画面会停在进入时的第一帧。
     */
    watch: (id: string) =>
      request<{ ok: true; room: DrawRoom }>(`/api/games/draw/rooms/${id}/watch`, { json: {} }),

    unwatch: (id: string) =>
      request<{ ok: true }>(`/api/games/draw/rooms/${id}/unwatch`, { json: {} }),

    /** 猜词 / 房内闲聊。 */
    guess: (id: string, text: string) =>
      request<{ room: DrawRoom; correct: boolean; close: boolean; allGuessed: boolean }>(
        `/api/games/draw/rooms/${id}/guess`,
        { json: { text } },
      ),

    /** 历史对局列表（已结束的局，倒序）。 */
    history: (limit = 30) => request<{ rooms: DrawHistoryItem[] }>(`/api/games/draw/history?limit=${limit}`),

    /** 某一局的全部回合（每个回合都带那一张画）。 */
    historyDetail: (id: string) => request<{ detail: DrawHistoryDetail }>(`/api/games/draw/history/${id}`),
  },

  // ---------------------------------------------------------------- 留言板

  board: {
    /** 留言列表（全站一份，倒序）。openOnly 只看未处理的。 */
    posts: (options: { openOnly?: boolean; kind?: BoardKind; limit?: number } = {}) => {
      const q = new URLSearchParams()
      if (options.openOnly) q.set('open', '1')
      if (options.kind) q.set('kind', options.kind)
      if (options.limit) q.set('limit', String(options.limit))
      const qs = q.toString()
      return request<{ posts: BoardPost[] }>(`/api/board/posts${qs ? `?${qs}` : ''}`)
    },

    create: (kind: BoardKind, body: string) =>
      request<{ post: BoardPost }>('/api/board/posts', { json: { kind, body } }),

    /** 标记已解决 / 撤销（仅管理员）。resolution 是可选的处理说明。 */
    resolve: (id: string, resolved: boolean, resolution?: string | null) =>
      request<{ post: BoardPost }>(`/api/board/posts/${id}/resolve`, {
        json: { resolved, resolution: resolution ?? null },
      }),

    remove: (id: string) => request<{ ok: true }>(`/api/board/posts/${id}`, { method: 'DELETE' }),
  },

  // ---------------------------------------------------------------- 投票

  polls: {
    /** 投票列表（倒序）。openOnly 只看进行中的。 */
    list: (options: { openOnly?: boolean; limit?: number } = {}) => {
      const q = new URLSearchParams()
      if (options.openOnly) q.set('open', '1')
      if (options.limit) q.set('limit', String(options.limit))
      const qs = q.toString()
      return request<{ polls: Poll[] }>(`/api/polls${qs ? `?${qs}` : ''}`)
    },

    get: (id: string) => request<{ poll: Poll }>(`/api/polls/${id}`),

    create: (input: {
      title: string
      description?: string
      multi: boolean
      options: string[]
      /** 截止时长（毫秒）；null = 不限时。 */
      deadlineInMs: number | null
    }) => request<{ poll: Poll }>('/api/polls', { json: input }),

    /** 全量替换语义：单选传一项，多选传勾选的全部下标。 */
    vote: (id: string, options: number[]) =>
      request<{ poll: Poll }>(`/api/polls/${id}/vote`, { json: { options } }),

    /** 关闭（closed=true）/ 重开（closed=false）。仅创建者或管理员。 */
    setClosed: (id: string, closed: boolean) =>
      request<{ poll: Poll }>(`/api/polls/${id}/close`, { json: { closed } }),

    remove: (id: string) => request<{ ok: true }>(`/api/polls/${id}`, { method: 'DELETE' }),
  },

  // ---------------------------------------------------------------- 听歌房

  music: {
    room: () => request<MusicRoomView>('/api/music/room'),

    /** 文件系统里我读得到的音频（排播候选）。 */
    tracks: () => request<{ tracks: Array<{ id: string; name: string; ownerName: string }> }>('/api/music/tracks'),

    enqueue: (nodeId: string) => request<MusicRoomView>('/api/music/queue', { json: { nodeId } }),

    /** 在线曲目（bi:BV...）排进队列。 */
    enqueueOnline: (onlineId: string, title: string) =>
      request<MusicRoomView>('/api/music/queue', { json: { onlineId, title } }),

    removeQueued: (itemId: string) =>
      request<MusicRoomView>(`/api/music/queue/${itemId}`, { method: 'DELETE' }),

    // ---- 歌单 ----
    playlists: () => request<{ playlists: MusicPlaylistSummary[] }>('/api/music/playlists'),

    playlist: (id: string) =>
      request<{ playlist: MusicPlaylistDetail }>(`/api/music/playlists/${encodeURIComponent(id)}`),

    createPlaylist: (input: { name: string; description?: string }) =>
      request<{ playlist: MusicPlaylistDetail }>('/api/music/playlists', { json: input }),

    updatePlaylist: (id: string, input: { name?: string; description?: string }) =>
      request<{ playlist: MusicPlaylistDetail }>(`/api/music/playlists/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        json: input,
      }),

    removePlaylist: (id: string) =>
      request<{ ok: true }>(`/api/music/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    addPlaylistItem: (id: string, input: MusicAddItemInput) =>
      request<{ playlist: MusicPlaylistDetail; added: boolean }>(
        `/api/music/playlists/${encodeURIComponent(id)}/items`,
        { json: input },
      ),

    removePlaylistItem: (id: string, itemId: string) =>
      request<{ playlist: MusicPlaylistDetail }>(
        `/api/music/playlists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`,
        { method: 'DELETE' },
      ),

    enqueuePlaylist: (id: string) =>
      request<{ room: MusicRoomView; added: number; skipped: number }>(
        `/api/music/playlists/${encodeURIComponent(id)}/queue`,
        { json: {} },
      ),

    skip: () => request<MusicRoomView>('/api/music/skip', { json: {} }),

    /** 播放器自然播完的上报。advanced=false 表示 token 已过期（别人先报了）。 */
    ended: (playedToken: number) =>
      request<{ advanced: boolean }>('/api/music/ended', { json: { playedToken } }),

    /**
     * 服务端时间（毫秒）。客户端采样几次算时钟偏移 ——
     * 别拿自己的 Date.now() 去减 startedAt，两台机器时钟差几秒就错位。
     */
    time: () => request<{ now: number }>('/api/music/time'),

    /** 暂停/继续是**同一个厅的共享状态**（谁都能按，跟切歌一个级别）。 */
    pause: () => request<MusicRoomView>('/api/music/pause', { json: {} }),
    resume: () => request<MusicRoomView>('/api/music/resume', { json: {} }),

    /** 拖动进度条：全厅一起跳到 positionMs（毫秒）。 */
    seek: (positionMs: number) =>
      request<MusicRoomView>('/api/music/seek', { json: { positionMs } }),

    /** 加入/离开厅：打开窗口不等于在厅里，得显式加入。 */
    join: () => request<MusicRoomView>('/api/music/join', { json: {} }),
    leave: () => request<MusicRoomView>('/api/music/leave', { json: {} }),
    /** 心跳续期（120 秒不续就算离开了）；返回 inRoom 让客户端知道自己还在不在厅里。 */
    heartbeat: () => request<{ ok: true; inRoom: boolean }>('/api/music/heartbeat', { json: {} }),
  },

  // ---------------------------------------------------------------- 打字练习

  typing: {
    progress: () => request<{ progress: TypingProgress[] }>('/api/typing/progress'),

    /** 记录某章练到第几个词（0 起）。 */
    saveProgress: (input: { dict: string; chapter: number; position: number }) =>
      request<{ progress: TypingProgress }>('/api/typing/progress', { method: 'PUT', json: input }),

    wrong: () => request<{ wrong: TypingWrong[] }>('/api/typing/wrong'),

    recordWrong: (input: { dict: string; word: string }) =>
      request<{ ok: true }>('/api/typing/wrong', { json: input }),

    /** 清错题：传 word 删单个，传 dict 清某库，都不传全清。 */
    clearWrong: (input: { dict?: string; word?: string }) =>
      request<{ removed: number }>('/api/typing/wrong/clear', { json: input }),
  },

  // ---------------------------------------------------------------- 白板

  whiteboards: {
    list: () => request<{ boards: WhiteboardMeta[] }>('/api/whiteboards'),

    get: (id: string) => request<{ board: WhiteboardDetail }>(`/api/whiteboards/${id}`),

    create: (name: string) => request<{ board: WhiteboardDetail }>('/api/whiteboards', { json: { name } }),

    /** 全量覆盖保存（协作 = 最后写入胜，见 routes/whiteboard.ts）。 */
    save: (id: string, data: string) =>
      request<{ board: WhiteboardMeta }>(`/api/whiteboards/${id}`, { method: 'PUT', json: { data } }),

    remove: (id: string) => request<{ ok: true }>(`/api/whiteboards/${id}`, { method: 'DELETE' }),
  },

  // ---------------------------------------------------------------- 灶边（菜谱）

  recipes: {
    list: (options: { q?: string; cat?: string; favOnly?: boolean; limit?: number } = {}) => {
      const q = new URLSearchParams()
      if (options.q) q.set('q', options.q)
      if (options.cat) q.set('cat', options.cat)
      if (options.favOnly) q.set('fav', '1')
      if (options.limit) q.set('limit', String(options.limit))
      const qs = q.toString()
      return request<{ recipes: Recipe[]; categories: RecipeCategory[] }>(`/api/recipes${qs ? `?${qs}` : ''}`)
    },

    get: (id: string) => request<{ recipe: Recipe }>(`/api/recipes/${id}`),

    create: (input: RecipeInput) => request<{ recipe: Recipe }>('/api/recipes', { json: input }),

    update: (id: string, input: RecipeInput) =>
      request<{ recipe: Recipe }>(`/api/recipes/${id}`, { method: 'PUT', json: input }),

    remove: (id: string) => request<{ ok: true }>(`/api/recipes/${id}`, { method: 'DELETE' }),

    setFavorite: (id: string, fav: boolean) =>
      request<{ recipe: Recipe }>(`/api/recipes/${id}/favorite`, { json: { fav } }),
  },
}

// ---------------------------------------------------------------- 分片上传

export interface UploadProgress {
  uploaded: number
  total: number
  /** 0-100 */
  percent: number
  /** 文件已被跳过（秒传命中） */
  instant: boolean
  /** 阶段说明，用于界面提示 */
  phase: 'hashing' | 'uploading' | 'finalizing' | 'done' | 'retrying'
  /** phase === 'retrying' 时的重试计数 */
  retry?: { attempt: number; max: number }
}

export interface UploadOptions {
  /** 取消上传（不动服务端会话，下次同一文件仍可续传）。 */
  signal?: AbortSignal
}

/** 分片大小。4MB 兼顾请求数与失败重传代价；重传会从服务端确认的 offset 继续。 */
const UPLOAD_CHUNK_SIZE = 4 * 1024 * 1024
/** 超过这个大小不做客户端预哈希：用户要等整份读完才能开始传，体验很差；服务端仍会完整校验。 */
const CLIENT_HASH_LIMIT = 64 * 1024 * 1024
const CLIENT_HASH_CHUNK = 2 * 1024 * 1024
const MAX_UPLOAD_RETRIES = 4
const CONTROL_TIMEOUT_MS = 30_000
const CHUNK_TIMEOUT_MS = 120_000
const COMPLETE_TIMEOUT_MS = 10 * 60_000

function abortError(): Error {
  const err = new Error('上传已取消')
  err.name = 'AbortError'
  return err
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      window.clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryableUploadError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return false
  if (!(err instanceof ApiError)) return true
  return (
    err.status === 0 ||
    err.status === 408 ||
    err.status === 425 ||
    err.status === 429 ||
    err.status >= 500
  )
}

/**
 * 一次上传 HTTP 请求：独立超时、可选外部取消、把网络错误归成 ApiError(0)。
 * 不复用 request()：流式请求需要自己的 2 分钟/10 分钟超时，并且要在 401 时
 * 走同一个会话过期出口。
 */
async function uploadRequestOnce<T>(
  path: string,
  init: RequestInit,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<T> {
  const controller = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMs)
  const onAbort = (): void => controller.abort()
  if (options.signal?.aborted) controller.abort()
  else options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    let response: Response
    try {
      response = await fetch(path, { ...init, signal: controller.signal, credentials: 'same-origin' })
    } catch {
      if (options.signal?.aborted) throw abortError()
      if (timedOut) throw new ApiError(408, '请求超时')
      throw new ApiError(0, '网络中断')
    }

    const contentType = response.headers.get('content-type') ?? ''
    let payload: unknown = null
    if (contentType.includes('application/json')) {
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
    } else {
      try {
        payload = await response.text()
      } catch {
        payload = null
      }
    }

    if (!response.ok) {
      if (response.status === 401 && !path.startsWith('/api/auth/')) unauthorizedHandler?.()
      let message = `请求失败（${response.status}）`
      if (payload && typeof payload === 'object' && 'error' in payload) {
        const raw = (payload as { error?: unknown }).error
        if (typeof raw === 'string' && raw) message = raw
      } else if (typeof payload === 'string' && payload && contentType.includes('text/plain')) {
        message = payload.slice(0, 200)
      }
      throw new ApiError(response.status, message, payload)
    }
    return payload as T
  } finally {
    window.clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

async function uploadWithRetries<T>(
  fn: () => Promise<T>,
  options: {
    signal?: AbortSignal
    retries?: number
    onRetry?: (attempt: number, max: number, err: unknown) => void
  } = {},
): Promise<T> {
  const max = options.retries ?? MAX_UPLOAD_RETRIES
  let attempt = 0
  for (;;) {
    try {
      return await fn()
    } catch (err) {
      throwIfAborted(options.signal)
      if (!isRetryableUploadError(err) || attempt >= max) throw err
      attempt++
      options.onRetry?.(attempt, max, err)
      const delay = Math.min(8000, 400 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 200)
      await sleepWithSignal(delay, options.signal)
    }
  }
}

/**
 * 计算文件 sha256（用于秒传与上传后校验）。
 *
 * 用 hash-wasm 的增量实现按块喂数据：不会把整个文件读进内存，也不会在手机上
 * 因为 32-64MB 的 arrayBuffer 被系统杀掉。超过 CLIENT_HASH_LIMIT 的文件直接
 * 跳过客户端预哈希，立即开始上传；完整性仍由服务端 complete 时对整份文件
 * 算 sha256 保证。
 */
export async function hashFile(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<string | null> {
  if (file.size > CLIENT_HASH_LIMIT) return null
  try {
    const { createSHA256 } = await import('hash-wasm')
    const hasher = await createSHA256()
    hasher.init()
    let done = 0
    if (file.size === 0) {
      return hasher.digest('hex')
    }
    while (done < file.size) {
      const end = Math.min(done + CLIENT_HASH_CHUNK, file.size)
      const chunk = new Uint8Array(await file.slice(done, end).arrayBuffer())
      hasher.update(chunk)
      done = end
      onProgress?.(done, file.size)
    }
    return hasher.digest('hex')
  } catch {
    return null
  }
}

interface InitUploadResponse {
  uploadId: string
  offset: number
  instant: boolean
  nodeId: string | null
}

interface UploadStatusResponse {
  uploadId: string
  offset: number
  name: string
  status: string
  nodeId?: string | null
  mime?: string | null
}

function uploadFailureMessage(err: unknown, offset: number, total: number): string {
  const base = err instanceof Error && err.message ? err.message : '上传失败'
  if (offset > 0 && offset < total) {
    return `${base}。已上传 ${formatBytes(offset)} / ${formatBytes(total)}，点击「重试」会从断点继续`
  }
  return `${base}。已自动重试多次仍失败，请检查网络后点击「重试」`
}

export async function uploadFile(
  file: File,
  parentId: string | null,
  space: 'shared' | 'private',
  onProgress?: (progress: UploadProgress) => void,
  options: UploadOptions = {},
): Promise<{ nodeId: string; instant: boolean }> {
  const total = file.size
  const signal = options.signal
  throwIfAborted(signal)

  let sha256: string | null = null
  if (total > 0 && total <= CLIENT_HASH_LIMIT) {
    onProgress?.({ uploaded: 0, total, percent: 0, instant: false, phase: 'hashing' })
    sha256 = await hashFile(file, (done) =>
      onProgress?.({
        uploaded: done,
        total,
        percent: Math.round((done / total) * 5),
        instant: false,
        phase: 'hashing',
      }),
    )
  } else {
    onProgress?.({ uploaded: 0, total, percent: 0, instant: false, phase: 'uploading' })
  }
  throwIfAborted(signal)

  const reportUploading = (uploaded: number): void => {
    onProgress?.({
      uploaded,
      total,
      percent: total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 100,
      instant: false,
      phase: 'uploading',
    })
  }
  const reportRetry = (attempt: number, max: number, uploaded: number): void => {
    onProgress?.({
      uploaded,
      total,
      percent: total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 0,
      instant: false,
      phase: 'retrying',
      retry: { attempt, max },
    })
  }

  const initSession = (): Promise<InitUploadResponse> =>
    uploadWithRetries(
      () =>
        uploadRequestOnce<InitUploadResponse>(
          '/api/uploads',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ parentId, name: file.name, size: total, sha256: sha256 ?? undefined, space }),
          },
          { timeoutMs: CONTROL_TIMEOUT_MS, signal },
        ),
      { signal, onRetry: (attempt, max) => reportRetry(attempt, max, 0) },
    )

  let session = await initSession()
  if (session.instant) {
    onProgress?.({ uploaded: total, total, percent: 100, instant: true, phase: 'done' })
    return { nodeId: session.nodeId!, instant: true }
  }

  let uploadId = session.uploadId
  let offset = Math.max(0, Math.min(session.offset, total))
  if (offset > 0) reportUploading(offset)
  let chunkRetries = 0

  while (offset < total) {
    throwIfAborted(signal)
    const end = Math.min(offset + UPLOAD_CHUNK_SIZE, total)
    let buffer: ArrayBuffer
    try {
      buffer = await file.slice(offset, end).arrayBuffer()
    } catch {
      throw new ApiError(0, '读取本地文件失败，文件可能已被移动或修改，请重新选择文件上传')
    }
    throwIfAborted(signal)

    try {
      const result = await uploadRequestOnce<{ received: number }>(
        `/api/uploads/${encodeURIComponent(uploadId)}/chunk?offset=${offset}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: buffer,
        },
        { timeoutMs: CHUNK_TIMEOUT_MS, signal },
      )
      if (typeof result.received !== 'number' || result.received <= offset || result.received > total) {
        throw new ApiError(0, '服务端返回了异常的分片进度')
      }
      offset = result.received
      chunkRetries = 0
      reportUploading(offset)
    } catch (err) {
      throwIfAborted(signal)
      const statusCode = err instanceof ApiError ? err.status : 0
      let resynced = false

      // 404：上传会话被清理（如服务重启/超过 6 小时）；409：偏移漂移或另一路
      // 写入已经推进了进度。先问服务端当前状态，再决定是跳到新 offset、重开会话，
      // 还是确认"其实已经完成"。
      if (statusCode === 404 || statusCode === 409) {
        try {
          const info = await uploadRequestOnce<UploadStatusResponse>(
            `/api/uploads/${encodeURIComponent(uploadId)}`,
            { method: 'GET' },
            { timeoutMs: CONTROL_TIMEOUT_MS, signal },
          )
          if (info.status === 'completed' && info.nodeId) {
            reportUploading(total)
            onProgress?.({ uploaded: total, total, percent: 100, instant: false, phase: 'done' })
            return { nodeId: info.nodeId, instant: false }
          }
          if (info.status !== 'open') {
            const fresh = await initSession()
            if (fresh.instant) {
              onProgress?.({ uploaded: total, total, percent: 100, instant: true, phase: 'done' })
              return { nodeId: fresh.nodeId!, instant: true }
            }
            uploadId = fresh.uploadId
            offset = Math.max(0, Math.min(fresh.offset, total))
            chunkRetries = 0
            resynced = true
            reportUploading(offset)
          } else {
            const next = Math.max(0, Math.min(info.offset, total))
            if (next !== offset) {
              offset = next
              chunkRetries = 0
              resynced = true
              reportUploading(offset)
            }
          }
        } catch (statusErr) {
          throwIfAborted(signal)
          if (statusErr instanceof ApiError && statusErr.status === 404) {
            const fresh = await initSession()
            if (fresh.instant) {
              onProgress?.({ uploaded: total, total, percent: 100, instant: true, phase: 'done' })
              return { nodeId: fresh.nodeId!, instant: true }
            }
            uploadId = fresh.uploadId
            offset = Math.max(0, Math.min(fresh.offset, total))
            chunkRetries = 0
            resynced = true
            reportUploading(offset)
          }
        }
      }
      if (resynced) continue

      if (!isRetryableUploadError(err) || chunkRetries >= MAX_UPLOAD_RETRIES) {
        if (isRetryableUploadError(err)) {
          throw new ApiError(0, uploadFailureMessage(err, offset, total))
        }
        throw err
      }
      chunkRetries++
      reportRetry(chunkRetries, MAX_UPLOAD_RETRIES, offset)
      const delay = Math.min(8000, 400 * 2 ** (chunkRetries - 1)) + Math.floor(Math.random() * 200)
      await sleepWithSignal(delay, signal)
    }
  }

  onProgress?.({ uploaded: total, total, percent: 100, instant: false, phase: 'finalizing' })
  let done: { nodeId: string }
  try {
    done = await uploadWithRetries(
      () =>
        uploadRequestOnce<{ nodeId: string }>(
          `/api/uploads/${encodeURIComponent(uploadId)}/complete`,
          { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
          { timeoutMs: COMPLETE_TIMEOUT_MS, signal },
        ),
      { signal, onRetry: (attempt, max) => reportRetry(attempt, max, total) },
    )
  } catch (err) {
    throwIfAborted(signal)
    // complete 已经幂等：若是 409（会话被并发清理），尝试从会话状态拿回结果。
    if (err instanceof ApiError && err.status === 409) {
      try {
        const info = await uploadRequestOnce<UploadStatusResponse>(
          `/api/uploads/${encodeURIComponent(uploadId)}`,
          { method: 'GET' },
          { timeoutMs: CONTROL_TIMEOUT_MS, signal },
        )
        if (info.status === 'completed' && info.nodeId) {
          done = { nodeId: info.nodeId }
          onProgress?.({ uploaded: total, total, percent: 100, instant: false, phase: 'done' })
          return { nodeId: done.nodeId, instant: false }
        }
      } catch {
        // 走统一失败提示
      }
    }
    if (
      err instanceof ApiError &&
      err.status >= 400 &&
      err.status < 500 &&
      err.status !== 408 &&
      err.status !== 429
    ) {
      throw err
    }
    throw new ApiError(err instanceof ApiError ? err.status : 0, uploadFailureMessage(err, total, total))
  }
  onProgress?.({ uploaded: total, total, percent: 100, instant: false, phase: 'done' })
  return { nodeId: done.nodeId, instant: false }
}

// ---------------------------------------------------------------- 聊天类型

export interface ChatConversation {
  id: string
  kind: 'direct' | 'group'
  title: string
  /** 单聊时对方的用户 id（用于显示头像与在线状态）。 */
  peerId: string | null
  memberCount: number
  lastMessage: {
    id: string
    seq: number
    senderId: string
    senderName: string
    kind: string
    preview: string
    createdAt: number
  } | null
  /** 未读数。由服务端的 max(seq) - 已读位置得出，不是本地估算。 */
  unread: number
  /**
   * 未读里"点名了我"的条数。
   *
   * 服务端算的，不是前端扫的 —— 没打开的那个会话前端只有 lastMessage 一条，
   * 扫不出来，而"有人@你"恰恰是没打开时最需要看到的提示。
   */
  mentionUnread: number
  lastReadSeq: number
  updatedAt: number
}

export interface ChatMessage {
  id: string
  seq: number
  conversationId: string
  senderId: string
  senderName: string
  kind: 'text' | 'file' | 'system'
  body: string | null
  fileNodeId: string | null
  replyTo: string | null
  /** 被引用那条的快照（服务端带回来，撤回的只给占位文字）。 */
  reply: {
    id: string
    senderId: string
    senderName: string
    preview: string
    recalled: boolean
  } | null
  editedAt: number | null
  deletedAt: number | null
  createdAt: number
  /** 已撤回。正文不会返回，界面应显示"消息已撤回"而不是原文。 */
  recalled: boolean
}

export interface ChatContact {
  id: string
  username: string
  displayName: string
  role: 'owner' | 'admin' | 'member'
  online: boolean
}

export interface ChatSearchHit {
  messageId: string
  conversationId: string
  conversationTitle: string
  senderId: string
  senderName: string
  body: string
  createdAt: number
}

export interface ChatReceipt {
  userId: string
  displayName: string
  lastReadSeq: number
}

// ---------------------------------------------------------------- 记账类型

// ---------------------------------------------------------------- 财物管理

export type AssetCondition = 'good' | 'fair' | 'broken' | 'lost'
export type AssetStatus = 'active' | 'retired'

export interface AssetCategory {
  id: string
  name: string
  icon: string | null
  sortOrder: number
  archived: boolean
  createdAt: number
}

export interface AssetItem {
  id: string
  code: string | null
  name: string
  categoryId: string | null
  categoryName: string | null
  totalQty: number
  /** 当前可借数量。服务端**算出来**的，不是存的字段。 */
  availableQty: number
  onLoanQty: number
  valueCents: number
  totalValueCents: number
  purchasedOn: string | null
  location: string | null
  condition: AssetCondition
  note: string | null
  status: AssetStatus
  createdAt: number
  updatedAt: number
}

export interface AssetLoan {
  id: string
  itemId: string
  itemName: string
  qty: number
  borrowerId: string
  borrowerName: string
  lentAt: number
  dueOn: string | null
  returnedAt: number | null
  returnedByName: string | null
  returnCondition: AssetCondition | null
  purpose: string | null
  note: string | null
  /** 已作废（记错了更正用）。作废的记录不再计入可用量，但保留在历史里。 */
  voidedAt: number | null
  voidedByName: string | null
  overdue: boolean
  overdueDays: number
}

export interface AssetItemInput {
  name: string
  code?: string
  categoryId?: string | null
  totalQty?: number
  value?: string | number
  purchasedOn?: string
  location?: string
  condition?: AssetCondition
  note?: string
}

export interface AssetSummary {
  itemCount: number
  totalQty: number
  onLoanQty: number
  availableQty: number
  totalValueCents: number
  openLoans: number
  overdueLoans: number
  byCategory: Array<{
    categoryId: string | null
    categoryName: string
    itemCount: number
    totalValueCents: number
  }>
}

// ---------------------------------------------------------------- 待办

/** 一个待办分类：条数 + 前若干条 id（服务端最多给 20 条，够"点进去直接定位"）。 */
export interface TodoBucket {
  /** 与列表接口同一筛选条件下的条数 */
  count: number
  ids: string[]
}

export interface LedgerTodo {
  /** 待我审批（仅管理员/创建者非零） */
  review: TodoBucket
  /** 我提交的、被驳回待修改 */
  rejected: TodoBucket
  total: number
}

export interface AssetsTodo {
  /** 我借的、未还、已逾期 */
  overdue: TodoBucket
  /** 我借的、未还、dueSoonDays 天内到期（不含已逾期） */
  dueSoon: TodoBucket
  /** 「即将到期」的窗口天数，服务端给 —— 前端不硬编码，否则两边会漂 */
  dueSoonDays: number
  total: number
}

export interface TodoPayload {
  ledger: LedgerTodo
  assets: AssetsTodo
}

// ---------------------------------------------------------------- 狼人杀

export type WerewolfRole = 'wolf' | 'seer' | 'witch' | 'hunter' | 'villager'
export type WerewolfTeam = 'wolf' | 'good'
export type WerewolfPhase =
  | 'waiting'
  | 'night'
  | 'day-announce'
  | 'day-discuss'
  | 'day-vote'
  | 'hunter'
  | 'finished'
export type WerewolfActionKind = 'kill' | 'check' | 'witch' | 'vote' | 'shoot'

export interface WerewolfSeat {
  seat: number
  userId: string | null
  name: string | null
  online: boolean
  alive: boolean
  isMe: boolean
  /** 电脑补位座位：userId 形如 `bot:...`，name 为「电脑N」，online 恒为 true。 */
  isBot: boolean
}

export interface WerewolfLogEntry {
  day: number
  phase: WerewolfPhase
  kind: string
  /** 面向玩家的中文文案。只含座位号，绝不含身份。 */
  text: string
  seat?: number
  target?: number
  at: number
}

/** 房内文字频道：夜晚是狼队私频，其余是公开频道。 */
export type WerewolfChatScope = 'public' | 'wolf'

export interface WerewolfMessage {
  id: string
  /** 发送者座位。 */
  seat: number
  /** 发送者显示名（快照）。 */
  name: string
  text: string
  scope: WerewolfChatScope
  day: number
  at: number
}

/**
 * 房间视图。
 *
 * ⚠️ 这是**按我自己的视角裁剪过**的：myRole 只映射我自己，
 * 别人的身份在这份数据里根本不存在（不是前端藏起来）。
 * 所以界面不需要、也不应该去"猜"别人的身份。
 */
export interface WerewolfRoom {
  id: string
  kind: 'werewolf'
  title: string
  phase: WerewolfPhase
  day: number
  createdBy: string
  creatorName: string
  /** 本房间的目标人数（6~12）。 */
  playerCount: number
  board: Array<{ role: WerewolfRole; label: string; team: WerewolfTeam; count: number }>
  players: WerewolfSeat[]
  mySeat: number | null
  myRole: WerewolfRole | null
  myRoleLabel: string | null
  myTeam: WerewolfTeam | null
  /** 狼队友的座位（仅当我是狼）。 */
  teammates: number[] | null
  /** 预言家的查验记录（仅当我是预言家）。 */
  myChecks: Array<{ target: number; team: WerewolfTeam; day: number }> | null
  /** 女巫的药品剩余（仅当我是女巫）。 */
  myPotions: { heal: boolean; poison: boolean } | null
  /** 今晚被刀的人（仅当我是女巫、且处于夜晚）。 */
  witchNightVictim: number | null
  canAct: boolean
  actionKind: WerewolfActionKind | null
  legalTargets: number[]
  canHeal: boolean
  canPoison: boolean
  canAbstain: boolean
  acted: boolean
  myTurn: boolean
  waitingOn: number[]
  votes: Array<{ voter: number; target: number | null }>
  lastVote: { executed: number | null; tally: Array<{ target: number; count: number }> } | null
  lastNight: { victim: number | null; saved: boolean; poisoned: number | null } | null
  pendingHunter: number | null
  log: WerewolfLogEntry[]
  deadline: number | null
  winner: WerewolfTeam | null
  finishReason: string | null
  /** 房内频道里我这一视角能看到的消息（夜晚的狼队私频对非狼不存在）。 */
  messages: WerewolfMessage[]
  /** 当前频道（夜晚 = wolf）。 */
  chatScope: WerewolfChatScope
  /** 此刻我能不能发言。 */
  canChat: boolean
  createdAt: number
  updatedAt: number
}

export type LedgerKind = 'income' | 'expense'
export type LedgerStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'paid'

/**
 * 账目筛选条件。
 *
 * 列表查询（entries）与导出（exportUrl）**共用同一个形状**：导出必须跟着
 * 列表的筛选走。两边签名一旦分叉，就会长出"筛出来三行、导出几百行"那种
 * 不报错的错 —— 而它只能在对账时被人肉发现。
 */
export interface LedgerQueryOptions {
  from?: string
  to?: string
  kind?: LedgerKind
  categoryId?: string
  status?: LedgerStatus
  /** 只看某个活动下的账目 */
  eventId?: string
  /** 标题 / 备注模糊搜索 */
  search?: string
  /** 只看自己记的 */
  mine?: boolean
  /** 只看"待我审批"的（管理员） */
  pending?: boolean
}

/**
 * 筛选条件 → 查询串（列表与导出共用）。
 *
 * 空值一律不进查询串：`URLSearchParams` 会把 null/undefined 拼成字面量
 * "null"/"undefined"，而服务端只判有无、不认这两个词 —— 结果是"筛了个寂寞"。
 */
function ledgerQueryString(options: LedgerQueryOptions): string {
  const params = new URLSearchParams()
  if (options.from) params.set('from', options.from)
  if (options.to) params.set('to', options.to)
  if (options.kind) params.set('kind', options.kind)
  if (options.categoryId) params.set('categoryId', options.categoryId)
  if (options.status) params.set('status', options.status)
  if (options.eventId) params.set('eventId', options.eventId)
  if (options.search?.trim()) params.set('search', options.search.trim())
  if (options.mine) params.set('mine', '1')
  if (options.pending) params.set('pending', '1')
  return params.toString()
}

export interface LedgerCategory {
  id: string
  name: string
  kind: LedgerKind
  icon: string | null
  sortOrder: number
  archived: boolean
}

export interface LedgerSplit {
  id: string
  userId: string
  userName: string
  amountCents: number
  amount: string
  settled: boolean
}

export interface LedgerEntry {
  id: string
  kind: LedgerKind
  amountCents: number
  /** 已格式化的金额字符串，例如 "12.50"。直接显示这个，不要自己算。 */
  amount: string
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  title: string
  note: string | null
  occurredOn: string
  status: LedgerStatus
  /** 归属的活动（比赛/活动）id；null = 日常账目（不归任何活动）。 */
  eventId: string | null
  eventName: string | null
  createdBy: string
  creatorName: string
  submittedAt: number | null
  decidedBy: string | null
  deciderName: string | null
  decidedAt: number | null
  decisionNote: string | null
  paidAt: number | null
  createdAt: number
  updatedAt: number
  attachments: Array<{ nodeId: string; name: string; size: number; mime: string | null }>
  splits: LedgerSplit[]
}

export interface LedgerSummary {
  from: string | null
  to: string | null
  incomeCents: number
  expenseCents: number
  balanceCents: number
  income: string
  expense: string
  balance: string
  entryCount: number
  byCategory: Array<{
    categoryId: string | null
    name: string
    kind: LedgerKind
    icon: string | null
    totalCents: number
    total: string
    count: number
  }>
  byMonth: Array<{
    month: string
    incomeCents: number
    expenseCents: number
    balanceCents: number
    income: string
    expense: string
    balance: string
  }>
}

export interface LedgerDebt {
  entryId: string
  entryTitle: string
  occurredOn: string
  userId: string
  userName: string
  amountCents: number
  amount: string
  payerId: string
  payerName: string
}

export interface LedgerEntryInput {
  kind: LedgerKind
  /** 金额用字符串传（"12.50"）。服务端解析成整数分，前端不要自己转。 */
  amount: string
  categoryId?: string | null
  title: string
  note?: string | null
  occurredOn: string
  /** 归属的活动（比赛/活动）id；不传或 null = 日常账目。 */
  eventId?: string | null
  attachmentNodeIds?: string[]
  splits?: Array<{ userId: string; amount: string }>
}

export type LedgerEventKind = 'competition' | 'activity' | 'other'
export type LedgerEventStatus = 'open' | 'closed'

export interface LedgerEvent {
  id: string
  name: string
  kind: LedgerEventKind
  startOn: string | null
  endOn: string | null
  status: LedgerEventStatus
  note: string | null
  createdBy: string
  creatorName: string
  createdAt: number
  updatedAt: number
  closedAt: number | null
  closedBy: string | null
  closedByName: string | null
  incomeCents: number
  expenseCents: number
  balanceCents: number
  /** 已格式化的金额字符串，直接显示，不要自己算。 */
  income: string
  expense: string
  balance: string
  /** 参与合计的账目笔数（与收支合计同口径：只算已通过/已支付）。 */
  entryCount: number
}

export interface LedgerEventInput {
  name: string
  kind?: LedgerEventKind
  startOn?: string | null
  endOn?: string | null
  note?: string | null
}

export interface LedgerEventSummary {
  event: LedgerEvent
  incomeCents: number
  expenseCents: number
  balanceCents: number
  income: string
  expense: string
  balance: string
  entryCount: number
  byCategory: Array<{
    categoryId: string | null
    name: string
    kind: LedgerKind
    icon: string | null
    totalCents: number
    total: string
    count: number
  }>
  byPerson: Array<{
    userId: string
    userName: string
    /** 这个人垫付的支出合计。 */
    paidCents: number
    paid: string
    /** 这个人应分摊的合计。 */
    shareCents: number
    share: string
    /** 这个人还没结清的分摊（还欠多少）。 */
    owedCents: number
    owed: string
  }>
  /** 逐笔明细（含草稿/待审批，带状态列；可见范围受权限约束）。 */
  entries: LedgerEntry[]
}

// ---------------------------------------------------------------- 游戏类型

export type GameColor = 'red' | 'black'
export type GameStatus = 'waiting' | 'playing' | 'finished'

export interface GameMove {
  from: string
  to: string
  color: GameColor
  /** 棋子类型字母：K 帅/将、A 仕/士、B 相/象、N 马、R 车、C 炮、P 兵/卒 */
  piece: string
  captured: string | null
  /** 走完这一手之后是否形成将军 */
  check: boolean
  at: number
  by: string
  byName: string
}

/** 机器人的难度档位。 */
export type GameBotLevel = 'easy' | 'normal' | 'hard'

/** 将死时识别出来的杀法（卧槽马、双车错……）。 */
export interface GameMatePattern {
  name: string
  detail: string
}

export interface GameResult {
  winner: GameColor | null
  reason: string
  /** 将死时的杀法；认不出来或不是将死就是 null */
  mate?: GameMatePattern | null
}

export interface GameRoom {
  id: string
  kind: 'xiangqi'
  title: string
  status: GameStatus
  createdBy: string
  creatorName: string
  redPlayer: string | null
  redName: string | null
  blackPlayer: string | null
  blackName: string | null
  /** 棋盘序列化：10 行 × 9 格，'/' 分隔；红方大写、黑方小写、空位 '.' */
  board: string
  turn: GameColor
  moves: GameMove[]
  result: GameResult | null
  inCheck: boolean
  /** 哪一边是电脑（人机对战）；两边都是人就是 null */
  botSide: GameColor | null
  botLevel: GameBotLevel | null
  /** 是否正轮到电脑走 —— 界面据此显示"电脑思考中…" */
  botThinking: boolean
  createdAt: number
  updatedAt: number
  finishedAt: number | null
  /** 我在这一局坐哪一边；观战为 null */
  mySide: GameColor | null
  myTurn: boolean
}

export interface GameStats {
  played: number
  won: number
  lost: number
}

// ---------------------------------------------------------------- 运维（管理员）

export interface AdminOperation {
  id: string
  label: string
  description: string
  /** 变更类操作需要动态口令 */
  mutating: boolean
  /** 参数名 → 参数类型（'service' | 'template' | 'lines'） */
  params: Record<string, string>
}

export interface TotpStatus {
  bound: boolean
  enabledAt: number | null
  hasPending: boolean
  /** 已绑定但解不开（通常是会话密钥被换过）—— 必须在界面上明确提示 */
  broken: boolean
  dockerEnabled: boolean
  dockerConfigured: boolean
}

export interface OperationResult {
  exitCode: number
  stdout: string
  stderr: string
  timedOut: boolean
  argv: string[]
}

// ---------------------------------------------------------------- 斗地主

export interface DdzCard {
  id: number
  rank: number
  label: string
  suit: 'spade' | 'heart' | 'club' | 'diamond' | 'joker'
}

export type DdzPhase = 'waiting' | 'bidding' | 'playing' | 'finished'

export interface DdzPlay {
  seat: number
  cards: string[]
  type: string
  typeLabel: string
  at: number
}

export interface DdzSeat {
  seat: number
  userId: string | null
  name: string | null
  online: boolean
}

// ---------------------------------------------------------------- 你画我猜

export type DrawPhase = 'waiting' | 'choosing' | 'drawing' | 'reveal' | 'finished'

export interface DrawPlayerView {
  userId: string
  name: string
  score: number
  online: boolean
  /** 本回合是否已猜对。 */
  guessed: boolean
  isDrawer: boolean
}

export interface DrawChatMsg {
  userId: string
  name: string
  text: string
  at: number
  correct?: boolean
  close?: boolean
}

/** 画笔操作。与 DrawApp 画布的单位约定：坐标是 0-1000 的相对值。 */
export interface DrawStrokeInput {
  /** 画笔广播里由服务端补上；上报时不需要带。 */
  roomId?: string
  /** 发起操作的设备/窗口标识（服务端原样回显，用于跳过本设备的回声）。 */
  origin?: string
  op: 'begin' | 'points' | 'end' | 'clear' | 'undo'
  strokeId: string
  points: Array<{ x: number; y: number }>
  color: string
  width: number
  tool: 'pen' | 'eraser'
}

/** SSE 广播的笔迹（服务端在 op 外再包一层发起人，供前端过滤自己的回声）。 */
export interface DrawStrokeBroadcast extends DrawStrokeInput {
  from: string
}

/** 按视角裁剪后的游戏状态（服务端 draw.ts viewFor 的镜像）。 */
export interface DrawGameView {
  phase: DrawPhase
  players: DrawPlayerView[]
  drawerIndex: number
  drawerName: string
  round: number
  totalRounds: number
  /** 回合序号（全房间单调递增）：drawing → drawing 跨回合的判据。 */
  turnNo: number
  /** 只有画家 / 已猜对者 / reveal 后才有值；猜词者是 null。 */
  word: string | null
  masked: string | null
  revealed: boolean[]
  /** 只发给画家本人的候选词。 */
  wordChoices: string[]
  iGuessed: boolean
  iAmDrawer: boolean
  phaseEndsAt: number
  result: { ranking: Array<{ userId: string; name: string; score: number }> } | null
}

export interface DrawRoom {
  id: string
  kind: 'draw'
  title: string
  phase: DrawPhase
  status: string
  createdBy: string
  creatorName: string
  view: DrawGameView
  chat: DrawChatMsg[]
  createdAt: number
  updatedAt: number
}

/** 历史对局列表项。 */
export interface DrawHistoryItem {
  roomId: string
  title: string
  finishedAt: number
  ranking: Array<{ userId: string; name: string; score: number }>
  roundCount: number
}

/** 历史对局里的一个回合（含那一回合的画）。 */
export interface DrawHistoryRound {
  turnNo: number
  roundNo: number
  drawerId: string
  drawerName: string
  word: string
  strokes: DrawStrokeInput[]
  results: Array<{ userId: string; name: string; guessed: boolean; score: number }>
  endedAt: number
}

export interface DrawHistoryDetail {
  roomId: string
  title: string
  finishedAt: number
  ranking: Array<{ userId: string; name: string; score: number }>
  rounds: DrawHistoryRound[]
}

// ---------------------------------------------------------------- 留言板

export type BoardKind = 'bug' | 'idea' | 'complaint'

export interface BoardPost {
  id: string
  kind: BoardKind
  body: string
  authorId: string
  authorName: string
  resolvedAt: number | null
  resolvedBy: string | null
  resolvedByName: string | null
  resolution: string | null
  createdAt: number
  /** 是不是我发的（前端据此显示「撤回」）。 */
  mine: boolean
}

// ---------------------------------------------------------------- 听歌房

export interface MusicQueueItem {
  id: string
  nodeId: string
  source?: 'file' | 'online'
  name: string
  addedBy: string
  addedByName: string
  addedAt: number
}

export interface MusicNowPlaying {
  nodeId: string
  source?: 'file' | 'online'
  name: string
  startedBy: string
  startedByName: string
  startedAt: number
  /** 上报 ended 时必须带上（每次换曲自增，防旧上报错切新曲）。 */
  playedToken: number
  /** 是否暂停（同一个厅的共享状态，谁都能按）。 */
  paused: boolean
  /** 服务端权威进度（毫秒）。播放中 = now - startedAt，暂停中 = 固定值。 */
  positionMs: number
  /** 谁按的暂停（显示用）。 */
  pausedByName: string | null
}

export interface MusicMember {
  id: string
  name: string
  joinedAt: number
}

export interface MusicRoomView {
  nowPlaying: MusicNowPlaying | null
  queue: MusicQueueItem[]
  /** 在场成员（90 秒内有心跳的）。 */
  members: MusicMember[]
  /** 自己是否在厅里（决定显示加入按钮还是播放器）。 */
  inRoom: boolean
}

export interface MusicPlaylistSummary {
  id: string
  name: string
  description: string
  creatorId: string
  creatorName: string
  itemCount: number
  createdAt: number
  updatedAt: number
}

export interface MusicPlaylistItem {
  id: string
  playlistId: string
  nodeId: string
  source: 'file' | 'online'
  title: string
  artist: string
  album: string
  durationMs: number
  addedBy: string
  addedByName: string
  addedAt: number
}

export interface MusicPlaylistDetail extends MusicPlaylistSummary {
  items: MusicPlaylistItem[]
}

export interface MusicAddItemInput {
  onlineId?: string
  nodeId?: string
  title?: string
  artist?: string
  album?: string
  durationMs?: number
}

// ---------------------------------------------------------------- 打字练习

export interface TypingProgress {
  dict: string
  chapter: number
  position: number
  updatedAt: number
}

export interface TypingWrong {
  dict: string
  word: string
  wrongCount: number
  lastAt: number
}

// ---------------------------------------------------------------- 白板

export interface WhiteboardMeta {
  id: string
  name: string
  ownerId: string
  ownerName: string
  updatedAt: number
  /** 作者或管理员（前端据此显示保存/删除）。 */
  canEdit: boolean
}

export interface WhiteboardDetail extends WhiteboardMeta {
  /** 场景 JSON（Excalidraw 官方文件格式）。 */
  data: string
  createdAt: number
}

// ---------------------------------------------------------------- 投票

export interface PollOptionResult {
  idx: number
  text: string
  count: number
  /** 实名投票：选项下谁投的。 */
  voters: Array<{ id: string; name: string }>
}

export interface Poll {
  id: string
  title: string
  description: string
  multi: boolean
  options: PollOptionResult[]
  /** 有多少人来投过（多选时票数会大于这个数）。 */
  totalVoters: number
  creatorId: string
  creatorName: string
  createdAt: number
  deadlineAt: number | null
  closedAt: number | null
  /** 创建者或管理员（前端据此显示关闭/删除按钮）。 */
  canManage: boolean
  /** 我的票（选项下标）。 */
  myVotes: number[]
}

// ---------------------------------------------------------------- 灶边（菜谱）

export interface RecipeIngredient {
  /** 配料名，如"番茄"。 */
  n: string
  /** 来源 / 摊位 / 牌子，可为空。 */
  src: string
}

export interface Recipe {
  id: string
  title: string
  cat: string
  ings: RecipeIngredient[]
  steps: string[]
  /** 营养键值对，如 { 蛋白质: '9.2 g' }。没录就是空对象。 */
  nut: Record<string, string>
  /** 每 100g 热量（Kcal）。没录就是 null —— 不是 0。 */
  cal: number | null
  /** 原方总重（g 或 ml）。没录就是 null。 */
  weight: number | null
  /** 门店批量份：默认展示半份。 */
  bulk: boolean
  note: string
  ownerId: string
  ownerName: string
  /** 是不是我加的（决定能不能改）。 */
  mine: boolean
  /** 我收藏了没有。 */
  fav: boolean
  favCount: number
  hasNut: boolean
  hasSteps: boolean
  /** 内置菜谱（老乡鸡《菜品溯源报告》/ CookLikeHOC）；作者列不代表真实作者。 */
  builtin: boolean
  createdAt: number
  updatedAt: number
}

export interface RecipeCategory {
  name: string
  count: number
}

export interface RecipeInput {
  title: string
  cat?: string
  ings?: RecipeIngredient[]
  steps?: string[]
  nut?: Record<string, string>
  cal?: number | null
  weight?: number | null
  bulk?: boolean
  note?: string
}

export interface DdzRoom {
  id: string
  kind: 'doudizhu'
  title: string
  phase: DdzPhase
  createdBy: string
  creatorName: string
  seats: DdzSeat[]
  /** 我坐第几号座；观战为 null。 */
  mySeat: number | null
  /** 三个座位各剩几张牌（公开信息）。 */
  handCounts: number[]
  /** **只有我自己**的手牌；观战或未发牌时为 null。 */
  myHand: DdzCard[] | null
  bottom: DdzCard[] | null
  landlord: number | null
  current: number
  lastPlay: { seat: number; cards: string[]; typeLabel: string } | null
  /** 轮到我时服务端算好的出牌提示（每项是一组牌面文字）。 */
  hints: string[][]
  history: DdzPlay[]
  result: { winnerSeat: number; landlordWon: boolean; reason: string } | null
  createdAt: number
  updatedAt: number
  myTurn: boolean
  canBid: boolean
}

// ---------------------------------------------------------------- 展示辅助

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

export function formatTime(ts: number): string {
  const date = new Date(ts)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (sameDay) return `今天 ${time}`
  const sameYear = date.getFullYear() === now.getFullYear()
  const md = `${date.getMonth() + 1}月${date.getDate()}日`
  return sameYear ? `${md} ${time}` : `${date.getFullYear()}年${md}`
}

/** 根据 MIME 与文件名给出一个用于显示的类型标签与图标种类。 */
export function fileKind(entry: FileEntry): {
  label: string
  icon: 'folder' | 'pdf' | 'doc' | 'sheet' | 'slide' | 'image' | 'video' | 'audio' | 'archive' | 'text' | 'file'
} {
  if (entry.kind === 'folder') return { label: '文件夹', icon: 'folder' }
  const mime = entry.mime ?? ''
  const ext = entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase()

  if (mime === 'application/pdf' || ext === '.pdf') return { label: 'PDF 文档', icon: 'pdf' }
  if (mime.includes('wordprocessingml') || ext === '.docx' || ext === '.doc')
    return { label: 'Word 文档', icon: 'doc' }
  if (mime.includes('spreadsheetml') || ext === '.xlsx' || ext === '.xls' || mime === 'text/csv')
    return { label: '表格', icon: 'sheet' }
  if (mime.includes('presentationml') || ext === '.pptx' || ext === '.ppt')
    return { label: '演示文稿', icon: 'slide' }
  if (mime.startsWith('image/')) return { label: '图片', icon: 'image' }
  if (mime.startsWith('video/')) return { label: '视频', icon: 'video' }
  if (mime.startsWith('audio/')) return { label: '音频', icon: 'audio' }
  if (mime === 'application/zip' || ['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext))
    return { label: '压缩包', icon: 'archive' }
  if (mime.startsWith('text/')) return { label: '文本', icon: 'text' }
  return { label: '文件', icon: 'file' }
}

// ---------------------------------------------------------------- 在线短剧

/** 短剧卡片（推荐流 / 搜索结果共用）。 */
export interface DramaCard {
  id: string
  title: string
  description: string
  episodeCount: number
  /** 走本服务代理的封面地址；搜索接口不给封面时为 null。 */
  coverUrl: string | null
}

/** 推荐流 / 搜索结果页。上游不可用时仍然 200，degraded 为 true 且 message 是给用户看的话。 */
export interface DramaList {
  provider: string
  items: DramaCard[]
  cursor: string | null
  hasMore: boolean
  degraded: boolean
  message: string | null
}

export interface DramaEpisode {
  id: string
  number: number
  title: string
  playable: boolean
}

export interface DramaSeason {
  id: string
  title: string
  index: number
  episodeCount: number
  coverUrl: string | null
  current: boolean
}

export interface DramaDetailPayload {
  provider: string
  degraded: boolean
  message: string | null
  drama: {
    id: string
    title: string
    description: string
    episodeCount: number
    coverUrl: string | null
    tags: string[]
    heat: number
    rightText: string
    /** 多季短剧的全部季（升序）；单季剧为空数组。 */
    seasons: DramaSeason[]
    episodes: DramaEpisode[]
  } | null
}

/** 单集播放状态：ready 才能把 streamUrl 交给 <video>，其余继续轮询。 */
export interface DramaPlayback {
  provider: string
  episodeId: string
  definition: string
  definitions: string[]
  state: 'ready' | 'queued' | 'transcoding' | 'failed'
  durationSeconds: number
  /** 转码进度 0-100（ready=100，排队中 0）。 */
  progress: number
  streamUrl: string
  error: string | null
  errorCode: string | null
  degraded: boolean
  message: string | null
}

export function fetchDramaDiscover(cursor?: string): Promise<DramaList> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  return request<DramaList>(`/api/drama/discover${qs}`)
}

export function searchDramas(keyword: string, cursor?: string): Promise<DramaList> {
  const params = new URLSearchParams({ q: keyword })
  if (cursor) params.set('cursor', cursor)
  return request<DramaList>(`/api/drama/search?${params.toString()}`)
}

export function fetchDramaDetail(seriesId: string): Promise<DramaDetailPayload> {
  return request<DramaDetailPayload>(`/api/drama/series/${encodeURIComponent(seriesId)}`)
}

export function fetchDramaPlayback(
  episodeId: string,
  definition?: string,
  opts?: { warm?: boolean },
): Promise<DramaPlayback> {
  const params = new URLSearchParams()
  if (definition) params.set('def', definition)
  if (opts?.warm) params.set('warm', '1')
  const qs = params.toString() ? `?${params.toString()}` : ''
  return request<DramaPlayback>(`/api/drama/episodes/${encodeURIComponent(episodeId)}/playback${qs}`)
}

// ---------------------------------------------------------------- 局域网投屏

/** 一路正在进行的投屏（列表摘要，不含画面数据）。 */
export interface ScreenCastSummary {
  id: string
  title: string
  ownerId: string
  ownerName: string
  width: number
  height: number
  fps: number
  /** WebSocket 与 MJPEG 观看人数合计。 */
  viewers: number
  hasFrame: boolean
  /** 是否收到过音频（PCM 16bit 随画面一起转发）。 */
  hasAudio: boolean
  /** 视频编码：jpeg（兼容回落）或 h264（WebCodecs / MediaCodec 硬解）。 */
  videoCodec: 'jpeg' | 'h264'
  /** 是否允许观看端发送鼠标/键盘事件（后续「反向控制」用，默认关闭）。 */
  allowControl: boolean
  startedAt: number
  frameSeq: number
}

export function fetchScreenCasts(): Promise<{ casts: ScreenCastSummary[] }> {
  return request<{ casts: ScreenCastSummary[] }>('/api/screen/casts')
}

export function stopScreenCast(id: string): Promise<void> {
  return request<void>(`/api/screen/casts/${encodeURIComponent(id)}/stop`, { method: 'POST' })
}
