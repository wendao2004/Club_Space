<!--
  聊天应用。

  布局是经典的"左会话、右消息"两栏：窄窗口（组件自身宽度 < 620px）时左侧列表
  收成一个可切换的覆盖层，否则常驻。

  所有状态都来自 @/stores/chat（SSE 连接、未读计数、已读位置都在那里维护），
  本组件只负责展示与交互，不自己发请求拼状态 —— 否则未读数和已读回执会和
  服务端真实状态漂移。唯一直接调 api 的地方是"查看成员"，因为那份数据只在这
  个弹窗里用一次，没必要进全局 store。

  与 store 约定的接口（由 store 侧提供）：
    state:  conversations, totalUnread, contacts, messages(按会话 id 存消息),
            hasMore(按会话 id), typing(按会话 id), error
    action: connect, loadConversations, loadContacts, openConversation,
            startDirect, startGroup, loadMore, sendText, editMessage,
            recallMessage, notifyTyping, search
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import { ApiError, api, formatTime } from '@/api'
import type {
  ChatContact,
  ChatConversation,
  ChatMessage,
  ChatReceipt,
  ChatSearchHit,
} from '@/api'
import { useAuth } from '@/stores/auth'
import { useChat } from '@/stores/chat'
import { useRealtime } from '@/stores/realtime'
import { useUi } from '@/stores/ui'
import type { WindowInstance } from '@/stores/windows'
import { notificationPermission, requestNotificationPermission } from '@/lib/notify'

const props = defineProps<{ win: WindowInstance }>()

const auth = useAuth()
const chat = useChat()
const rt = useRealtime()

/**
 * 聊天窗口顶部的断线横幅。
 *
 * 只看 rt.connected 不够：ChatApp 一挂载就会调 chat.connect()，在 EventSource
 * 的 onopen 之前它一直是 false，横幅会在每次打开窗口时闪一下。正常网络下天天
 * 见到这句"连接已断开"，喊几次狼来了之后，真断线时没人会再看它。
 *
 * 所以加两个前置条件，任一成立才算真断了：
 *   - everConnected：这条连接曾经通过；
 *   - consecutiveFailures：onerror 真的响过（首次连接就打不通也会响，正是要报的情况）。
 */
const everConnected = ref(rt.connected)
watch(
  () => rt.connected,
  (connected) => {
    if (connected) everConnected.value = true
  },
  { immediate: true },
)

const offline = computed(
  () => !rt.connected && (everConnected.value || rt.consecutiveFailures > 0),
)

// 不显示 rt.reconnects：store 的 onopen 先置 connected 再让首个 hello 自增，页面正常
// 打开一次它就已经是 1，拿它说"已重连 N 次"是假话。报不准还不如不报。

const myId = computed(() => auth.user?.id ?? '')

// ---------------------------------------------------------------- 会话列表

const searchQuery = ref('')
const searchHits = ref<ChatSearchHit[]>([])
const searching = ref(false)

/** 会话按更新时间倒序，与服务端一致；这里再兜一次底，避免往后端排序假设。 */
const conversations = computed(() =>
  [...chat.conversations].sort((a, b) => b.updatedAt - a.updatedAt),
)

const activeId = ref<string | null>(null)
const activeConversation = computed(
  () => chat.conversations.find((conv) => conv.id === activeId.value) ?? null,
)

const activeMessages = computed<ChatMessage[]>(() => {
  const id = activeId.value
  return id ? chat.messages[id] ?? [] : []
})

const canLoadEarlier = computed(() => {
  const id = activeId.value
  return id ? chat.hasMore[id] === true : false
})

const peerOnline = computed(() => {
  const conv = activeConversation.value
  if (!conv || conv.kind !== 'direct' || !conv.peerId) return false
  return chat.contacts.some((c) => c.id === conv.peerId && c.online)
})

const MAX_UNREAD = 99

function unreadLabel(count: number): string {
  return count > MAX_UNREAD ? '99+' : String(count)
}

function avatarChar(name: string): string {
  return name.trim().charAt(0) || '?'
}

function peerOnlineOf(conv: ChatConversation): boolean {
  if (conv.kind !== 'direct' || !conv.peerId) return false
  return chat.contacts.some((c) => c.id === conv.peerId && c.online)
}

const ROLE_LABELS: Record<ChatContact['role'], string> = {
  owner: '创建者',
  admin: '管理员',
  member: '成员',
}

function roleLabel(role: ChatContact['role']): string {
  return ROLE_LABELS[role]
}

// ---------------------------------------------------------------- 搜索

let searchTimer: number | null = null

function onSearchInput(): void {
  if (searchTimer !== null) window.clearTimeout(searchTimer)
  const query = searchQuery.value.trim()
  if (!query) {
    searchHits.value = []
    searching.value = false
    return
  }
  searching.value = true
  // 打字过程中节流，避免每个字符都打一次全文检索。
  searchTimer = window.setTimeout(() => {
    searchTimer = null
    void runSearch(query)
  }, 250)
}

async function runSearch(query: string): Promise<void> {
  try {
    const hits = await chat.search(query)
    // 结果回来时用户可能已经改了关键词，丢弃过期结果。
    if (searchQuery.value.trim() === query) searchHits.value = hits
  } finally {
    // 失败时 store 已提示，并按空结果降级。
    searching.value = false
  }
}

function clearSearch(): void {
  searchQuery.value = ''
  searchHits.value = []
  searching.value = false
  if (searchTimer !== null) {
    window.clearTimeout(searchTimer)
    searchTimer = null
  }
}

// ---------------------------------------------------------------- 选中会话

const atBottom = ref(true)
const listEl = ref<HTMLElement | null>(null)

function scrollToBottom(): void {
  const el = listEl.value
  if (el) el.scrollTop = el.scrollHeight
}

function onScroll(): void {
  const el = listEl.value
  if (!el) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

/** 只切换本组件的视图状态，不触发请求。 */
function activateLocal(id: string): void {
  activeId.value = id
  if (narrow.value) sidebarOpen.value = false
  editingId.value = null
  editDraft.value = ''
  draft.value = ''
  atBottom.value = true
  clearSearch()
}

function selectConversation(id: string): void {
  activateLocal(id)
  void chat.openConversation(id)
}

async function jumpToLatest(): Promise<void> {
  atBottom.value = true
  await nextTick()
  scrollToBottom()
}

async function loadEarlier(): Promise<void> {
  const id = activeId.value
  const el = listEl.value
  if (!id) return
  const previousHeight = el?.scrollHeight ?? 0
  await chat.loadMore(id)
  await nextTick()
  // 向上翻历史时保持视口位置，否则会"跳"到别处。
  if (el) el.scrollTop += el.scrollHeight - previousHeight
}

// 有新消息且用户本来就在底部时才自动跟随；正在翻历史就不要打断。
watch([activeId, () => activeMessages.value.length], async () => {
  if (!atBottom.value) return
  await nextTick()
  scrollToBottom()
})

/**
 * 换会话时把"属于上一个会话"的临时状态全部清掉。
 *
 * 最容易忽略的是 members：@ 候选名单优先用它，不清就会把上个群的人
 * 列在当前群的 @ 列表里 —— 看起来能点，点进去是一串和本群无关的名字。
 */
watch(activeId, () => {
  replyTarget.value = null
  mentionOpen.value = false
  membersOpen.value = false
  inviteOpen.value = false
  inviteIds.value = []
  members.value = []
  receipts.value = []
})

// ---------------------------------------------------------------- 消息分组

interface MessageRow {
  msg: ChatMessage
  own: boolean
  /** 与上一条同一发送者，视觉上并入一组。 */
  continuation: boolean
  showName: boolean
}

const rows = computed<MessageRow[]>(() => {
  const list = activeMessages.value
  const isGroup = activeConversation.value?.kind === 'group'
  return list.map((msg, index) => {
    const prev = list[index - 1]
    const own = msg.senderId === myId.value
    const sameSender =
      prev !== undefined &&
      prev.senderId === msg.senderId &&
      prev.kind !== 'system' &&
      msg.kind !== 'system'
    return {
      msg,
      own,
      continuation: sameSender,
      showName: isGroup && !own && !sameSender,
    }
  })
})

// ---------------------------------------------------------------- 编辑 / 撤回

const editingId = ref<string | null>(null)
const editDraft = ref('')

function beginEdit(msg: ChatMessage): void {
  editingId.value = msg.id
  editDraft.value = msg.body ?? ''
}

function cancelEdit(): void {
  editingId.value = null
  editDraft.value = ''
}

async function submitEdit(msg: ChatMessage): Promise<void> {
  const body = editDraft.value.trim()
  if (!body || body === (msg.body ?? '')) {
    cancelEdit()
    return
  }
  // store 内部处理失败提示并更新本地消息，这里只需收尾。
  await chat.editMessage(msg.id, body)
  cancelEdit()
}

function onEditKeydown(event: KeyboardEvent, msg: ChatMessage): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void submitEdit(msg)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancelEdit()
  }
}

