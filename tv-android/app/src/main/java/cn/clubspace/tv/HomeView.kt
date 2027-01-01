package cn.clubspace.tv

import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * 听歌房主界面（原生 View，无 WebView）。
 *
 * 顶栏 5 个页签（正在播放 / 队列 / 歌单 / 在线曲库 / 文件），焦点在页签上左右
 * 移动即切换页签，按 OK 或下方向键进入内容区；底部显示按键提示与操作反馈。
 */
class HomeView(
    private val host: MainActivity,
    private val controller: MusicController,
) : LinearLayout(host), MusicController.Listener {

    private val tabLabels = listOf("正在播放", "队列", "歌单", "在线曲库", "文件")
    private val tabViews = ArrayList<TextView>()
    private var tabIndex = 0

    /** 关闭屏幕键盘恢复焦点期间为 true：此时系统给的焦点回退不应触发页签自动切换。 */
    var suppressTabFocus = false

    private val content = FrameLayout(host)
    private val nowPanel = NowPanel()
    private val queuePanel = QueuePanel()
    private val playlistsPanel = PlaylistsPanel()
    private val onlinePanel = OnlinePanel()
    private val filesPanel = FilesPanel()
    private val panels: List<Panel> = listOf(nowPanel, queuePanel, playlistsPanel, onlinePanel, filesPanel)

    private val roomBadge: TextView
    private val toastView: TextView
    private var toastRunnable: Runnable? = null
    private val main = Handler(Looper.getMainLooper())

    init {
        orientation = VERTICAL
        setBackgroundColor(Ui.BG)

        // ---------------------------------------------------------------- 顶栏
        val top = LinearLayout(host).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(host, 28f), Ui.dp(host, 14f), Ui.dp(host, 28f), Ui.dp(host, 6f))
        }
        top.addView(Ui.text(host, "社团空间", 26f, Ui.FG, bold = true))
        top.addView(View(host), LayoutParams(Ui.dp(host, 14f), 1))
        val dramaBtn = Ui.button(host, "短剧", primary = false, sp = 19f).apply {
            id = View.generateViewId()
            setOnClickListener { host.showDrama() }
        }
        top.addView(dramaBtn)
        val castBtn = Ui.button(host, "投屏", primary = false, sp = 19f).apply {
            id = View.generateViewId()
            setOnClickListener { host.showCast() }
        }
        top.addView(castBtn)
        top.addView(View(host), LayoutParams(Ui.dp(host, 14f), 1))

        tabLabels.forEachIndexed { index, label ->
            val tv = TextView(host).apply {
                text = label
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 21f)
                gravity = Gravity.CENTER
                isFocusable = true
                isClickable = true
                setPadding(Ui.dp(host, 20f), Ui.dp(host, 10f), Ui.dp(host, 20f), Ui.dp(host, 10f))
                layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    setMargins(Ui.dp(host, 4f), 0, Ui.dp(host, 4f), 0)
                }
                setOnFocusChangeListener { _, hasFocus ->
                    if (hasFocus && !suppressTabFocus) selectTab(index)
                }
                setOnClickListener {
                    selectTab(index)
                    panels[index].firstFocus()?.requestFocus()
                }
                setOnKeyListener { _, keyCode, event ->
                    if (event.action == KeyEvent.ACTION_DOWN && keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                        val f = panels[tabIndex].firstFocus()
                        if (f != null) {
                            f.requestFocus()
                            true
                        } else false
                    } else false
                }
            }
            tabViews.add(tv)
            top.addView(tv)
        }
        top.addView(View(host), LayoutParams(0, 1, 1f))
        roomBadge = Ui.text(host, "连接中…", 17f, Ui.MUTED)
        top.addView(roomBadge)
        addView(top)

        // ---------------------------------------------------------------- 内容区
        addView(content, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
        for (p in panels) {
            content.addView(p, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            p.visibility = GONE
        }

        // ---------------------------------------------------------------- 底部提示
        val bottom = LinearLayout(host).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(host, 28f), Ui.dp(host, 4f), Ui.dp(host, 28f), Ui.dp(host, 12f))
        }
        bottom.addView(
            Ui.text(host, "方向键选择 · OK 确认 · 返回退出 · 菜单键重新对时", 15f, Ui.MUTED),
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f),
        )
        toastView = Ui.text(host, "", 18f, Ui.OK).apply { gravity = Gravity.END }
        bottom.addView(toastView)
        addView(bottom)

        selectTab(0, force = true)
    }

    /** 进入首页时的初始焦点：第一个页签（顶栏左侧「短剧」按钮需按 ← 才能到达）。 */
    fun requestInitialFocus() {
        val go = {
            if (!tabViews[0].requestFocus()) panels[tabIndex].firstFocus()?.requestFocus()
        }
        go()
        // 首次布局完成前设置的焦点可能被系统的「默认第一个可聚焦视图」覆盖（现在的第一个是「短剧」按钮），布局后再补一次
        post { go() }
    }

    /** 从短剧返回后恢复焦点：回到离开时所在的页签。 */
    fun restoreFocusAfterDrama() {
        tabViews[tabIndex].requestFocus()
    }

    /** 从投屏返回后恢复焦点：回到离开时所在的页签。 */
    fun restoreFocusAfterCast() {
        tabViews[tabIndex].requestFocus()
    }

    // ---------------------------------------------------------------- 页签

    private fun updateTabs() {
        for (i in tabViews.indices) {
            val tv = tabViews[i]
            val selected = i == tabIndex
            tv.setTextColor(if (selected) android.graphics.Color.WHITE else Ui.MUTED)
            tv.setBackground(Ui.pillBg(host, if (selected) Ui.ACCENT else Ui.ITEM, if (selected) null else Ui.STROKE))
        }
    }

    private fun selectTab(index: Int, force: Boolean = false) {
        if (!force && index == tabIndex) return
        tabIndex = index
        updateTabs()
        host.hideIme()
        for (i in panels.indices) {
            panels[i].visibility = if (i == index) View.VISIBLE else View.GONE
        }
        panels[index].onEnter()
    }

    fun handleBack(): Boolean {
        if (panels[tabIndex].onBack()) return true
        if (tabIndex != 0) {
            selectTab(0)
            tabViews[0].requestFocus()
            return true
        }
        return false
    }

    fun showToast(text: String, error: Boolean) {
        toastView.text = text
        toastView.setTextColor(if (error) Ui.DANGER else Ui.OK)
        toastRunnable?.let { main.removeCallbacks(it) }
        val r = Runnable { toastView.text = "" }
        toastRunnable = r
        main.postDelayed(r, 4200)
    }

    // ---------------------------------------------------------------- 控制器回调（主线程）

    override fun onRoom(room: RoomView?) {
        val inRoom = room?.inRoom == true
        roomBadge.text = when {
            room == null -> "连接中…"
            inRoom -> "在厅 ${room.members.size} 人"
            else -> "未加入听歌房"
        }
        for (p in panels) p.onRoom(room)
    }

    override fun onPlayback() {
        nowPanel.refresh()
    }

    override fun onToast(text: String, error: Boolean) {
        showToast(text, error)
    }

    override fun onSessionExpired() {
        host.onSessionExpired()
    }

    // ---------------------------------------------------------------- 面板基类

    private abstract inner class Panel : FrameLayout(host) {
        abstract fun onEnter()
        open fun onRoom(room: RoomView?) {}
        open fun firstFocus(): View? = firstFocusable(this)
        open fun onBack(): Boolean = false

        protected fun message(text: String, color: Int = Ui.MUTED): TextView =
            Ui.text(host, text, 22f, color).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(0, Ui.dp(host, 56f), 0, 0)
            }

        protected fun firstFocusableIn(parent: ViewGroup): View? = firstFocusable(parent)
    }

    // ================================================================ 正在播放

    private inner class NowPanel : Panel() {
        private val cover = CoverView(host)
        private val title = Ui.text(host, "", 34f, Ui.FG, bold = true).apply {
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        private val meta = Ui.text(host, "", 19f, Ui.MUTED)
        private val state = Ui.text(host, "", 21f, Ui.OK)
        private val progress = ProgressLine(host)
        private val timePos = Ui.text(host, "00:00", 18f, Ui.MUTED)
        private val timeDur = Ui.text(host, "00:00", 18f, Ui.MUTED)
        private val joinBtn = Ui.button(host, "加入听歌房", primary = true, sp = 22f)
        private val toggleBtn = Ui.button(host, "暂停", sp = 20f)
        private val nextBtn = Ui.button(host, "下一首", sp = 20f)
        private val volDownBtn = Ui.button(host, "音量 −", sp = 20f)
        private val volUpBtn = Ui.button(host, "音量 ＋", sp = 20f)
        private val muteBtn = Ui.button(host, "静音", sp = 20f)

        init {
            setPadding(Ui.dp(host, 56f), Ui.dp(host, 14f), Ui.dp(host, 56f), Ui.dp(host, 8f))
            val row = LinearLayout(host).apply { orientation = HORIZONTAL }
            addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

            cover.layoutParams = LayoutParams(Ui.dp(host, 300f), Ui.dp(host, 300f))
            row.addView(cover)

            val right = LinearLayout(host).apply {
                orientation = VERTICAL
                setPadding(Ui.dp(host, 40f), Ui.dp(host, 6f), 0, 0)
            }
            row.addView(right, LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))

            right.addView(title)
            right.addView(meta, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(host, 10f) })
            right.addView(state, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(host, 18f) })

            val progRow = LinearLayout(host).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            progRow.addView(progress, LayoutParams(0, Ui.dp(host, 10f), 1f))
            timePos.setPadding(Ui.dp(host, 16f), 0, 0, 0)
            progRow.addView(timePos)
            timeDur.setPadding(Ui.dp(host, 10f), 0, 0, 0)
            progRow.addView(timeDur)
            right.addView(progRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(host, 22f) })

            val controls = LinearLayout(host).apply { orientation = HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            joinBtn.setOnClickListener { controller.join() }
            toggleBtn.setOnClickListener { controller.togglePlay() }
            nextBtn.setOnClickListener { controller.skip() }
            volDownBtn.setOnClickListener { controller.adjustVolume(-0.05f) }
            volUpBtn.setOnClickListener { controller.adjustVolume(0.05f) }
            muteBtn.setOnClickListener { controller.toggleMute() }
            controls.addView(joinBtn)
            controls.addView(toggleBtn)
            controls.addView(nextBtn)
            controls.addView(volDownBtn)
            controls.addView(volUpBtn)
            controls.addView(muteBtn)
            right.addView(controls, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(host, 26f) })

            right.addView(
                Ui.text(host, "媒体键：播放/暂停、下一首、上一首（从头播）、快进/快退 ±15 秒\n频道 ±：音量 · 静音键：静音", 15f, Ui.MUTED).apply {
                    setPadding(0, Ui.dp(host, 18f), 0, 0)
                    setLineSpacing(Ui.dp(host, 3f).toFloat(), 1f)
                },
                LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
            )
        }

        override fun onEnter() {
            controller.refreshRoom()
            refresh()
        }

        override fun onRoom(room: RoomView?) {
            refresh()
        }

        override fun firstFocus(): View = if (controller.room?.inRoom == true) toggleBtn else joinBtn

        fun refresh() {
            val r = controller.room
            val np = r?.nowPlaying
            val inRoom = r?.inRoom == true

            joinBtn.visibility = if (inRoom) View.GONE else View.VISIBLE
            val showControls = inRoom
            toggleBtn.visibility = if (showControls) View.VISIBLE else View.GONE
            nextBtn.visibility = if (showControls) View.VISIBLE else View.GONE
            volDownBtn.visibility = if (showControls) View.VISIBLE else View.GONE
            volUpBtn.visibility = if (showControls) View.VISIBLE else View.GONE
            muteBtn.visibility = if (showControls) View.VISIBLE else View.GONE

            muteBtn.text = if (controller.muted) "取消静音" else "静音"

            if (np == null) {
                cover.setTrack(null)
                title.text = if (inRoom) "现在没有在放的歌" else "未加入听歌房"
                meta.text = if (inRoom) "去「在线曲库 / 歌单 / 文件」排一首，马上就能听"
                else "按「加入听歌房」后与全厅同步播放"
                state.text = ""
                toggleBtn.text = "暂停"
                progress.fraction = 0f
                timePos.text = "00:00"
                timeDur.text = "00:00"
                return
            }

            cover.setTrack(np.name)
            title.text = np.name
            meta.text = "由 ${np.startedByName} 点播 · " + if (np.source == "online") "在线曲库" else "文件曲库"

            val stateText: String
            val stateColor: Int
            when {
                !inRoom -> {
                    stateText = "厅里正在播放（你还没加入）"
                    stateColor = Ui.MUTED
                }
                !controller.clockReady -> {
                    stateText = "正在对时…"
                    stateColor = Ui.WARN
                }
                controller.buffering -> {
                    stateText = "缓冲中…"
                    stateColor = Ui.WARN
                }
                controller.audioError != null -> {
                    stateText = controller.audioError!!
                    stateColor = Ui.DANGER
                }
                np.paused -> {
                    stateText = "已暂停" + (np.pausedByName?.let { " · 由 $it 暂停" } ?: "")
                    stateColor = Ui.WARN
                }
                else -> {
                    stateText = "播放中 · 全厅同步"
                    stateColor = Ui.OK
                }
            }
            state.text = stateText
            state.setTextColor(stateColor)
            toggleBtn.text = if (np.paused) "继续播放" else "暂停"

            val pos = if (np.paused) np.positionMs else controller.displayPositionMs()
            val dur = controller.durationMs
            timePos.text = Ui.formatTime(pos)
            timeDur.text = if (dur > 0) Ui.formatTime(dur) else "--:--"
            progress.fraction = if (dur > 0) pos.toFloat() / dur.toFloat() else 0f
        }
    }

    // ================================================================ 队列

    private inner class QueuePanel : Panel() {
        private val box = LinearLayout(host).apply { orientation = VERTICAL }
        private var sig = ""
        private var pendingId: String? = null
        private var pendingRow: RowView? = null
        private var pendingOrigin: String = ""
        private val clearPending = Runnable {
            pendingId = null
            pendingRow?.let { if (it.parent != null) it.setSub(pendingOrigin, Ui.MUTED) }
            pendingRow = null
        }

        init {
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 8f), Ui.dp(host, 40f), Ui.dp(host, 4f))
            val scroll = ScrollView(host).apply { isFocusable = false }
            scroll.addView(box)
            addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }

        override fun onEnter() {
            controller.refreshRoom()
        }

        override fun onRoom(room: RoomView?) {
            val q = room?.queue ?: emptyList()
            val s = q.joinToString("|") { "${it.id}:${it.name}:${it.addedByName}" }
            if (s == sig) return
            sig = s
            rebuild(q)
        }

        override fun firstFocus(): View? {
            for (i in 0 until box.childCount) {
                val c = box.getChildAt(i)
                if (c.isFocusable) return c
            }
            return null
        }

        private fun rebuild(q: List<QueueItem>) {
            val focused = host.currentFocus
            val hadFocus = Ui.isFocusInside(focused, box)
            val oldIndex = if (hadFocus) box.indexOfChild(focused) else -1

            main.removeCallbacks(clearPending)
            pendingId = null
            pendingRow = null
            box.removeAllViews()

            if (q.isEmpty()) {
                box.addView(message("队列是空的\n去「在线曲库 / 歌单 / 文件」排一首吧"), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
                if (hadFocus) tabViews[tabIndex].requestFocus()
                return
            }
            q.forEachIndexed { idx, item ->
                val row = RowView(host, "${idx + 1}. ${item.name}", "由 ${item.addedByName} 排入 · 按 OK 撤下")
                row.setOnClickListener { onRowClick(item, row) }
                box.addView(row)
            }
            if (hadFocus) {
                val target = box.getChildAt(oldIndex.coerceIn(0, box.childCount - 1))
                target?.requestFocus()
            }
        }

        private fun onRowClick(item: QueueItem, row: RowView) {
            if (pendingId == item.id) {
                main.removeCallbacks(clearPending)
                pendingId = null
                pendingRow = null
                row.setSub("正在撤下…", Ui.MUTED)
                controller.removeQueued(item.id, item.name)
            } else {
                pendingRow?.let { if (it.parent != null) it.setSub(pendingOrigin, Ui.MUTED) }
                pendingId = item.id
                pendingRow = row
                pendingOrigin = "由 ${item.addedByName} 排入 · 按 OK 撤下"
                row.setSub("再按一次撤下（3 秒内有效）", Ui.WARN)
                main.removeCallbacks(clearPending)
                main.postDelayed(clearPending, 3000)
            }
        }
    }

    // ================================================================ 歌单

    private inner class PlaylistsPanel : Panel() {
        private val listScroll = ScrollView(host).apply { isFocusable = false }
        private val listBox = LinearLayout(host).apply { orientation = VERTICAL }
        private val detailBox = LinearLayout(host).apply { orientation = VERTICAL }

        private var detail: PlaylistDetail? = null
        private var listSig = ""
        private var listMessage: Pair<String, Int>? = null

        init {
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 8f), Ui.dp(host, 40f), Ui.dp(host, 4f))
            listScroll.addView(listBox)
            addView(listScroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            detailBox.visibility = GONE
            addView(detailBox, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }

        override fun onEnter() {
            loadLists()
            detail?.let { d -> loadDetail(d.id) }
        }

        override fun firstFocus(): View? {
            if (detailBox.visibility == View.VISIBLE) return firstFocusableIn(detailBox)
            return firstFocusableIn(listBox)
        }

        override fun onBack(): Boolean {
            if (detailBox.visibility == View.VISIBLE) {
                backToList()
                return true
            }
            return false
        }

        private fun loadLists() {
            if (detail == null) showListMessage("正在加载歌单…", Ui.MUTED)
            controller.loadPlaylists { list, err ->
                if (err != null) {
                    if (detail == null) showListMessage(err, Ui.DANGER)
                    return@loadPlaylists
                }
                renderLists(list ?: emptyList())
            }
        }

        private fun showListMessage(text: String, color: Int) {
            listMessage = text to color
            listSig = ""
            listBox.removeAllViews()
            listBox.addView(message(text, color), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        }

        private fun renderLists(list: List<PlaylistSummary>) {
            if (detail != null) return
            if (list.isEmpty()) {
                showListMessage("还没有歌单\n可在电脑 / 手机端创建歌单并添加曲目", Ui.MUTED)
                return
            }
            val sig = list.joinToString("|") { "${it.id}:${it.name}:${it.itemCount}:${it.creatorName}" }
            if (sig == listSig && listMessage == null) return
            listSig = sig
            listMessage = null

            val focused = host.currentFocus
            val hadFocus = Ui.isFocusInside(focused, listBox)
            val oldIndex = if (hadFocus) listBox.indexOfChild(focused) else -1

            listBox.removeAllViews()
            list.forEach { p ->
                val sub = StringBuilder("${p.itemCount} 首 · 创建者 ${p.creatorName}")
                if (p.description.isNotBlank()) sub.append(" · ").append(p.description)
                val row = RowView(host, p.name, sub.toString())
                row.setOnClickListener { openPlaylist(p.id) }
                listBox.addView(row)
            }
            if (hadFocus) {
                listBox.getChildAt(oldIndex.coerceIn(0, listBox.childCount - 1))?.requestFocus()
            }
        }

        private fun openPlaylist(id: String) {
            detailBox.visibility = View.VISIBLE
            listScroll.visibility = View.GONE
            detailBox.removeAllViews()
            detailBox.addView(message("正在加载歌单…", Ui.MUTED), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            loadDetail(id)
        }

        private fun loadDetail(id: String) {
            controller.loadPlaylist(id) { d, err ->
                if (d == null) {
                    if (detailBox.visibility == View.VISIBLE) {
                        detailBox.removeAllViews()
                        detailBox.addView(message(err ?: "加载歌单失败", Ui.DANGER), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
                    }
                    return@loadPlaylist
                }
                detail = d
                renderDetail(d)
            }
        }

        private fun renderDetail(d: PlaylistDetail) {
            detailBox.visibility = View.VISIBLE
            listScroll.visibility = View.GONE
            detailBox.removeAllViews()

            val head = LinearLayout(host).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val backBtn = Ui.button(host, "← 返回歌单", sp = 18f).apply { setOnClickListener { backToList() } }
            val playAllBtn = Ui.button(host, "播放全部", primary = true, sp = 18f).apply {
                setOnClickListener { controller.enqueuePlaylist(d.id, d.name) }
            }
            head.addView(backBtn)
            head.addView(playAllBtn)
            val headTitle = Ui.text(host, "${d.name} · ${d.items.size} 首", 24f, Ui.FG, bold = true).apply {
                setSingleLine(true)
                ellipsize = android.text.TextUtils.TruncateAt.END
                setPadding(Ui.dp(host, 16f), 0, 0, 0)
            }
            head.addView(headTitle, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
            detailBox.addView(head)

            val scroll = ScrollView(host).apply {
                isFocusable = false
                setPadding(0, Ui.dp(host, 12f), 0, 0)
            }
            val list = LinearLayout(host).apply { orientation = VERTICAL }
            scroll.addView(list)
            detailBox.addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

            if (d.items.isEmpty()) {
                list.addView(
                    Ui.text(host, "这个歌单还是空的", 22f, Ui.MUTED).apply {
                        setPadding(0, Ui.dp(host, 40f), 0, 0)
                        gravity = Gravity.CENTER_HORIZONTAL
                    },
                    LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                )
            } else {
                d.items.forEach { item ->
                    val sub = StringBuilder()
                    if (item.artist.isNotBlank()) sub.append(item.artist).append(" · ")
                    if (item.durationMs > 0) sub.append(Ui.formatTime(item.durationMs)).append(" · ")
                    sub.append("按 OK 排进队列")
                    val row = RowView(host, item.title.ifBlank { "（未命名）" }, sub.toString())
                    row.setOnClickListener { controller.enqueuePlaylistItem(item) }
                    list.addView(row)
                }
            }

            val firstRow = list.getChildAt(0)?.takeIf { it.isFocusable }
            (firstRow ?: backBtn).requestFocus()
        }

        private fun backToList() {
            detail = null
            detailBox.removeAllViews()
            detailBox.visibility = View.GONE
            listScroll.visibility = View.VISIBLE
            listSig = ""
            loadLists()
            listBox.post { firstFocusableIn(listBox)?.requestFocus() }
        }
    }

    // ================================================================ 在线曲库

    private inner class OnlinePanel : Panel() {
        private val keywordRow: FieldRow
        private val searchBtn: TextView
        private val status: TextView
        private val resultsBox = LinearLayout(host).apply { orientation = VERTICAL }
        private var searching = false
        private var keyword = ""

        init {
            val col = LinearLayout(host).apply {
                orientation = VERTICAL
                setPadding(Ui.dp(host, 40f), Ui.dp(host, 8f), Ui.dp(host, 40f), Ui.dp(host, 4f))
            }
            addView(col, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

            keywordRow = FieldRow(host, "搜索关键词（按 OK 打开拼音键盘）")
            keywordRow.id = View.generateViewId()
            keywordRow.setOnClickListener {
                host.openKeyboard("搜索歌名 / 歌手 / UP 主", keyword, false, true) { v ->
                    keyword = v.trim()
                    keywordRow.setValue(keyword)
                    if (keyword.isNotEmpty()) doSearch()
                }
            }
            col.addView(keywordRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

            val actionRow = LinearLayout(host).apply {
                orientation = HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            searchBtn = Ui.button(host, "搜索", primary = true, sp = 20f).apply {
                id = View.generateViewId()
                setOnClickListener { doSearch() }
            }
            keywordRow.nextFocusDownId = searchBtn.id
            actionRow.addView(searchBtn)
            status = Ui.text(host, "输入关键词搜索在线曲库（B 站音源），按 OK 排进听歌房队列", 18f, Ui.MUTED).apply {
                setPadding(Ui.dp(host, 14f), 0, 0, 0)
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
            }
            actionRow.addView(status, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
            col.addView(actionRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(host, 10f) })

            val scroll = ScrollView(host).apply {
                isFocusable = false
                setPadding(0, Ui.dp(host, 12f), 0, 0)
            }
            scroll.addView(resultsBox)
            col.addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
        }

        override fun onEnter() {
        }

        override fun firstFocus(): View = keywordRow

        private fun doSearch() {
            if (searching) return
            val q = keyword.trim()
            if (q.isEmpty()) {
                showToast("请先输入搜索关键词", true)
                keywordRow.requestFocus()
                return
            }
            host.hideIme()
            searching = true
            status.setTextColor(Ui.MUTED)
            status.text = "正在搜索「$q」…"
            resultsBox.removeAllViews()
            controller.searchOnline(q) { res, err ->
                searching = false
                if (res == null) {
                    status.setTextColor(Ui.DANGER)
                    status.text = err ?: "搜索失败"
                    return@searchOnline
                }
                when {
                    res.degraded -> {
                        status.setTextColor(Ui.WARN)
                        status.text = res.message ?: "在线曲库暂时不可用（NAS 可能出不了网）"
                    }
                    res.results.isEmpty() -> {
                        status.setTextColor(Ui.MUTED)
                        status.text = "没有找到「$q」相关的歌"
                    }
                    else -> {
                        status.setTextColor(Ui.MUTED)
                        status.text = "找到 ${res.results.size} 首 · 按 OK 排进队列"
                        res.results.forEach { t ->
                            val sub = StringBuilder()
                            if (t.artist.isNotBlank()) sub.append(t.artist).append(" · ")
                            if (t.durationMs > 0) sub.append(Ui.formatTime(t.durationMs)).append(" · ")
                            sub.append("按 OK 排进队列")
                            val row = RowView(host, t.name, sub.toString())
                            row.setOnClickListener { controller.enqueueOnline(t.id, t.name) }
                            resultsBox.addView(row)
                        }
                        resultsBox.getChildAt(0)?.requestFocus()
                    }
                }
            }
        }
    }

    // ================================================================ 文件曲库

    private inner class FilesPanel : Panel() {
        private val box = LinearLayout(host).apply { orientation = VERTICAL }
        private var loading = false

        init {
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 8f), Ui.dp(host, 40f), Ui.dp(host, 4f))
            val scroll = ScrollView(host).apply { isFocusable = false }
            scroll.addView(box)
            addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }

        override fun onEnter() {
            load()
        }

        private fun load() {
            if (loading) return
            loading = true
            box.removeAllViews()
            box.addView(message("正在加载文件曲库…"), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            controller.loadTracks { list, err ->
                loading = false
                box.removeAllViews()
                when {
                    err != null -> box.addView(message(err, Ui.DANGER), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
                    list == null || list.isEmpty() -> box.addView(
                        message("文件库里还没有音频文件\n可在电脑 / 手机端的「文件」应用里上传音频"),
                        LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
                    )
                    else -> {
                        list.forEach { t ->
                            val row = RowView(host, t.name, "由 ${t.ownerName} 上传 · 按 OK 排进队列")
                            row.setOnClickListener { controller.enqueueFile(t.id, t.name) }
                            box.addView(row)
                        }
                    }
                }
            }
        }
    }
}

/** 深度优先找第一个可聚焦且可见的子视图（跳过不可见与 ScrollView 自身）。 */
fun firstFocusable(root: ViewGroup): View? {
    for (i in 0 until root.childCount) {
        val c = root.getChildAt(i)
        if (c.visibility != View.VISIBLE) continue
        if (c.isFocusable) return c
        if (c is ViewGroup) {
            val r = firstFocusable(c)
            if (r != null) return r
        }
    }
    return null
}