async function askRecall(msg: ChatMessage): Promise<void> {
  if (!window.confirm('确定撤回这条消息吗？撤回后双方都将无法再看到其内容。')) return
  // 失败提示由 store 统一处理。
  await chat.recallMessage(msg.id)
}

// ---------------------------------------------------------------- 输入区

const draft = ref('')
const composerEl = ref<HTMLTextAreaElement | null>(null)

/**
 * 正在回复哪条消息（不回复时为 null）。
 *
 * 只存 id 和一段展示用的名字，**不存正文副本**：正文以服务端返回的 `reply`
 * 快照为准，本地拼一份会在撤回/编辑后和真实内容对不上。
 */
const replyTarget = ref<{ id: string; senderName: string; preview: string } | null>(null)

function beginReply(msg: ChatMessage): void {
  if (msg.recalled || msg.kind === 'system') return
  replyTarget.value = {
    id: msg.id,
    senderName: msg.senderName,
    preview: msg.kind === 'file' ? `[文件] ${msg.body ?? ''}` : (msg.body ?? ''),
  }
  composerEl.value?.focus()
}

function cancelReply(): void {
  replyTarget.value = null
}

/** 点引用块跳到原消息：找不到就静默不动（它可能在还没加载的历史里）。 */
function jumpToMessage(id: string): void {
  const box = listEl.value
  const el = box?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.add('msg--flash')
  window.setTimeout(() => el.classList.remove('msg--flash'), 1200)
}

// ---- @ 提醒

const mentionOpen = ref(false)
const mentionQuery = ref('')
const mentionIndex = ref(0)

/**
 * @ 的候选名单。
 *
 * 优先用当前群的成员（成员面板打开过就有），没打开过就退化成全部联系人 ——
 * 后者会混进非群成员，但"提错人"最多是条文本，而"打不出 @"是功能不可用，
 * 两害相权取轻。真正的提醒判定在服务端按显示名做，不依赖这份名单。
 */
const mentionCandidates = computed<ChatContact[]>(() => {
  const q = mentionQuery.value.trim().toLowerCase()
  const pool = members.value.length > 0 ? members.value : chat.contacts
  return pool
    .filter((m) => m.id !== myId.value)
    .filter(
      (m) =>
        q === '' ||
        m.displayName.toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q),
    )
    .slice(0, 8)
})

/**
 * 光标前是否正在输入一个 @词。
 *
 * 只看"光标前最后一个字符起往前扫的一段"，而不是整段文本：
 * 否则你打完一句话再回头补个字，两处 @ 会互相干扰。
 */
function mentionTokenBeforeCaret(el: HTMLTextAreaElement): string | null {
  const caret = el.selectionStart ?? 0
  const before = el.value.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]{0,20})$/.exec(before)
  return match ? (match[1] ?? '') : null
}

function onDraftInput(event?: Event): void {
  const id = activeId.value
  if (id) chat.notifyTyping(id)

  const el = (event?.target as HTMLTextAreaElement | undefined) ?? composerEl.value
  if (!el || activeConversation.value?.kind !== 'group') {
    mentionOpen.value = false
    return
  }
  const token = mentionTokenBeforeCaret(el)
  if (token === null) {
    mentionOpen.value = false
    return
  }
  mentionQuery.value = token
  mentionIndex.value = 0
  mentionOpen.value = true
}

/** 选中某个成员：把它替换进光标处，带上名字后的空格。 */
function pickMention(contact: ChatContact): void {
  const el = composerEl.value
  mentionOpen.value = false
  if (!el) return
  const caret = el.selectionStart ?? draft.value.length
  const before = draft.value.slice(0, caret)
  const match = /(?:^|\s)@([^\s@]{0,20})$/.exec(before)
  if (!match) return
  // 保留 @ 前面那个分隔符（空格或行首）
  const head = before.slice(0, match.index + (match[0].startsWith(' ') ? 1 : 0))
  draft.value = `${head}@${contact.displayName} ${draft.value.slice(caret)}`
  void nextTick(() => {
    const pos = (head + `@${contact.displayName} `).length
    el.focus()
    el.setSelectionRange(pos, pos)
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (mentionOpen.value && mentionCandidates.value.length > 0) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const n = mentionCandidates.value.length
      mentionIndex.value =
        (mentionIndex.value + (event.key === 'ArrowDown' ? 1 : n - 1)) % n
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      const target = mentionCandidates.value[mentionIndex.value]
      if (target) {
        event.preventDefault()
        pickMention(target)
        return
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      mentionOpen.value = false
      return
    }
  }

  // 中文输入法组词时的 Enter 是在选词，不能当作发送。
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void handleSend()
  } else if (event.key === 'Escape' && replyTarget.value) {
    // Esc 取消引用，但不要连带清掉已打的字
    event.preventDefault()
    cancelReply()
  }
}

async function handleSend(): Promise<void> {
  const id = activeId.value
  const text = draft.value.trim()
  if (!id || !text) return
  const replyTo = replyTarget.value?.id ?? null
  try {
    await chat.sendText(id, text, replyTo)
  } catch {
    // 发送失败：store 已写入 chat.error 并弹提示，草稿原样保留，不用重打。
    return
  }
  // 成功后才清空（引用也一起清掉，否则下一条会莫名带着引用）。
  draft.value = ''
  replyTarget.value = null
  mentionOpen.value = false
  atBottom.value = true
  await nextTick()
  scrollToBottom()
}

/**
 * 把消息正文拆成"普通文字 / @提及"两段。
 *
 * 不做 Markdown，也不解析链接 —— 这里只需要把 @某人 标出来。
 * 判定"是不是 @我"用的是显示名精确相等，和服务端 unreadMentions 的口径一致，
 * 否则会出现"列表说有人@我，点进去一片平静"。
 */
function textParts(msg: ChatMessage): Array<{ text: string; mention: boolean; mine: boolean }> {
  const body = msg.body ?? ''
  const myName = auth.user?.displayName ?? ''
  const parts: Array<{ text: string; mention: boolean; mine: boolean }> = []
  const re = /@[^\s@]{1,24}/g
  let last = 0
  for (let m = re.exec(body); m !== null; m = re.exec(body)) {
    if (m.index > last) parts.push({ text: body.slice(last, m.index), mention: false, mine: false })
    parts.push({ text: m[0], mention: true, mine: m[0] === `@${myName}` })
    last = m.index + m[0].length
  }
  if (last < body.length) parts.push({ text: body.slice(last), mention: false, mine: false })
  return parts
}

const typingUsers = computed(() => {
  const id = activeId.value
  return id ? chat.typing[id] ?? [] : []
})

const typingText = computed(() => {
  const list = typingUsers.value
  const first = list[0]
  if (!first) return ''
  if (list.length === 1) return `${first.displayName} 正在输入…`
  return `${list.length} 人正在输入…`
})

// ---------------------------------------------------------------- 新建会话

const panelOpen = ref(false)
const panelTab = ref<'direct' | 'group'>('direct')
const groupTitle = ref('')
const selectedIds = ref<string[]>([])
const creating = ref(false)
const contactsLoading = ref(false)

async function openPanel(): Promise<void> {
  panelOpen.value = true
  panelTab.value = 'direct'
  groupTitle.value = ''
  selectedIds.value = []
  if (chat.contacts.length === 0) {
    contactsLoading.value = true
    try {
      await chat.loadContacts()
    } catch {
      // 失败时列表就是空的，界面会给出空状态。
    } finally {
      contactsLoading.value = false
    }
  }
}

function toggleContact(id: string): void {
  const index = selectedIds.value.indexOf(id)
  if (index >= 0) selectedIds.value.splice(index, 1)
  else selectedIds.value.push(id)
}

function onContactClick(contact: ChatContact): void {
  if (panelTab.value === 'direct') void pickDirect(contact)
  else toggleContact(contact.id)
}

async function pickDirect(contact: ChatContact): Promise<void> {
  if (creating.value) return
  creating.value = true
  try {
    // startDirect 内部已打开会话并返回会话 id；失败会抛出，store 已提示。
    const conversationId = await chat.startDirect(contact.id)
    panelOpen.value = false
    activateLocal(conversationId)
  } catch {
    // 失败时保持面板打开，方便重试。
  } finally {
    creating.value = false
  }
}

async function createGroup(): Promise<void> {
  const title = groupTitle.value.trim()
  if (!title || selectedIds.value.length === 0 || creating.value) return
  creating.value = true
  try {
    const conversationId = await chat.startGroup(title, [...selectedIds.value])
    panelOpen.value = false
    activateLocal(conversationId)
  } catch {
    // 失败时保持面板打开，方便重试。
  } finally {
    creating.value = false
  }
}

// ---------------------------------------------------------------- 成员面板

const membersOpen = ref(false)
const members = ref<ChatContact[]>([])
const receipts = ref<ChatReceipt[]>([])
const membersLoading = ref(false)
const membersError = ref('')

async function openMembers(): Promise<void> {
  const id = activeId.value
  if (!id) return
  membersOpen.value = true
  membersLoading.value = true
  membersError.value = ''
  try {
    const data = await api.chat.getConversation(id)
    members.value = data.members
    receipts.value = data.receipts
  } catch (err) {
    membersError.value = err instanceof ApiError ? err.message : '无法加载成员'
  } finally {
    membersLoading.value = false
  }
}

function memberReceipt(userId: string): ChatReceipt | null {
  return receipts.value.find((r) => r.userId === userId) ?? null
}

function memberRead(member: ChatContact): boolean {
  const list = activeMessages.value
  const last = list[list.length - 1]
  const receipt = memberReceipt(member.id)
  if (!last || !receipt) return false
  return receipt.lastReadSeq >= last.seq
}

// ---- 邀请成员（群聊）

const inviteOpen = ref(false)
const inviteIds = ref<string[]>([])
const inviting = ref(false)

/** 可邀请的人 = 联系人里还不是本群成员的（自己本来就排除在外）。 */
const inviteCandidates = computed<ChatContact[]>(() => {
  const inGroup = new Set(members.value.map((m) => m.id))
  return chat.contacts.filter((c) => !inGroup.has(c.id))
})

function openInvite(): void {
  inviteIds.value = []
  inviteOpen.value = true
  if (chat.contacts.length === 0) void chat.loadContacts()
}

function toggleInvite(id: string): void {
  const at = inviteIds.value.indexOf(id)
  if (at >= 0) inviteIds.value.splice(at, 1)
  else inviteIds.value.push(id)
}

async function submitInvite(): Promise<void> {
  const id = activeId.value
  if (!id || inviteIds.value.length === 0 || inviting.value) return
  inviting.value = true
  try {
    await chat.addMembers(id, inviteIds.value)
    // 重新拉一次成员：服务端返回的 members 才是权威的（含 role、在线状态）
    const data = await api.chat.getConversation(id)
    members.value = data.members
    receipts.value = data.receipts
    inviteOpen.value = false
    inviteIds.value = []
  } catch {
    // 失败提示由 store 统一弹，这里保持弹窗打开让用户重试
  } finally {
    inviting.value = false
  }
}

// ---- 退出群聊

const leaving = ref(false)

async function askLeave(): Promise<void> {
  const conv = activeConversation.value
  if (!conv || conv.kind !== 'group') return
  const ok = window.confirm(
    `退出「${conv.title}」？\n\n退出后这条会话会从你的列表里消失，` +
      `其他人会看到一条"你退出了群聊"的提示。想再回来只能让别人重新拉你。`,
  )
  if (!ok) return
  leaving.value = true
  try {
    await chat.leave(conv.id)
    membersOpen.value = false
  } catch {
    // 同上，store 已提示
  } finally {
    leaving.value = false
  }
}

// ---------------------------------------------------------------- 窄窗口

const rootEl = ref<HTMLElement | null>(null)
const narrow = ref(false)
const sidebarOpen = ref(true)
let resizeObserver: ResizeObserver | null = null
let focusScrollTimer: number | null = null

/**
 * 手机软键盘弹起时，让正在编辑的输入框（尤其是底部输入区）留在可视范围。
 *
 * iOS Safari 的 100dvh 不随键盘收缩，键盘只是盖在页面上；等到 focus 后布局稳定
 * 再把输入框滚进可视区，Android / iOS 都会自己把 visual viewport 平移过去。
 */
function onComposerFocus(): void {
  if (focusScrollTimer !== null) window.clearTimeout(focusScrollTimer)
  focusScrollTimer = window.setTimeout(() => {
    focusScrollTimer = null
    composerEl.value?.scrollIntoView({ block: 'nearest' })
  }, 300)
}

function onViewportResize(): void {
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    rootEl.value?.contains(active) &&
    (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')
  ) {
    active.scrollIntoView({ block: 'nearest' })
  }
}

function applyNarrow(isNarrow: boolean): void {
  if (isNarrow === narrow.value) return
  narrow.value = isNarrow
  // 变窄时默认收起列表，变宽时恢复常驻。
  sidebarOpen.value = !isNarrow
}

// ---------------------------------------------------------------- 生命周期

async function boot(): Promise<void> {
  // 两个请求内部都自己处理错误（写进 chat.error），这里不需要 try。
  await chat.loadConversations()
  // 联系人用于显示在线状态小圆点，顺手拉一次。
  await chat.loadContacts()
}

// ---------------------------------------------------------------- 桌面通知

const NOTIFY_PROMPT_KEY = 'wl.notify.offered'

/**
 * 第一次打开聊天时引导开启桌面通知。
 *
 * 为什么必须在这里问：`Notification.requestPermission()` 只在**用户手势的
 * 调用栈里**有效 —— 在"收到消息那一刻"调用会被浏览器直接忽略（Chrome 还会
 * 记下这次无手势申请）。用户在聊天窗口里点一下，是少数几个真正算手势的时机。
 *
 * 只问一次：同意、拒绝、或者没理它之后都不再提。同一句提示反复弹，用户只会
 * 学会无视它 —— 那比不提示更糟。
 */
function maybeOfferDesktopNotice(): void {
  if (notificationPermission() !== 'default') return
  try {
    if (localStorage.getItem(NOTIFY_PROMPT_KEY) === '1') return
    localStorage.setItem(NOTIFY_PROMPT_KEY, '1')
  } catch {
    // 隐私模式下存不住标记。那就干脆不问 —— 否则每次开窗都弹一遍同一个提示
    return
  }

  useUi().notify(
    'info',
    '切到别的窗口时也能收到提醒',
    '点这里开启桌面通知；不想开也没关系，未读数会显示在标签页标题上。',
    15000,
    {
      sound: 'notify',
      onClick: () => {
        void (async () => {
          const ui = useUi()
          const permission = await requestNotificationPermission()
          if (permission === 'granted') {
            ui.notify('success', '桌面通知已开启', '下次收到消息时会在系统通知里弹出来')
          } else if (permission === 'denied') {
            ui.notify(
              'warning',
              '通知被浏览器拦下了',
              '地址栏左侧的站点设置里可以手动允许；平时靠标签页标题的数字也能看到未读。',
            )
          }
        })()
      },
    },
  )
}

onMounted(() => {
  chat.connect()
  void boot()

  const initialId = props.win.args.conversationId
  if (typeof initialId === 'string' && initialId) selectConversation(initialId)

  maybeOfferDesktopNotice()

  if (typeof ResizeObserver !== 'undefined' && rootEl.value) {
    resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? rootEl.value?.clientWidth ?? 0
      applyNarrow(width < 620)
    })
    resizeObserver.observe(rootEl.value)
  }
  window.visualViewport?.addEventListener('resize', onViewportResize)
})

onBeforeUnmount(() => {
  // 刻意不断开 SSE：桌面外壳里窗口关了但应用还在，重开时应已连着。
  // 只清理本组件自己的定时器与观察器。
  resizeObserver?.disconnect()
  resizeObserver = null
  window.visualViewport?.removeEventListener('resize', onViewportResize)
  if (focusScrollTimer !== null) {
    window.clearTimeout(focusScrollTimer)
    focusScrollTimer = null
  }
  if (searchTimer !== null) {
    window.clearTimeout(searchTimer)
    searchTimer = null
  }
})
</script>

<template>
  <div ref="rootEl" class="chat" :data-window-id="props.win.id">
    <!-- 断线横幅：正常连接时整行不出现，不占位。恢复后自动收起（v-if 跟着 rt.connected） -->
    <div v-if="offline" class="chat__offline" role="status" aria-live="polite">
      <Icon name="wifi" :size="15" />
      <span class="chat__offline-text">连接已断开，正在重试… 这段时间收不到新消息</span>
    </div>

    <div class="chat__body">
      <!-- ------------------------------------------------ 会话列表 -->
      <aside
        class="chat__side"
        :class="{ 'chat__side--floating': narrow, 'chat__side--hidden': narrow && !sidebarOpen }"
      >
        <div class="chat__side-head">
          <div class="chat__search">
            <Icon name="search" :size="15" />
            <input
              v-model="searchQuery"
              class="chat__search-input selectable"
              type="text"
              placeholder="搜索消息"
              @input="onSearchInput"
            />
            <button
              v-if="searchQuery"
              class="wl-icon-btn chat__search-clear"
              title="清除搜索"
              @click="clearSearch"
            >
              <Icon name="close" :size="14" />
            </button>
          </div>
          <button class="wl-icon-btn chat__new" title="新建会话" @click="openPanel">
            <Icon name="plus" :size="17" />
          </button>
        </div>

        <div v-if="chat.totalUnread > 0" class="chat__total">
          <Icon name="info" :size="13" />
          <span>{{ chat.totalUnread }} 条未读</span>
        </div>

        <div v-if="chat.error && !panelOpen" class="chat__error">
          <Icon name="alert" :size="14" />
          <span class="chat__error-text selectable">{{ chat.error }}</span>
          <button class="wl-btn wl-btn--ghost" @click="boot">重试</button>
        </div>

        <div class="chat__side-body wl-scroll">
          <!-- 搜索结果 -->
          <template v-if="searchQuery.trim()">
            <div v-if="searching" class="chat__state">
              <span class="wl-spinner" />
              <span>正在搜索…</span>
            </div>
            <div v-else-if="searchHits.length === 0" class="chat__state">
              <span>没有匹配的消息</span>
            </div>
            <div v-else class="chat__results">
              <button
                v-for="hit in searchHits"
                :key="hit.messageId"
                class="hit"
                @click="selectConversation(hit.conversationId)"
              >
                <span class="hit__top">
                  <span class="hit__conv">{{ hit.conversationTitle }}</span>
                  <span class="hit__time">{{ formatTime(hit.createdAt) }}</span>
                </span>
                <span class="hit__body">
                  <span class="hit__sender">{{ hit.senderName }}：</span>{{ hit.body }}
                </span>
              </button>
            </div>
          </template>

          <!-- 会话列表 -->
          <template v-else>
            <div v-if="chat.loadingConversations" class="chat__state">
              <span class="wl-spinner" />
              <span>正在加载会话…</span>
            </div>
            <div v-else-if="conversations.length === 0" class="wl-empty chat__empty-small">
              <Icon name="users" :size="30" />
              <p class="chat__empty-title">还没有会话</p>
              <p class="chat__empty-hint">点右上角按钮发起单聊或群聊</p>
            </div>
            <div v-else class="chat__list">
              <button
                v-for="conv in conversations"
                :key="conv.id"
                class="conv"
                :class="{ 'conv--active': conv.id === activeId }"
                @click="selectConversation(conv.id)"
              >
                <span
                  class="conv__avatar"
                  :class="{ 'conv__avatar--group': conv.kind === 'group' }"
                >
                  <Icon v-if="conv.kind === 'group'" name="users" :size="16" />
                  <template v-else>{{ avatarChar(conv.title) }}</template>
                  <span
                    v-if="conv.kind === 'direct' && peerOnlineOf(conv)"
                    class="avatar__dot avatar__dot--on"
                  />
                </span>
                <span class="conv__main">
                  <span class="conv__row">
                    <span class="conv__name">{{ conv.title }}</span>
                    <!-- 未读里有人点名我：用 @ 而不是数字，一眼能和普通未读区分开 -->
                    <span v-if="conv.mentionUnread > 0" class="conv__at" title="有人在群里@你">
                      @
                    </span>
                    <span v-if="conv.lastMessage" class="conv__time">
                      {{ formatTime(conv.lastMessage.createdAt) }}
                    </span>
                  </span>
                  <span class="conv__row">
                    <span class="conv__preview">
                      {{ conv.lastMessage?.preview || '还没有消息' }}
                    </span>
                    <span v-if="conv.unread > 0" class="conv__badge">
                      {{ unreadLabel(conv.unread) }}
                    </span>
                  </span>
                </span>
              </button>
            </div>
          </template>
        </div>
      </aside>

      <!-- ------------------------------------------------ 消息区 -->
      <section class="chat__main">
        <template v-if="activeConversation">
          <header class="chat__head">
            <button
              v-if="narrow"
              class="wl-icon-btn chat__menu"
              title="会话列表"
              @click="sidebarOpen = !sidebarOpen"
            >
              <Icon name="menu" :size="17" />
            </button>
            <div class="chat__peer">
              <span class="chat__peer-name">{{ activeConversation.title }}</span>
              <span class="chat__peer-sub">
                <template v-if="activeConversation.kind === 'direct'">
                  <span class="online-dot" :class="{ 'online-dot--on': peerOnline }" />
                  <span>{{ peerOnline ? '在线' : '离线' }}</span>
                </template>
                <template v-else>{{ activeConversation.memberCount }} 名成员</template>
              </span>
            </div>
            <button class="wl-btn chat__members-btn" @click="openMembers">
              <Icon name="users" :size="15" />
              <span>查看成员</span>
            </button>
          </header>

          <div ref="listEl" class="chat__list wl-scroll" @scroll="onScroll">
            <div v-if="canLoadEarlier" class="chat__earlier">
              <button class="wl-btn wl-btn--ghost" @click="loadEarlier">
                <Icon name="arrow-up" :size="14" />
                <span>加载更早的消息</span>
              </button>
            </div>

            <div
              v-if="activeMessages.length === 0 && !chat.loadingMessages"
              class="wl-empty chat__empty-chat"
            >
              <Icon name="users" :size="34" />
              <p>还没有消息，说点什么吧</p>
            </div>

            <div
              v-for="row in rows"
              :key="row.msg.id"
              :data-msg-id="row.msg.id"
              class="msg"
              :class="{
                'msg--own': row.own,
                'msg--cont': row.continuation,
                'msg--system': row.msg.kind === 'system',
              }"
            >
              <!-- 系统消息：居中、小字、无气泡 -->
              <span v-if="row.msg.kind === 'system'" class="msg__system">
                {{ row.msg.body }}
              </span>

              <template v-else>
                <span
                  v-if="!row.own"
                  class="msg__avatar"
                  :class="{ 'msg__avatar--hide': row.continuation }"
                >
                  {{ avatarChar(row.msg.senderName) }}
                </span>

                <div class="msg__col">
                  <span v-if="row.showName" class="msg__sender">{{ row.msg.senderName }}</span>

                  <div class="msg__line">
                    <!-- 内联编辑 -->
                    <div v-if="editingId === row.msg.id" class="msg__edit">
                      <textarea
                        v-model="editDraft"
                        class="wl-textarea msg__edit-input selectable"
                        rows="2"
                        @keydown="onEditKeydown($event, row.msg)"
                      />
                      <div class="msg__edit-actions">
                        <button class="wl-btn wl-btn--primary" @click="submitEdit(row.msg)">
                          保存
                        </button>
                        <button class="wl-btn" @click="cancelEdit">取消</button>
                      </div>
                    </div>

                    <div
                      v-else
                      class="msg__bubble"
                      :class="{
                        'msg__bubble--own': row.own,
                        'msg__bubble--recalled': row.msg.recalled,
                      }"
                    >
                      <span v-if="row.msg.recalled" class="msg__recalled">消息已撤回</span>
                      <template v-else>
                        <!--
                          引用块。被引用的那条如果已撤回，服务端只给"原消息已撤回"，
                          这里也画成不可点的灰条 —— 否则点进去只会看到一条占位。
                        -->
                        <button
                          v-if="row.msg.reply"
                          class="msg__reply"
                          :class="{ 'msg__reply--gone': row.msg.reply.recalled }"
                          :disabled="row.msg.reply.recalled"
                          :title="row.msg.reply.recalled ? '引用的消息已不可见' : '跳到这条消息'"
                          @click="jumpToMessage(row.msg.reply.id)"
                        >
                          <span class="msg__reply-name">{{ row.msg.reply.senderName }}</span>
                          <span class="msg__reply-text">{{ row.msg.reply.preview }}</span>
                        </button>

                        <a
                          v-if="row.msg.kind === 'file'"
                          class="msg__file"
                          :href="api.downloadUrl(row.msg.fileNodeId ?? '')"
                          download
                        >
                          <span class="msg__file-icon"><Icon name="file" :size="20" /></span>
                          <span class="msg__file-main">
                            <span class="msg__file-name">{{ row.msg.body || '文件' }}</span>
                            <span class="msg__file-dl">下载</span>
                          </span>
                        </a>
                        <span v-else class="msg__text selectable">
                          <template v-for="(part, i) in textParts(row.msg)" :key="i">
                            <span
                              v-if="part.mention"
                              class="msg__at"
                              :class="{ 'msg__at--me': part.mine }"
                              >{{ part.text }}</span
                            >
                            <template v-else>{{ part.text }}</template>
                          </template>
                        </span>
                      </template>
                    </div>

                    <!--
                      悬停时才出现，避免一直占用视觉噪音。
                      "回复"对所有人的消息都开放（包括管理员对别人的）；
                      编辑/撤回仍然受权限约束：
                      管理员也能撤回别人的消息（服务端 recallMessage 已收 isAdmin），
                      但**编辑**仍只限本人 —— 改写别人的发言是不可接受的边界。
                    -->
                    <div v-if="!row.msg.recalled" class="msg__actions">
                      <button class="wl-icon-btn" title="回复" @click="beginReply(row.msg)">
                        <Icon name="reply" :size="14" />
                      </button>
                      <template v-if="row.own || auth.isAdmin">
                        <button
                          v-if="row.own && row.msg.kind === 'text'"
                          class="wl-icon-btn"
                          title="编辑"
                          @click="beginEdit(row.msg)"
                        >
                          <Icon name="rename" :size="14" />
                        </button>
                        <button
                          class="wl-icon-btn"
                          :title="row.own ? '撤回' : '以管理员身份撤回'"
                          @click="askRecall(row.msg)"
                        >
                          <Icon name="trash" :size="14" />
                        </button>
                      </template>
                    </div>
                  </div>

                  <span class="msg__meta">
                    <span>{{ formatTime(row.msg.createdAt) }}</span>
                    <span v-if="row.msg.editedAt">（已编辑）</span>
                  </span>
                </div>
              </template>
            </div>
          </div>

          <div class="chat__typing">
            <span v-if="typingText">{{ typingText }}</span>
          </div>

          <button
            v-if="!atBottom && activeMessages.length > 0"
            class="chat__to-bottom"
            title="回到最新"
            @click="jumpToLatest"
          >
            <Icon name="arrow-down" :size="16" />
          </button>

          <footer class="chat__composer">
            <!-- 引用条：提示"这条发出去会带上引用"，并给一个明确的撤销口 -->
            <div v-if="replyTarget" class="chat__reply">
              <span class="chat__reply-main">
                <span class="chat__reply-title">回复 {{ replyTarget.senderName }}</span>
                <span class="chat__reply-text">{{ replyTarget.preview }}</span>
              </span>
              <button class="wl-icon-btn" title="取消引用（Esc）" @click="cancelReply">
                <Icon name="close" :size="14" />
              </button>
            </div>

            <div class="chat__composer-row">
              <textarea
                ref="composerEl"
                v-model="draft"
                class="wl-textarea chat__input selectable"
                rows="1"
                enterkeyhint="send"
                placeholder="输入消息，Enter 发送，Shift+Enter 换行；群聊里输入 @ 可以点名"
                @input="onDraftInput"
                @keydown="onKeydown"
                @focus="onComposerFocus"
                @blur="mentionOpen = false"
              />
              <button
                class="wl-btn wl-btn--primary chat__send"
                :disabled="!draft.trim()"
                title="发送"
                @click="handleSend"
              >
                <Icon name="arrow-up" :size="16" />
              </button>
            </div>

            <!--
              @ 候选。用 mousedown.prevent 而不是 click：
              click 之前 textarea 会先失焦，失焦时上面那个 @blur 已经把列表关了，
              click 根本触发不到（这是最常见的一个"点了没反应"）。
            -->
            <div v-if="mentionOpen && mentionCandidates.length > 0" class="chat__mention">
              <button
                v-for="(candidate, i) in mentionCandidates"
                :key="candidate.id"
                class="mention"
                :class="{ 'mention--active': i === mentionIndex }"
                @pointerdown.prevent="pickMention(candidate)"
                @mouseenter="mentionIndex = i"
              >
                <span class="mention__name">{{ candidate.displayName }}</span>
                <span class="mention__user">@{{ candidate.username }}</span>
              </button>
            </div>
          </footer>
        </template>

        <!-- 没有选中会话 -->
        <div v-else class="chat__welcome">
          <button
            v-if="narrow"
            class="wl-icon-btn chat__menu"
            title="会话列表"
            @click="sidebarOpen = true"
          >
            <Icon name="menu" :size="17" />
          </button>
          <div class="wl-empty chat__welcome-inner">
            <Icon name="users" :size="44" />
            <p class="chat__welcome-title">
              {{ conversations.length ? '选择左边的会话开始聊天' : '还没有会话，点新建开始' }}
            </p>
            <p class="chat__welcome-hint">
              在左侧选择会话查看消息，或点"新建"发起单聊 / 群聊。
            </p>
            <button v-if="!narrow" class="wl-btn wl-btn--primary" @click="openPanel">
              <Icon name="plus" :size="15" />
              <span>新建会话</span>
            </button>
          </div>
        </div>
      </section>
    </div>

    <!-- 窄窗口下点击遮罩收起列表 -->
    <div v-if="narrow && sidebarOpen" class="chat__scrim" @click="sidebarOpen = false" />

    <!-- ------------------------------------------------ 新建会话面板 -->
    <div v-if="panelOpen" class="chat__modal" @click.self="panelOpen = false">
      <div class="chat__modal-card">
        <header class="chat__modal-head">
          <span>新建会话</span>
          <button class="wl-icon-btn" title="关闭" @click="panelOpen = false">
            <Icon name="close" :size="16" />
          </button>
        </header>

        <div class="chat__tabs">
          <button
            class="chat__tab"
            :class="{ 'chat__tab--active': panelTab === 'direct' }"
            @click="panelTab = 'direct'"
          >
            单聊
          </button>
          <button
            class="chat__tab"
            :class="{ 'chat__tab--active': panelTab === 'group' }"
            @click="panelTab = 'group'"
          >
            群聊
          </button>
        </div>

        <div class="chat__modal-body wl-scroll">
          <div v-if="contactsLoading" class="chat__state">
            <span class="wl-spinner" />
            <span>正在加载联系人…</span>
          </div>
          <div v-else-if="chat.contacts.length === 0" class="wl-empty">
            <Icon name="user" :size="28" />
            <p>没有其他成员</p>
          </div>
          <ul v-else class="contact-list">
            <li v-for="contact in chat.contacts" :key="contact.id">
              <button
                class="contact"
                :class="{ 'contact--chosen': panelTab === 'group' && selectedIds.includes(contact.id) }"
                :disabled="creating"
                @click="onContactClick(contact)"
              >
                <span
                  v-if="panelTab === 'group'"
                  class="contact__check"
                  :class="{ 'contact__check--on': selectedIds.includes(contact.id) }"
                >
                  <Icon v-if="selectedIds.includes(contact.id)" name="check" :size="12" />
                </span>
                <span class="contact__avatar">
                  {{ avatarChar(contact.displayName) }}
                  <span
                    class="avatar__dot"
                    :class="{ 'avatar__dot--on': contact.online }"
                  />
                </span>
                <span class="contact__name">{{ contact.displayName }}</span>
                <span class="contact__role">{{ roleLabel(contact.role) }}</span>
              </button>
            </li>
          </ul>
        </div>

        <footer v-if="panelTab === 'group'" class="chat__modal-foot">
          <input
            v-model="groupTitle"
            class="wl-input selectable"
            type="text"
            placeholder="群聊名称"
            maxlength="40"
          />
          <button
            class="wl-btn wl-btn--primary"
            :disabled="creating || !groupTitle.trim() || selectedIds.length === 0"
            @click="createGroup"
          >
            创建{{ selectedIds.length ? `（${selectedIds.length}）` : '' }}
          </button>
        </footer>
      </div>
    </div>

    <!-- ------------------------------------------------ 成员面板 -->
    <div v-if="membersOpen" class="chat__modal" @click.self="membersOpen = false">
      <div class="chat__modal-card">
        <header class="chat__modal-head">
          <span v-if="!inviteOpen">成员{{ members.length ? `（${members.length}）` : '' }}</span>
          <span v-else>邀请成员</span>
          <button class="wl-icon-btn" title="关闭" @click="membersOpen = false">
            <Icon name="close" :size="16" />
          </button>
        </header>

        <!-- 邀请视图：联系人里还没有进群的那些 -->
        <template v-if="inviteOpen">
          <div class="chat__modal-body wl-scroll">
            <div v-if="inviteCandidates.length === 0" class="wl-empty">
              <Icon name="users" :size="28" />
              <p>没有可邀请的联系人</p>
              <p class="chat__empty-hint">所有人都已经在这个群里了</p>
            </div>
            <ul v-else class="member-list">
              <li
                v-for="candidate in inviteCandidates"
                :key="candidate.id"
                class="member member--pick"
                @click="toggleInvite(candidate.id)"
              >
                <span class="member__check" :class="{ 'member__check--on': inviteIds.includes(candidate.id) }">
                  <Icon v-if="inviteIds.includes(candidate.id)" name="check" :size="12" />
                </span>
                <span class="member__avatar">{{ avatarChar(candidate.displayName) }}</span>
                <span class="member__name">{{ candidate.displayName }}</span>
                <span class="member__role">{{ roleLabel(candidate.role) }}</span>
              </li>
            </ul>
          </div>
          <footer class="chat__modal-foot">
            <button class="wl-btn" @click="inviteOpen = false">返回</button>
            <button
              class="wl-btn wl-btn--primary"
              :disabled="inviteIds.length === 0 || inviting"
              @click="submitInvite"
            >
              {{ inviting ? '正在添加…' : `添加${inviteIds.length ? `（${inviteIds.length}）` : ''}` }}
            </button>
          </footer>
        </template>

        <template v-else>
          <div class="chat__modal-body wl-scroll">
            <div v-if="membersLoading" class="chat__state">
              <span class="wl-spinner" />
              <span>正在加载成员…</span>
            </div>
            <div v-else-if="membersError" class="chat__modal-error">
              <Icon name="alert" :size="15" />
              <span class="selectable">{{ membersError }}</span>
            </div>
            <div v-else-if="members.length === 0" class="wl-empty">
              <Icon name="users" :size="28" />
              <p>没有成员信息</p>
            </div>
            <ul v-else class="member-list">
              <li v-for="member in members" :key="member.id" class="member">
                <span class="member__avatar">
                  {{ avatarChar(member.displayName) }}
                  <span
                    class="avatar__dot"
                    :class="{ 'avatar__dot--on': member.online }"
                  />
                </span>
                <span class="member__name">
                  {{ member.displayName }}
                  <span v-if="member.id === myId" class="member__self">（我）</span>
                </span>
                <span class="member__role">{{ roleLabel(member.role) }}</span>
                <span class="member__read" :class="{ 'member__read--done': memberRead(member) }">
                  {{ memberRead(member) ? '已读' : '未读' }}
                </span>
              </li>
            </ul>
          </div>

          <!-- 群聊才有这两件事可做；单聊里它们没有语义（也退不掉） -->
        <footer
            v-if="activeConversation?.kind === 'group' && !membersLoading && !membersError"
            class="chat__modal-foot chat__modal-foot--split"
          >
            <button class="wl-btn wl-btn--danger" :disabled="leaving" @click="askLeave">
              {{ leaving ? '正在退出…' : '退出群聊' }}
            </button>
            <button class="wl-btn wl-btn--primary" @click="openInvite">
              <Icon name="plus" :size="14" />
              <span>邀请成员</span>
            </button>
          </footer>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--text);
  background: var(--surface-1);
}

.chat__body {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
}

/* ---------------------------------------------------------------- 断线横幅 */

/* 用 warning 而不是 danger：连接断了但 EventSource 正在自己重试，是"暂时不对"，
   不是"出错了"；染成红色的错误条会让人以为消息发丢了要重发 */
.chat__offline {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  margin: var(--space-2) var(--space-2) 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  background: var(--warning-soft);
  color: var(--warning);
  font-size: var(--fs-caption);
  line-height: var(--lh-tight);
}

.chat__offline-text {
  flex: 1;
  min-width: 0;
}

/* ---------------------------------------------------------------- 侧栏 */

.chat__side {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 260px;
  min-width: 260px;
  background: var(--surface-2);
  border-right: 1px solid var(--border-subtle);
}

.chat__side--floating {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 30;
  width: min(260px, 86vw);
  min-width: 0;
  box-shadow: var(--shadow-popup);
  transform: translateX(0);
  transition: transform var(--dur) var(--ease-out);
}

.chat__side--hidden {
  transform: translateX(-100%);
}

.chat__side-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-2);
  border-bottom: 1px solid var(--border-subtle);
}

.chat__search {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-solid);
  color: var(--text-tertiary);
  transition: border-color var(--dur-fast) var(--ease-out);
}

.chat__search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.chat__search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
}

.chat__search-clear {
  width: 22px;
  height: 22px;
  flex: none;
}

.chat__new {
  flex: none;
}

.chat__total {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: none;
  padding: var(--space-2) var(--space-3);
  font-size: 12px;
  color: var(--accent);
  background: var(--accent-soft);
  border-bottom: 1px solid var(--border-subtle);
}

.chat__error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-2) var(--space-3);
  font-size: 12.5px;
  color: var(--danger);
  background: var(--danger-soft);
  border-bottom: 1px solid var(--border-subtle);
}

.chat__error-text {
  flex: 1;
  min-width: 0;
  line-height: 1.4;
}

.chat__side-body {
  flex: 1;
  min-height: 0;
}

.chat__state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-5);
  font-size: 13px;
  color: var(--text-tertiary);
}

.chat__empty-small {
  gap: var(--space-1);
  padding: var(--space-5) var(--space-3);
}

.chat__empty-small p {
  margin: 0;
}

.chat__empty-title {
  margin-top: var(--space-2);
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.chat__empty-hint {
  font-size: 12px;
}

/* ---------------------------------------------------------------- 会话项 */

.chat__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-1);
}

.conv {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  text-align: left;
  transition: background var(--dur-fast) var(--ease-out);
}

.conv:hover {
  background: var(--hover);
}

.conv--active {
  background: var(--selected);
}

.conv__avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-text);
  font-size: 15px;
  font-weight: 600;
}

.conv__avatar--group {
  background: var(--surface-3);
  color: var(--text-secondary);
}

.conv__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.conv__row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.conv__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv__time {
  flex: none;
  font-size: 11px;
  color: var(--text-tertiary);
}

.conv__preview {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conv__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-text);
  font-size: 11px;
  font-weight: 600;
}

/* 在线小圆点 */
.online-dot {
  display: inline-block;
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);
}

.online-dot--on {
  background: var(--success);
}

.avatar__dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--surface-2);
  background: var(--text-tertiary);
}

.avatar__dot--on {
  background: var(--success);
}

/* ---------------------------------------------------------------- 搜索结果 */

.chat__results {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-1);
}

.hit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  text-align: left;
}

.hit:hover {
  background: var(--hover);
}

.hit__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.hit__conv {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit__time {
  flex: none;
  font-size: 11px;
  color: var(--text-tertiary);
}

.hit__body {
  overflow: hidden;
  font-size: 12px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit__sender {
  color: var(--text-tertiary);
}

/* ---------------------------------------------------------------- 消息区 */

.chat__main {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--surface-1);
}

.chat__head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  min-height: 52px;
  padding: 4px var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
}

.chat__menu {
  flex: none;
}

.chat__peer {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.chat__peer-name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat__peer-sub {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.chat__members-btn {
  flex: none;
}

.chat__list {
  flex: 1;
  min-height: 0;
  padding: var(--space-3);
}

.chat__earlier {
  display: flex;
  justify-content: center;
  margin-bottom: var(--space-2);
}

.chat__empty-chat {
  margin: auto;
}

/* ---------------------------------------------------------------- 单条消息 */

.msg {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

/* 同一人连续发言：收紧间距，形成一组 */
.msg--cont {
  margin-top: 2px;
}

.msg--own {
  flex-direction: row-reverse;
}

.msg--system {
  justify-content: center;
}

.msg__system {
  align-self: center;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--surface-2);
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.msg__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: flex-end;
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 600;
}

.msg__avatar--hide {
  visibility: hidden;
}

.msg__col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: min(560px, 76%);
  min-width: 0;
}

.msg--own .msg__col {
  align-items: flex-end;
}

.msg__sender {
  padding: 0 var(--space-1);
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.msg__line {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: var(--space-1);
}

.msg--own .msg__line {
  flex-direction: row-reverse;
}

.msg__bubble {
  min-width: 0;
  max-width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  background: var(--surface-2);
  font-size: 13.5px;
  line-height: 1.5;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.msg__bubble--own {
  border-color: transparent;
  background: var(--accent);
  color: var(--accent-text);
}

.msg__bubble--recalled {
  border-style: dashed;
  background: var(--surface-2);
  color: var(--text-tertiary);
}

.msg__recalled {
  font-size: 12.5px;
  font-style: italic;
}

.msg__text {
  word-break: break-word;
  white-space: pre-wrap;
}

.msg__meta {
  display: flex;
  gap: var(--space-1);
  padding: 0 var(--space-1);
  font-size: 11px;
  color: var(--text-tertiary);
}

.msg__actions {
  display: flex;
  gap: 2px;
  align-self: center;
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out);
}

.msg:hover .msg__actions,
.msg:focus-within .msg__actions {
  opacity: 1;
}

.msg__actions .wl-icon-btn {
  width: 26px;
  height: 26px;
}

/* 文件卡片 */
.msg__file {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
  min-width: 0;
  color: inherit;
  text-decoration: none;
}

.msg__file:hover {
  text-decoration: none;
}

.msg__file-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-sm);
  background: var(--hover);
}

.msg__file-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.msg__file-name {
  max-width: min(260px, 60vw);
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.msg__file-dl {
  font-size: 11.5px;
  opacity: 0.85;
}

/* 内联编辑 */
.msg__edit {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: min(220px, 100%);
  max-width: 100%;
}

.msg__edit-input {
  width: 100%;
  min-height: 56px;
}

.msg__edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

/* ---------------------------------------------------------------- 输入区 */

.chat__typing {
  flex: none;
  min-height: 18px;
  padding: 0 var(--space-4);
  font-size: 12px;
  color: var(--text-tertiary);
}

.chat__to-bottom {
  position: absolute;
  right: var(--space-4);
  bottom: calc(104px + env(safe-area-inset-bottom));
  z-index: 5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface-raised);
  color: var(--text);
  box-shadow: var(--shadow-popup);
}

.chat__composer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex: none;
  min-width: 0;
  padding: var(--space-3);
  padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom));
  background: var(--surface-2);
  border-top: 1px solid var(--border-subtle);
}

/* 输入行本身仍是"输入框 + 发送键"的横排，外面那层只是给它加引用条和 @ 候选 */
.chat__composer-row {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  min-width: 0;
}

.chat__input {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  max-height: 140px;
  resize: none;
  line-height: 1.5;
}

.chat__send {
  flex: none;
  width: 40px;
  height: 40px;
  padding: 0;
}

/* ---------------------------------------------------------------- 空状态 */

.chat__welcome {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 0;
}

.chat__welcome-inner {
  gap: var(--space-2);
}

.chat__welcome-title {
  margin: var(--space-2) 0 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-secondary);
}

.chat__welcome-hint {
  margin: 0 0 var(--space-3);
  font-size: 12.5px;
}

/* 窄窗口遮罩：压住消息区，让浮层列表浮在其上 */
.chat__scrim {
  position: absolute;
  inset: 0;
  z-index: 20;
  background: var(--surface-1);
}

/* ---------------------------------------------------------------- 弹窗 */

.chat__modal {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom));
  background: var(--surface-1);
}

.chat__modal-card {
  display: flex;
  flex-direction: column;
  width: min(420px, 100%);
  max-height: min(520px, 100%);
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  background: var(--surface-raised);
  box-shadow: var(--shadow-popup);
}

.chat__modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-subtle);
  font-size: 13.5px;
  font-weight: 600;
}

.chat__tabs {
  display: flex;
  gap: var(--space-1);
  flex: none;
  padding: var(--space-2) var(--space-3) 0;
}

.chat__tab {
  flex: 1;
  height: 32px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: 13px;
  transition: background var(--dur-fast) var(--ease-out);
}

.chat__tab--active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.chat__modal-body {
  flex: 1;
  min-height: 0;
  padding: var(--space-2);
}

.chat__modal-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-3);
  border-top: 1px solid var(--border-subtle);
}

.chat__modal-foot .wl-input {
  flex: 1 1 140px;
  min-width: 0;
  width: auto;
}

.chat__modal-foot .wl-btn {
  flex: 0 0 auto;
}

.chat__modal-error {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  font-size: 12.5px;
  color: var(--danger);
}

/* 联系人与成员列表 */
.contact-list,
.member-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.contact {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  text-align: left;
}

.contact:hover {
  background: var(--hover);
}

.contact--chosen {
  background: var(--selected);
}

.contact:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.contact__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 18px;
  height: 18px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  color: var(--accent-text);
}

.contact__check--on {
  border-color: var(--accent);
  background: var(--accent);
}

.contact__avatar,
.member__avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
}

.contact__name,
.member__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.contact__role,
.member__role {
  flex: none;
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.member {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
}

.member__self {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.member__read {
  flex: none;
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.member__read--done {
  color: var(--success);
}

/* ------------------------------------------------ 引用回复 / @ 提醒 / 成员管理 */

/* 会话列表里的"有人@你"标记 */
.conv__at {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  margin-left: 2px;
  border-radius: 50%;
  background: var(--danger);
  color: #fff;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
}

/* 气泡里的引用块 */
.msg__reply {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  margin-bottom: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: none;
  border-left: 2px solid var(--accent);
  border-radius: var(--radius-sm);
  background: var(--hover);
  color: var(--text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.msg__bubble--own .msg__reply {
  /* 自己的气泡是实心强调色，浅底引用块会糊在一起，换成半透明白 */
  border-left-color: var(--accent-text);
  background: rgb(255 255 255 / 22%);
  color: var(--accent-text);
}

.msg__reply:hover:not(:disabled) {
  background: var(--pressed);
}

.msg__reply--gone {
  border-left-color: var(--border-strong);
  color: var(--text-tertiary);
  cursor: default;
}

.msg__reply-name {
  font-size: 11.5px;
  font-weight: 600;
}

.msg__reply-text {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 正文里的 @提及 */
.msg__at {
  padding: 0 2px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.msg__bubble--own .msg__at {
  background: rgb(255 255 255 / 26%);
  color: var(--accent-text);
}

.msg__at--me {
  background: var(--warning-soft);
  color: var(--warning);
}

/* 从引用块跳过来时闪一下，告诉用户"就是这条" */
.msg--flash .msg__bubble {
  animation: msg-flash 1.2s var(--ease-out);
}

@keyframes msg-flash {
  0%,
  40% {
    box-shadow: 0 0 0 2px var(--accent-line);
  }

  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

/* 输入区上方的引用条 */
.chat__reply {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-left: 2px solid var(--accent);
  border-radius: var(--radius-sm);
  background: var(--surface-3);
}

.chat__reply-main {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
}

.chat__reply-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--accent);
}

.chat__reply-text {
  overflow: hidden;
  font-size: 12px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* @ 候选浮层：贴着输入行上沿，不遮挡正在打的字 */
.chat__mention {
  position: absolute;
  bottom: calc(100% + var(--space-1));
  left: var(--space-3);
  z-index: 5;
  display: flex;
  width: min(260px, calc(100% - 24px));
  max-height: min(220px, 40vh);
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface-raised);
  box-shadow: var(--shadow-popup);
}

.chat__composer {
  position: relative;
}

.mention {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  width: 100%;
  padding: 5px var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.mention--active,
.mention:hover {
  background: var(--hover);
}

.mention__user {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

/* 成员面板：邀请与退出 */
.chat__modal-foot--split {
  justify-content: space-between;
}

.member--pick {
  cursor: pointer;
}

.member--pick:hover {
  background: var(--hover);
}

.member__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 18px;
  height: 18px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  color: var(--accent-text);
}

.member__check--on {
  border-color: var(--accent);
  background: var(--accent);
}

/* ---------------------------------------------------------------- 窄屏（手机）

   侧栏在 <620px 已经切成浮层（narrow），这里继续收窄头栏/输入区/弹窗的内边距，
   并让长消息、附件卡片和 @ 候选在 320px 宽下也不撑破容器。 */
@media (max-width: 520px) {
  .chat__head {
    gap: 6px;
    padding: 4px 8px;
  }

  .chat__members-btn {
    padding: 0 8px;
  }

  .chat__side-head {
    padding: 6px 8px;
  }

  .chat__offline {
    margin: 6px 8px 0;
    padding: 6px 10px;
  }

  .chat__list {
    padding: 8px;
  }

  .chat__typing {
    padding: 0 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chat__composer {
    gap: 6px;
    padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
  }

  .chat__to-bottom {
    right: 8px;
    bottom: calc(88px + env(safe-area-inset-bottom));
  }

  .msg__col {
    max-width: min(560px, 82%);
  }

  .chat__mention {
    left: 8px;
    right: 8px;
    width: auto;
    max-height: min(220px, 35vh);
  }

  .chat__modal {
    padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
  }

  .chat__modal-card {
    width: 100%;
    max-height: 100%;
    border-radius: var(--radius);
  }

  .chat__modal-head {
    padding: 8px 8px 8px 12px;
  }

  .chat__tabs {
    padding: 6px 8px 0;
  }

  .chat__tab {
    height: auto;
    min-height: 36px;
    padding: 6px 8px;
  }

  .chat__modal-body {
    padding: 6px;
  }

  .chat__modal-foot {
    padding: 8px;
  }
}

/* 横屏手机（高度很矮）：压缩头栏与输入区，把消息区留出来 */
@media (max-height: 500px) {
  .chat__head {
    min-height: 44px;
  }

  .chat__list {
    padding: 6px 8px;
  }

  .chat__composer {
    gap: 4px;
    padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
  }

  .chat__typing {
    min-height: 14px;
  }

  .chat__input {
    min-height: 36px;
    max-height: 80px;
  }

  .chat__to-bottom {
    bottom: calc(70px + env(safe-area-inset-bottom));
  }

  .chat__modal {
    padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
  }

  .chat__modal-card {
    max-height: 100%;
  }

  .chat__modal-head {
    padding: 6px 8px 6px 12px;
  }

  .chat__modal-body {
    padding: 4px 6px;
  }

  .chat__modal-foot {
    padding: 6px 8px;
  }
}

/* 触屏设备：hover 才出现的消息操作在手机上永远摸不到，直接常显并给足触控尺寸；
   触屏输入框 16px 防止 iOS 聚焦时自动放大页面。 */
@media (pointer: coarse), (hover: none) {
  .chat__search {
    height: 36px;
  }

  .chat__search-input,
  .chat__input {
    font-size: 16px;
  }

  .chat__input {
    min-height: 44px;
  }

  .chat__send {
    width: 44px;
    height: 44px;
  }

  .chat__tab {
    height: auto;
    min-height: 40px;
  }

  .contact {
    min-height: 48px;
  }

  .member {
    min-height: 44px;
  }

  .mention {
    min-height: 40px;
    padding: 8px 10px;
  }

  /* 常显操作条放到气泡下面，否则气泡会被三枚 36px 按钮挤成细条 */
  .msg__line,
  .msg--own .msg__line {
    flex-direction: column;
    gap: 2px;
  }

  .msg__line {
    align-items: flex-start;
  }

  .msg--own .msg__line {
    align-items: flex-end;
  }

  .msg__col {
    max-width: min(560px, 86%);
  }

  .msg__actions {
    align-self: flex-end;
    opacity: 1;
  }

  .msg__actions .wl-icon-btn {
    width: 36px;
    height: 36px;
  }
}
</style>
