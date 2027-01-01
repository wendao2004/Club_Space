package cn.clubspace.tv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 短剧（原生 View，不依赖 WebView）。
 *
 * 三个界面：浏览（推荐 / 搜索 + 封面网格）→ 详情（简介 / 全季 / 选集）→ 播放（ExoPlayer）。
 * 遥控器：方向键移动焦点、OK 确认、返回逐级退回（播放→详情→列表→退回听歌房）。
 *
 * 播放与服务端约定同网页端：
 *  - 先问 `/api/drama/episodes/:id/playback`，state 为 queued/transcoding 时每 1.2 秒轮询；
 *  - ready 后拿 streamUrl 交给 ExoPlayer（请求带会话 Cookie，走内置社团根 CA 信任）；
 *  - 播放后自动预热下一集；播完自动连播；本地记录每部剧的续播进度。
 */
class DramaView(
    private val host: MainActivity,
    private val api: Api,
) : FrameLayout(host) {

    private enum class Screen { BROWSE, DETAIL, PLAYER }

    private val main = Handler(Looper.getMainLooper())
    private val io: ExecutorService = Executors.newFixedThreadPool(3)
    private val prefs = host.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE)
    private val covers = CoverLoader(api, io, main)

    private var destroyed = false
    private var screen = Screen.BROWSE
    private var definition: String = prefs.getString("drama_def", "480p") ?: "480p"

    // ---------------------------------------------------------------- 公共：toast

    private val toastView: TextView
    private var toastRunnable: Runnable? = null

    // ---------------------------------------------------------------- 浏览

    private val browseScreen: FrameLayout
    private lateinit var searchRow: FieldRow
    private lateinit var searchBtn: TextView
    private lateinit var recommendBtn: TextView
    private lateinit var browseStatus: TextView
    private lateinit var browseScroll: ScrollView
    private val gridBox = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
    private val cardViews = ArrayList<View>()
    private val cards = ArrayList<DramaCard>()
    private var keyword = ""
    private var listMode = "discover"
    private var searchKeyword = ""
    private var cursor: String? = null
    private var hasMore = false
    private var listLoading = false
    private var listMoreLoading = false
    private var listSeq = 0
    private var pendingInitialGridFocus = true
    private var browseStatusColor = Ui.MUTED
    private var browseReturnFocus: View? = null
    private var moreBtn: TextView? = null

    // ---------------------------------------------------------------- 详情

    private val detailScreen = FrameLayout(host).apply { visibility = GONE }
    private var detail: DramaInfo? = null
    private var detailSeq = 0
    private var episodesShown = 0
    private val episodeButtons = HashMap<String, TextView>()
    private var detailBackBtn: TextView? = null
    private var detailEpBox: LinearLayout? = null
    private var detailMoreWrap: View? = null
    private var warmRunnable: Runnable? = null

    // ---------------------------------------------------------------- 播放

    private var playerRoot: FrameLayout? = null
    private var surfaceView: SurfaceView? = null
    private var player: ExoPlayer? = null
    private var currentEp: DramaEpisode? = null
    private var playback: DramaPlayback? = null
    private var pollSeq = 0
    private var pollFailures = 0
    private var streamStarted = false
    private var resumeMs = 0L
    private var playerRetry = 0
    private var playerWasPlaying = false
    private var lastProgressSave = 0L

    private var statusText: TextView? = null
    private var statusSub: TextView? = null
    private var statusBar: ProgressLine? = null
    private var posText: TextView? = null
    private var durText: TextView? = null
    private var progressLine: ProgressLine? = null
    private var toggleBtn: TextView? = null
    private var prevBtn: TextView? = null
    private var nextBtn: TextView? = null
    private var defBtn: TextView? = null
    private var backEpBtn: TextView? = null
    private var playerTitleText: TextView? = null
    private var playerTopBar: View? = null
    private var playerBottomBar: View? = null
    /** 播放控件（顶部标题条 + 底部进度/按钮）是否可见；播放时自动隐藏，任何按键唤出。 */
    private var controlsVisible = true
    private var lastFocusedControl: View? = null
    private val CONTROLS_AUTO_HIDE_MS = 3500L

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (destroyed || screen != Screen.PLAYER) return
            updateProgressUi()
            main.postDelayed(this, 500)
        }
    }

    private val hideControlsRunnable = Runnable {
        if (!destroyed && screen == Screen.PLAYER && controlsVisible) hidePlayerControls()
    }

    private val warmNextRunnable = Runnable {
        if (destroyed || screen != Screen.PLAYER) return@Runnable
        val d = detail ?: return@Runnable
        val cur = currentEp ?: return@Runnable
        val idx = d.episodes.indexOfFirst { it.id == cur.id }
        if (idx < 0) return@Runnable
        val next = d.episodes.drop(idx + 1).firstOrNull { it.playable } ?: return@Runnable
        io.execute {
            try {
                api.dramaPlayback(next.id, definition, warm = true)
            } catch (_: Throwable) {
            }
        }
    }

    // ---------------------------------------------------------------- 初始化

    init {
        setBackgroundColor(Ui.BG)

        // 1) 浏览界面
        browseScreen = buildBrowseUi()
        addView(browseScreen, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 2) 详情界面容器（内容按每次打开重建）
        addView(detailScreen, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 3) toast（最上层，播放界面创建后会 bringToFront）
        toastView = Ui.text(host, "", 18f, Ui.OK).apply {
            gravity = Gravity.CENTER
            setPadding(Ui.dp(host, 20f), Ui.dp(host, 10f), Ui.dp(host, 20f), Ui.dp(host, 10f))
            setBackground(Ui.roundRect(host, Color.parseColor("#dd0d1527"), Ui.STROKE, 1.5f, 14f))
            visibility = GONE
        }
        addView(
            toastView,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                bottomMargin = Ui.dp(host, 110f)
            },
        )
    }

    private fun buildBrowseUi(): FrameLayout {
        val root = FrameLayout(host)
        val col = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 12f), Ui.dp(host, 40f), Ui.dp(host, 8f))
        }
        root.addView(col, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 顶栏：标题 + 右侧状态
        val top = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        top.addView(Ui.text(host, "短剧", 28f, Ui.FG, bold = true))
        top.addView(View(host), LinearLayout.LayoutParams(0, 1, 1f))
        val status = Ui.text(host, "", 16f, Ui.MUTED).apply {
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.END
        }
        top.addView(
            status,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        col.addView(top, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        browseStatus = status

        // 搜索行
        val searchLine = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, Ui.dp(host, 10f), 0, 0)
        }
        val field = FieldRow(host, "搜索剧名（按 OK 打开拼音键盘）")
        searchRow = field
        field.id = View.generateViewId()
        field.setOnClickListener {
            host.openKeyboard("搜索短剧", keyword, false, true) { v ->
                keyword = v.trim()
                field.setValue(keyword)
                if (keyword.isNotEmpty()) doSearch(keyword)
            }
        }
        searchLine.addView(
            field,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        searchBtn = Ui.button(host, "搜索", primary = true, sp = 19f).apply {
            id = View.generateViewId()
            setOnClickListener { doSearch(keyword) }
        }
        searchLine.addView(searchBtn)
        recommendBtn = Ui.button(host, "推荐", sp = 19f).apply {
            id = View.generateViewId()
            setOnClickListener { loadDiscoverFresh() }
        }
        searchLine.addView(recommendBtn)
        col.addView(searchLine, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        // 封面网格
        browseScroll = ScrollView(host).apply {
            isFocusable = false
            setPadding(0, Ui.dp(host, 12f), 0, 0)
        }
        browseScroll.addView(gridBox)
        col.addView(
            browseScroll,
            LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f),
        )
        return root
    }

    // ---------------------------------------------------------------- 对外生命周期

    fun onEnter() {
        loadDiscoverFresh()
        main.post { if (!destroyed && screen == Screen.BROWSE) searchRow.requestFocus() }
    }

    fun handleBack(): Boolean {
        return when (screen) {
            Screen.PLAYER -> {
                exitPlayerToDetail()
                true
            }
            Screen.DETAIL -> {
                showBrowse()
                true
            }
            Screen.BROWSE -> false
        }
    }

    /** 遥控器媒体键（由 MainActivity.dispatchKeyEvent 转发）；只在播放界面消费。 */
    fun handleMediaKey(keyCode: Int): Boolean {
        if (screen != Screen.PLAYER) return false
        when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_HEADSETHOOK,
            KeyEvent.KEYCODE_MEDIA_PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                togglePlay()
                return true
            }
            KeyEvent.KEYCODE_MEDIA_NEXT -> {
                playAdjacent(1)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                playAdjacent(-1)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                seekBy(10_000L)
                showPlayerControls()
                return true
            }
            KeyEvent.KEYCODE_MEDIA_REWIND -> {
                seekBy(-10_000L)
                showPlayerControls()
                return true
            }
        }
        return false
    }

    fun onPause() {
        cancelHideControls()
        if (screen == Screen.PLAYER) {
            val p = player
            playerWasPlaying = p?.playWhenReady == true
            try {
                p?.playWhenReady = false
            } catch (_: Throwable) {
            }
        }
    }

    fun onResume() {
        if (screen == Screen.PLAYER && streamStarted) {
            try {
                if (playerWasPlaying) player?.playWhenReady = true
            } catch (_: Throwable) {
            }
            if (player?.playWhenReady == true) scheduleHideControls()
        }
    }

    fun shutdown() {
        if (destroyed) return
        destroyed = true
        pollSeq++
        cancelWarm()
        main.removeCallbacksAndMessages(null)
        releasePlayer()
        try {
            io.shutdownNow()
        } catch (_: Throwable) {
        }
    }

    // ---------------------------------------------------------------- 浏览：列表加载

    private fun loadDiscoverFresh() {
        loadList(more = false, mode = "discover", kw = "")
    }

    private fun doSearch(q: String) {
        val t = q.trim()
        if (t.isEmpty()) {
            showToast("请先输入搜索关键词", true)
            searchRow.requestFocus()
            return
        }
        host.hideIme()
        loadList(more = false, mode = "search", kw = t)
    }

    private fun loadList(more: Boolean, mode: String = listMode, kw: String = searchKeyword) {
        if (more) {
            if (!hasMore || cursor.isNullOrEmpty() || listMoreLoading || listLoading) return
            listMoreLoading = true
            moreBtn?.text = "正在加载更多…"
        } else {
            if (listLoading) return
            listLoading = true
            listMode = mode
            searchKeyword = kw
        }
        val seq = if (more) listSeq else ++listSeq
        val c = if (more) cursor else null
        if (!more) {
            setBrowseStatus(
                if (mode == "discover") "正在加载推荐…" else "正在搜索「$kw」…",
                Ui.MUTED,
            )
        }
        io.execute {
            try {
                val res = if (mode == "discover") api.dramaDiscover(c) else api.dramaSearch(kw, c)
                main.post {
                    if (!destroyed && seq == listSeq) applyList(res, more, seq)
                }
            } catch (t: Throwable) {
                main.post {
                    if (destroyed || seq != listSeq) return@post
                    listLoading = false
                    listMoreLoading = false
                    if (t is ApiException && t.status == 401) {
                        host.onSessionExpired()
                        return@post
                    }
                    val msg = errorText(t, "短剧加载失败")
                    if (more) {
                        moreBtn?.text = "加载更多"
                        showToast(msg, true)
                    } else {
                        cards.clear()
                        cursor = null
                        hasMore = false
                        setBrowseStatus(msg, Ui.DANGER)
                        rebuildGrid()
                    }
                }
            }
        }
    }

    private fun applyList(res: DramaList, more: Boolean, seq: Int) {
        listLoading = false
        listMoreLoading = false
        if (!more) cards.clear()
        val oldCount = cards.size
        cards.addAll(res.items)
        cursor = res.cursor
        hasMore = res.hasMore && !res.cursor.isNullOrEmpty()
        when {
            res.degraded -> {
                setBrowseStatus(res.message ?: "短剧源暂时不可用（NAS 可能出不了网）", Ui.WARN)
            }
            cards.isEmpty() -> {
                setBrowseStatus(
                    if (listMode == "search") "没有找到「$searchKeyword」相关的剧" else "暂时没有推荐内容",
                    Ui.MUTED,
                )
            }
            else -> {
                val prefix = if (listMode == "search") "搜索「$searchKeyword」" else "推荐"
                setBrowseStatus("$prefix · 共 ${cards.size} 部" + if (hasMore) " · 可加载更多" else "", Ui.MUTED)
            }
        }
        val focusFirst = pendingInitialGridFocus && !more
        if (!more) pendingInitialGridFocus = false
        rebuildGrid(focusNewFrom = if (more) oldCount else -1, focusFirst = focusFirst)
    }

    private fun setBrowseStatus(text: String, color: Int) {
        browseStatusColor = color
        browseStatus.text = text
        browseStatus.setTextColor(color)
    }

    private fun rebuildGrid(focusNewFrom: Int = -1, focusFirst: Boolean = false) {
        gridBox.removeAllViews()
        cardViews.clear()
        moreBtn = null

        if (cards.isEmpty()) {
            gridBox.addView(
                Ui.text(host, browseStatus.text.toString().ifBlank { "暂无内容" }, 22f, browseStatusColor).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    setPadding(0, Ui.dp(host, 60f), 0, 0)
                },
                LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
            )
            return
        }

        val gap = Ui.dp(host, 6f)
        val cols = 6
        var idx = 0
        var firstCardId = -1
        var rowIdx = 0
        while (idx < cards.size) {
            val row = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL }
            for (c in 0 until cols) {
                if (idx < cards.size) {
                    val card = cards[idx]
                    val cv = CardView(card)
                    cv.id = View.generateViewId()
                    if (firstCardId == -1) firstCardId = cv.id
                    if (rowIdx == 0) cv.nextFocusUpId = searchRow.id
                    row.addView(
                        cv,
                        LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                            setMargins(gap, 0, gap, Ui.dp(host, 12f))
                        },
                    )
                    cardViews.add(cv)
                    idx++
                } else {
                    row.addView(
                        View(host),
                        LinearLayout.LayoutParams(0, 1, 1f).apply {
                            setMargins(gap, 0, gap, Ui.dp(host, 12f))
                        },
                    )
                }
            }
            gridBox.addView(row)
            rowIdx++
        }

        if (hasMore) {
            val btn = Ui.button(host, if (listMoreLoading) "正在加载更多…" else "加载更多", sp = 20f).apply {
                setOnClickListener { loadList(more = true) }
            }
            moreBtn = btn
            val wrap = LinearLayout(host).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_HORIZONTAL
            }
            wrap.addView(btn)
            gridBox.addView(
                wrap,
                LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                    topMargin = Ui.dp(host, 4f)
                    bottomMargin = Ui.dp(host, 16f)
                },
            )
        }

        if (firstCardId != -1) {
            searchRow.nextFocusDownId = firstCardId
            searchBtn.nextFocusDownId = firstCardId
            recommendBtn.nextFocusDownId = firstCardId
        }
        if (focusNewFrom in cardViews.indices) {
            cardViews[focusNewFrom].requestFocus()
        } else if (focusFirst && cardViews.isNotEmpty()) {
            cardViews[0].requestFocus()
        }
    }

    private inner class CardView(private val card: DramaCard) : LinearLayout(host) {
        init {
            orientation = VERTICAL
            isFocusable = true
            isClickable = true
            setBackground(Ui.focusBg(host))
            val pad = Ui.dp(host, 6f)
            setPadding(pad, pad, pad, Ui.dp(host, 8f))

            val coverWrap = FrameLayout(host)
            coverWrap.addView(CoverView(host).apply { setTrack(card.title) }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            val img = ImageView(host).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                visibility = INVISIBLE
            }
            coverWrap.addView(img, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            addView(
                coverWrap,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    Ui.dp(host, 190f),
                ),
            )

            addView(
                Ui.text(host, card.title, 16f, Ui.FG).apply {
                    maxLines = 2
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(0, Ui.dp(host, 6f), 0, 0)
                    minHeight = Ui.dp(host, 42f)
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ),
            )
            addView(
                Ui.text(host, if (card.episodeCount > 0) "全 ${card.episodeCount} 集" else "", 13f, Ui.MUTED).apply {
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ),
            )

            val show: (Bitmap?) -> Unit = { bmp ->
                if (bmp != null && !destroyed) {
                    img.setImageBitmap(bmp)
                    img.visibility = VISIBLE
                }
            }
            val hit = covers.load(card.coverUrl, 320) { show(it) }
            show(hit)
            setOnClickListener { openDetail(card.id) }
        }
    }

    // ---------------------------------------------------------------- 详情

    private fun openDetail(seriesId: String) {
        if (screen == Screen.BROWSE) browseReturnFocus = host.currentFocus
        cancelWarm()
        val seq = ++detailSeq
        screen = Screen.DETAIL
        browseScreen.visibility = GONE
        detailScreen.visibility = VISIBLE
        detail = null
        showDetailMessage("正在加载剧详情…", Ui.MUTED)
        io.execute {
            try {
                val res = api.dramaDetail(seriesId)
                main.post {
                    if (!destroyed && seq == detailSeq) applyDetail(res)
                }
            } catch (t: Throwable) {
                main.post {
                    if (destroyed || seq != detailSeq) return@post
                    if (t is ApiException && t.status == 401) {
                        host.onSessionExpired()
                        return@post
                    }
                    showDetailError(errorText(t, "加载剧详情失败"))
                }
            }
        }
    }

    private fun applyDetail(res: DramaDetail) {
        if (res.degraded || res.drama == null) {
            showDetailError(res.message ?: "短剧详情暂时不可用")
            return
        }
        val d = res.drama
        detail = d
        renderDetail(d)
        scheduleWarm(d)
    }

    private fun showDetailMessage(text: String, color: Int) {
        detailScreen.removeAllViews()
        detailScreen.addView(
            Ui.text(host, text, 24f, color).apply { gravity = Gravity.CENTER },
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT),
        )
    }

    private fun showDetailError(text: String) {
        detailScreen.removeAllViews()
        val col = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        col.addView(
            Ui.text(host, text, 24f, Ui.DANGER).apply {
                gravity = Gravity.CENTER
                setPadding(Ui.dp(host, 48f), 0, Ui.dp(host, 48f), Ui.dp(host, 24f))
            },
        )
        val back = Ui.button(host, "← 返回短剧列表", sp = 20f).apply {
            setOnClickListener { showBrowse() }
        }
        col.addView(back)
        detailScreen.addView(col, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        main.post {
            if (!destroyed && screen == Screen.DETAIL) back.requestFocus()
        }
    }

    private fun renderDetail(d: DramaInfo) {
        detailScreen.removeAllViews()
        episodeButtons.clear()
        detailMoreWrap = null

        val rootCol = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 12f), Ui.dp(host, 40f), Ui.dp(host, 8f))
        }
        detailScreen.addView(rootCol, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 顶栏：返回 + 标题
        val header = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val backBtn = Ui.button(host, "← 返回", sp = 18f).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { rightMargin = Ui.dp(host, 12f) }
            setOnClickListener { showBrowse() }
        }
        detailBackBtn = backBtn
        header.addView(backBtn)
        header.addView(
            Ui.text(host, d.title, 26f, Ui.FG, bold = true).apply {
                setSingleLine(true)
                ellipsize = TextUtils.TruncateAt.END
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        rootCol.addView(header, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val scroll = ScrollView(host).apply {
            isFocusable = false
            setPadding(0, Ui.dp(host, 10f), 0, 0)
        }
        val col = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(col)
        rootCol.addView(scroll, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

        // ---- 主信息：封面 + 文字
        val hero = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL }
        val coverWrap = FrameLayout(host)
        coverWrap.addView(CoverView(host).apply { setTrack(d.title) }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        val coverImg = ImageView(host).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            visibility = INVISIBLE
        }
        coverWrap.addView(coverImg, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        hero.addView(
            coverWrap,
            LinearLayout.LayoutParams(Ui.dp(host, 170f), Ui.dp(host, 230f)),
        )
        val coverHit = covers.load(d.coverUrl, 320) { bmp ->
            if (bmp != null && !destroyed) {
                coverImg.setImageBitmap(bmp)
                coverImg.visibility = VISIBLE
            }
        }
        if (coverHit != null) {
            coverImg.setImageBitmap(coverHit)
            coverImg.visibility = VISIBLE
        }

        val info = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(host, 24f), 0, 0, 0)
        }
        hero.addView(info, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        info.addView(Ui.text(host, d.title, 28f, Ui.FG, bold = true))

        // 标签行（集数 / 热度 / 标签）
        val chips = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, Ui.dp(host, 8f), 0, 0)
        }
        fun addChip(label: String) {
            if (label.isBlank()) return
            val tv = Ui.text(host, label, 14f, Ui.MUTED).apply {
                setBackground(Ui.roundRect(host, Ui.ITEM, Ui.STROKE, 1f, 12f))
                setPadding(Ui.dp(host, 10f), Ui.dp(host, 4f), Ui.dp(host, 10f), Ui.dp(host, 4f))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { rightMargin = Ui.dp(host, 8f) }
            }
            chips.addView(tv)
        }
        addChip(d.rightText.ifBlank { if (d.episodeCount > 0) "全 ${d.episodeCount} 集" else "" })
        if (d.heat > 0) addChip("热度 " + formatHeat(d.heat))
        d.tags.take(4).forEach { addChip(it) }
        if (chips.childCount > 0) info.addView(chips)

        // 全季切换
        if (d.seasons.size > 1) {
            val seasonRow = LinearLayout(host).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, Ui.dp(host, 10f), 0, 0)
            }
            seasonRow.addView(
                Ui.text(host, "全季", 16f, Ui.MUTED).apply {
                    setPadding(0, 0, Ui.dp(host, 10f), 0)
                },
            )
            d.seasons.forEach { s ->
                val label = if (s.index > 0) "第${s.index}季" else s.title.ifBlank { "第1季" }
                val b = Ui.button(host, if (s.current) "$label（当前）" else label, primary = s.current, sp = 16f).apply {
                    if (s.current) {
                        isFocusable = false
                        isClickable = false
                    } else {
                        setOnClickListener { openDetail(s.id) }
                    }
                }
                seasonRow.addView(b)
            }
            info.addView(seasonRow)
        }

        // 简介
        info.addView(
            Ui.text(host, d.description.ifBlank { "暂无简介" }, 17f, Ui.MUTED).apply {
                maxLines = 4
                ellipsize = TextUtils.TruncateAt.END
                setPadding(0, Ui.dp(host, 10f), 0, 0)
                setLineSpacing(Ui.dp(host, 3f).toFloat(), 1f)
            },
        )

        col.addView(hero, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        // ---- 选集
        val epHead = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, Ui.dp(host, 18f), 0, Ui.dp(host, 8f))
        }
        epHead.addView(Ui.text(host, "选集", 22f, Ui.FG, bold = true))
        epHead.addView(
            Ui.text(host, "共 ${d.episodes.size} 集 · 按 OK 播放", 15f, Ui.MUTED).apply {
                setPadding(Ui.dp(host, 14f), 0, 0, 0)
            },
        )
        col.addView(epHead, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val epBox = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
        detailEpBox = epBox
        col.addView(epBox, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        // 续播目标：上次看的那集（可播）否则第一个可播的
        val saved = loadProgress(d.id)
        val savedEp = saved?.let { sp -> d.episodes.firstOrNull { it.id == sp.episodeId && it.playable } }
        val target = savedEp ?: d.episodes.firstOrNull { it.playable }
        val targetIdx = if (target != null) d.episodes.indexOfFirst { it.id == target.id } else -1
        episodesShown = minOf(d.episodes.size, maxOf(100, if (targetIdx >= 0) (targetIdx / 10 + 2) * 10 else 100))
        if (episodesShown > 0) {
            appendEpisodeRows(d, 0, episodesShown)
            if (episodesShown < d.episodes.size) appendMoreButton(d)
        }

        // 初始焦点
        val focusView: View? = when {
            target != null && episodeButtons[target.id] != null -> episodeButtons[target.id]
            else -> backBtn
        }
        main.post {
            if (!destroyed && screen == Screen.DETAIL && detail?.id == d.id) {
                focusView?.requestFocus()
            }
        }
    }

    private fun appendEpisodeRows(d: DramaInfo, from: Int, to: Int) {
        val box = detailEpBox ?: return
        val cols = 10
        var start = from
        while (start < to) {
            val end = minOf(start + cols, to)
            val row = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL }
            for (i in start until end) {
                val ep = d.episodes[i]
                val btn = Ui.text(host, "${ep.number}", 20f, if (ep.playable) Ui.FG else Ui.MUTED).apply {
                    gravity = Gravity.CENTER
                    setPadding(0, Ui.dp(host, 10f), 0, Ui.dp(host, 10f))
                    isFocusable = ep.playable
                    isClickable = ep.playable
                    setBackground(
                        Ui.pillBg(
                            host,
                            if (ep.playable) Ui.ITEM else Ui.PANEL,
                            if (ep.playable) Ui.STROKE else null,
                        ),
                    )
                    if (ep.playable) setOnClickListener { playEpisode(ep) } else alpha = 0.45f
                }
                episodeButtons[ep.id] = btn
                row.addView(
                    btn,
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                        setMargins(Ui.dp(host, 4f), 0, Ui.dp(host, 4f), Ui.dp(host, 8f))
                    },
                )
            }
            for (i in end until start + cols) {
                row.addView(
                    View(host),
                    LinearLayout.LayoutParams(0, 1, 1f).apply {
                        setMargins(Ui.dp(host, 4f), 0, Ui.dp(host, 4f), Ui.dp(host, 8f))
                    },
                )
            }
            box.addView(row)
            start = end
        }
    }

    private fun appendMoreButton(d: DramaInfo) {
        val box = detailEpBox ?: return
        val remaining = d.episodes.size - episodesShown
        val wrap = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, Ui.dp(host, 6f), 0, Ui.dp(host, 16f))
        }
        val btn = Ui.button(host, "加载更多（还有 $remaining 集）", sp = 18f).apply {
            setOnClickListener {
                val before = episodesShown
                val nextEnd = minOf(d.episodes.size, episodesShown + 100)
                episodesShown = nextEnd
                detailMoreWrap?.let { w -> box.removeView(w) }
                detailMoreWrap = null
                appendEpisodeRows(d, before, nextEnd)
                if (episodesShown < d.episodes.size) appendMoreButton(d)
                // 焦点落到新加载的第一个可播分集
                val firstNew = (before until nextEnd)
                    .mapNotNull { i -> d.episodes[i].takeIf { it.playable }?.let { episodeButtons[it.id] } }
                    .firstOrNull()
                firstNew?.requestFocus()
            }
        }
        wrap.addView(btn)
        detailMoreWrap = wrap
        box.addView(wrap)
    }

    private fun formatHeat(heat: Long): String =
        if (heat >= 10000) String.format("%.1f万", heat / 10000.0) else heat.toString()

    private fun showBrowse() {
        cancelWarm()
        exitPlayerIfAny()
        screen = Screen.BROWSE
        detail = null
        detailScreen.removeAllViews()
        detailScreen.visibility = GONE
        browseScreen.visibility = VISIBLE
        val target = browseReturnFocus?.takeIf { it.parent != null }
            ?: cardViews.firstOrNull()
            ?: searchRow
        main.post {
            if (!destroyed && screen == Screen.BROWSE && !target.requestFocus()) {
                searchRow.requestFocus()
            }
        }
    }

    // ---------------------------------------------------------------- 续播进度

    private data class SavedProgress(val episodeId: String, val number: Int, val seconds: Int)

    private fun keyForProgress(seriesId: String): String = "drama_prog_$seriesId"

    private fun loadProgress(seriesId: String): SavedProgress? {
        val raw = prefs.getString(keyForProgress(seriesId), null) ?: return null
        val parts = raw.split("|")
        if (parts.size < 3) return null
        return SavedProgress(parts[0], parts[1].toIntOrNull() ?: 0, parts[2].toIntOrNull() ?: 0)
    }

    private fun saveProgress(seriesId: String, ep: DramaEpisode, seconds: Int) {
        prefs.edit().putString(keyForProgress(seriesId), "${ep.id}|${ep.number}|$seconds").apply()
    }

    private fun saveCurrentProgress(durationMsOverride: Long = 0) {
        val d = detail ?: return
        val ep = currentEp ?: return
        val p = player ?: return
        if (!streamStarted) return
        val dur = if (durationMsOverride > 0) durationMsOverride else p.duration
        if (dur <= 0) return
        val posMs = p.currentPosition.coerceAtLeast(0)
        val durSec = (dur / 1000).toInt()
        var sec = (posMs / 1000).toInt()
        if (durSec > 3 && sec >= durSec - 3) sec = 0
        saveProgress(d.id, ep, sec)
    }

    // ---------------------------------------------------------------- 预热

    private fun scheduleWarm(d: DramaInfo) {
        cancelWarm()
        val saved = loadProgress(d.id)
        val ep = saved?.let { sp -> d.episodes.firstOrNull { it.id == sp.episodeId && it.playable } }
            ?: d.episodes.firstOrNull { it.playable } ?: return
        val r = Runnable {
            if (destroyed || screen != Screen.DETAIL || detail?.id != d.id) return@Runnable
            io.execute {
                try {
                    api.dramaPlayback(ep.id, definition, warm = true)
                } catch (_: Throwable) {
                }
            }
        }
        warmRunnable = r
        main.postDelayed(r, 1200)
    }

    private fun cancelWarm() {
        warmRunnable?.let { main.removeCallbacks(it) }
        warmRunnable = null
    }

    // ---------------------------------------------------------------- 播放：进入/离开

    private fun playEpisode(ep: DramaEpisode) {
        if (!ep.playable) {
            showToast("这一集暂时不能播放", true)
            return
        }
        val d = detail ?: return
        if (screen == Screen.PLAYER) saveCurrentProgress()
        cancelWarm()
        pollSeq++
        streamStarted = false
        playback = null
        pollFailures = 0
        playerRetry = 0
        currentEp = ep
        val saved = loadProgress(d.id)
        resumeMs = if (saved != null && saved.episodeId == ep.id && saved.seconds > 3) saved.seconds * 1000L else 0L
        enterPlayerScreen(d, ep)
        val seq = pollSeq
        askPlayback(seq)
    }

    private fun enterPlayerScreen(d: DramaInfo, ep: DramaEpisode) {
        if (screen != Screen.PLAYER || playerRoot == null) {
            screen = Screen.PLAYER
            browseScreen.visibility = GONE
            detailScreen.visibility = GONE
            ensurePlayerScreen()
            ensurePlayer()
        }
        updatePlayerHeader(d, ep)
        showStatus("正在准备播放…", Ui.MUTED)
        progressLine?.fraction = 0f
        posText?.text = "00:00"
        durText?.text = " / --:--"
        updatePlayerControls()
        lastFocusedControl = null
        showPlayerControls(autoHide = false)
        main.removeCallbacks(tickRunnable)
        main.postDelayed(tickRunnable, 400)
        // 进入播放界面再强制收起一次系统栏（状态栏/导航栏）
        host.hideSystemUi()
    }

    private fun ensurePlayerScreen() {
        if (playerRoot != null) return
        val root = FrameLayout(host).apply { setBackgroundColor(Color.BLACK) }
        playerRoot = root

        val sv = SurfaceView(host)
        surfaceView = sv
        root.addView(sv, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 顶部标题条
        val topBar = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(130, 0, 0, 0))
            setPadding(Ui.dp(host, 36f), Ui.dp(host, 12f), Ui.dp(host, 36f), Ui.dp(host, 12f))
        }
        playerTitleText = Ui.text(host, "", 20f, Ui.FG, bold = true).apply {
            setSingleLine(true)
            ellipsize = TextUtils.TruncateAt.END
        }
        topBar.addView(playerTitleText, LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        topBar.addView(
            Ui.text(host, "媒体键：播放/暂停 · 上一/下一集 · 快进快退 ±10 秒", 14f, Ui.MUTED).apply {
                setPadding(Ui.dp(host, 16f), 0, 0, 0)
            },
        )
        playerTopBar = topBar
        root.addView(topBar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.TOP })

        // 中部状态：转码进度 / 缓冲 / 错误
        val center = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        statusText = Ui.text(host, "", 26f, Ui.FG, bold = true).apply {
            gravity = Gravity.CENTER
            setPadding(Ui.dp(host, 48f), 0, Ui.dp(host, 48f), 0)
        }
        center.addView(statusText)
        statusBar = ProgressLine(host).apply { visibility = GONE }
        center.addView(
            statusBar,
            LinearLayout.LayoutParams(Ui.dp(host, 420f), Ui.dp(host, 10f)).apply { topMargin = Ui.dp(host, 18f) },
        )
        statusSub = Ui.text(host, "", 16f, Ui.MUTED).apply {
            gravity = Gravity.CENTER
            setPadding(Ui.dp(host, 48f), Ui.dp(host, 12f), Ui.dp(host, 48f), 0)
            visibility = GONE
        }
        center.addView(statusSub)
        root.addView(center, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER })

        // 底部控制条
        val bottom = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.argb(160, 0, 0, 0))
            setPadding(Ui.dp(host, 36f), Ui.dp(host, 12f), Ui.dp(host, 36f), Ui.dp(host, 14f))
        }
        val progRow = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        progressLine = ProgressLine(host)
        progRow.addView(progressLine, LinearLayout.LayoutParams(0, Ui.dp(host, 8f), 1f))
        posText = Ui.text(host, "00:00", 16f, Ui.FG).apply { setPadding(Ui.dp(host, 14f), 0, 0, 0) }
        progRow.addView(posText)
        durText = Ui.text(host, " / --:--", 16f, Ui.MUTED)
        progRow.addView(durText)
        bottom.addView(progRow, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val controls = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, Ui.dp(host, 10f), 0, 0)
        }
        prevBtn = Ui.button(host, "上一集", sp = 19f).apply { setOnClickListener { playAdjacent(-1) } }
        toggleBtn = Ui.button(host, "暂停", primary = true, sp = 19f).apply { setOnClickListener { togglePlay() } }
        nextBtn = Ui.button(host, "下一集", sp = 19f).apply { setOnClickListener { playAdjacent(1) } }
        defBtn = Ui.button(host, "清晰度 $definition", sp = 19f).apply { setOnClickListener { cycleDefinition() } }
        backEpBtn = Ui.button(host, "返回选集", sp = 19f).apply { setOnClickListener { exitPlayerToDetail() } }
        controls.addView(prevBtn)
        controls.addView(toggleBtn)
        controls.addView(nextBtn)
        controls.addView(defBtn)
        controls.addView(backEpBtn)
        bottom.addView(controls, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        playerBottomBar = bottom
        root.addView(bottom, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.BOTTOM })

        addView(root, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        toastView.bringToFront()
    }

    private fun ensurePlayer() {
        if (player != null) return
        val p = ExoPlayer.Builder(host).build()
        p.addListener(playerListener)
        surfaceView?.let { p.setVideoSurfaceView(it) }
        p.volume = 1f
        player = p
    }

    private fun releasePlayer() {
        val p = player
        player = null
        if (p != null) {
            try {
                p.removeListener(playerListener)
                p.clearVideoSurface()
                p.release()
            } catch (_: Throwable) {
            }
        }
    }

    private fun exitPlayerIfAny() {
        if (screen != Screen.PLAYER && playerRoot == null) return
        pollSeq++
        main.removeCallbacks(tickRunnable)
        main.removeCallbacks(warmNextRunnable)
        releasePlayer()
        playerRoot?.let { removeView(it) }
        playerRoot = null
        surfaceView = null
        statusText = null
        statusSub = null
        statusBar = null
        posText = null
        durText = null
        progressLine = null
        toggleBtn = null
        prevBtn = null
        nextBtn = null
        defBtn = null
        backEpBtn = null
        playerTitleText = null
        playerTopBar = null
        playerBottomBar = null
        cancelHideControls()
        controlsVisible = true
        lastFocusedControl = null
        streamStarted = false
        playback = null
        playerRetry = 0
    }

    private fun exitPlayerToDetail() {
        if (screen != Screen.PLAYER) {
            showBrowse()
            return
        }
        saveCurrentProgress()
        val epId = currentEp?.id
        exitPlayerIfAny()
        val d = detail
        if (d == null) {
            showBrowse()
            return
        }
        screen = Screen.DETAIL
        detailScreen.visibility = VISIBLE
        browseScreen.visibility = GONE
        main.post {
            if (!destroyed && screen == Screen.DETAIL) {
                (episodeButtons[epId] ?: detailBackBtn)?.requestFocus()
            }
        }
        scheduleWarm(d)
    }

    private fun updatePlayerHeader(d: DramaInfo, ep: DramaEpisode) {
        playerTitleText?.text = "《${d.title}》第${ep.number}集" + if (ep.title.isNotBlank() && ep.title != "第${ep.number}集") " · ${ep.title}" else ""
        defBtn?.text = "清晰度 $definition"
    }

    private fun updatePlayerControls() {
        val p = player ?: return
        toggleBtn?.text = if (p.playWhenReady) "暂停" else "继续播放"
    }

    // ---------------------------------------------------------------- 播放时隐藏控件/状态栏

    /**
     * Activity 层按键回调（每个 ACTION_DOWN 先过这里）。
     *
     * 播放中控件隐藏时：方向键/OK/菜单键只负责把控件唤出来（本次按键不再传给隐藏中的按钮）；
     * 控件可见时：任何操作都把自动隐藏倒计时往后顺延。
     */
    fun handleKeyDownForOverlay(keyCode: Int): Boolean {
        if (screen != Screen.PLAYER) return false
        if (!controlsVisible) {
            when (keyCode) {
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN,
                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT,
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_MENU -> {
                    showPlayerControls()
                    return true
                }
                else -> return false
            }
        }
        scheduleHideControls()
        return false
    }

    private fun showPlayerControls(autoHide: Boolean = true) {
        if (screen != Screen.PLAYER) return
        cancelHideControls()
        controlsVisible = true
        playerTopBar?.visibility = VISIBLE
        playerBottomBar?.visibility = VISIBLE
        main.post {
            if (destroyed || screen != Screen.PLAYER || !controlsVisible) return@post
            val cur = host.currentFocus
            val bar = playerBottomBar
            if (cur == null || bar == null || !Ui.isFocusInside(cur, bar)) {
                val target = lastFocusedControl?.takeIf { it.parent != null && it.visibility == VISIBLE } ?: toggleBtn
                target?.requestFocus()
            }
        }
        if (autoHide) scheduleHideControls()
    }

    private fun hidePlayerControls() {
        if (screen != Screen.PLAYER || !controlsVisible) return
        val p = player ?: return
        if (!streamStarted || !p.playWhenReady) return
        // 转码/缓冲/错误提示还在时不收起，用户需要看到状态
        if (statusText?.visibility == VISIBLE) return
        val focused = host.currentFocus
        val bar = playerBottomBar
        if (focused != null && bar != null && Ui.isFocusInside(focused, bar)) {
            lastFocusedControl = focused
            focused.clearFocus()
        }
        controlsVisible = false
        playerTopBar?.visibility = INVISIBLE
        playerBottomBar?.visibility = INVISIBLE
    }

    /** 播放中给控件排一个自动隐藏倒计时；暂停/转码/未起播时不排。 */
    private fun scheduleHideControls() {
        main.removeCallbacks(hideControlsRunnable)
        if (screen != Screen.PLAYER || !controlsVisible) return
        val p = player ?: return
        if (!streamStarted || !p.playWhenReady) return
        main.postDelayed(hideControlsRunnable, CONTROLS_AUTO_HIDE_MS)
    }

    private fun cancelHideControls() {
        main.removeCallbacks(hideControlsRunnable)
    }

    private fun updateProgressUi() {
        val p = player ?: return
        if (!streamStarted) return
        val pos = p.currentPosition.coerceAtLeast(0)
        val durRaw = p.duration
        val durMs = if (durRaw > 0) durRaw else (playback?.durationSeconds?.times(1000L) ?: 0L)
        posText?.text = Ui.formatTime(pos)
        durText?.text = " / " + if (durMs > 0) Ui.formatTime(durMs) else "--:--"
        progressLine?.fraction = if (durMs > 0) (pos.toFloat() / durMs).coerceIn(0f, 1f) else 0f
        updatePlayerControls()
        if (durMs > 0 && p.isPlaying) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastProgressSave >= 5000) {
                lastProgressSave = now
                saveCurrentProgress(durMs)
            }
        }
    }

    // ---------------------------------------------------------------- 播放：状态与轮询

    private fun askPlayback(seq: Int) {
        val ep = currentEp ?: return
        val def = definition
        io.execute {
            try {
                val info = api.dramaPlayback(ep.id, def, warm = false)
                main.post {
                    if (!destroyed && seq == pollSeq && screen == Screen.PLAYER) applyPlayback(info, seq)
                }
            } catch (t: Throwable) {
                main.post {
                    if (destroyed || seq != pollSeq || screen != Screen.PLAYER) return@post
                    if (t is ApiException && t.status == 401) {
                        host.onSessionExpired()
                        return@post
                    }
                    pollFailures++
                    if (pollFailures <= 3) {
                        showStatus(errorText(t, "播放服务暂时不可用，重试中…"), Ui.WARN)
                        main.postDelayed(
                            { if (!destroyed && seq == pollSeq && screen == Screen.PLAYER) askPlayback(seq) },
                            2000,
                        )
                    } else {
                        showStatus(errorText(t, "播放服务暂时不可用"), Ui.DANGER)
                    }
                }
            }
        }
    }

    private fun applyPlayback(info: DramaPlayback, seq: Int) {
        pollFailures = 0
        playback = info
        if (info.definition.isNotBlank()) {
            definition = info.definition
            prefs.edit().putString("drama_def", definition).apply()
            defBtn?.text = "清晰度 $definition"
        }
        when (info.state) {
            "ready" -> {
                if (info.streamUrl.isBlank()) {
                    showStatus("这一集暂时没有可播放的地址", Ui.DANGER)
                    return
                }
                startStream(info)
            }
            "failed" -> {
                val msg = info.message ?: info.error ?: "这一集暂时不能播放"
                showStatus(msg, Ui.DANGER)
            }
            else -> {
                val pct = if (info.progress > 0) " ${info.progress}%" else ""
                val defLabel = info.definition.ifBlank { definition }
                val label = if (info.state == "queued") {
                    "排队中，前面还有一集在转码…"
                } else {
                    "正在转码 ${defLabel} 版本$pct，首次播放需要几秒钟…"
                }
                showStatus(label, Ui.WARN, progress = info.progress)
                main.postDelayed(
                    { if (!destroyed && seq == pollSeq && screen == Screen.PLAYER) askPlayback(seq) },
                    1200,
                )
            }
        }
    }

    private fun startStream(info: DramaPlayback) {
        val ep = currentEp ?: return
        ensurePlayer()
        val p = player ?: return
        val path = info.streamUrl.ifBlank { "/api/drama/stream/${Api.enc(ep.id)}?def=${Api.enc(definition)}" }
        val url = if (path.startsWith("http://") || path.startsWith("https://")) path else api.baseUrl + path
        streamStarted = true
        playback = info
        hideStatus()
        val headers = HashMap<String, String>()
        api.cookie?.let { headers["Cookie"] = it }
        headers["User-Agent"] = "WlTvNative/2.1"
        headers["Referer"] = api.baseUrl + "/"
        val http = DefaultHttpDataSource.Factory()
            .setDefaultRequestProperties(headers)
            .setConnectTimeoutMs(8000)
            .setReadTimeoutMs(15000)
        val source = ProgressiveMediaSource.Factory(http).createMediaSource(MediaItem.fromUri(Uri.parse(url)))
        p.setMediaSource(source)
        try {
            p.prepare()
            if (resumeMs > 0) p.seekTo(resumeMs)
            p.playWhenReady = true
        } catch (_: Throwable) {
        }
        updatePlayerControls()
        main.removeCallbacks(warmNextRunnable)
        main.postDelayed(warmNextRunnable, 2500)
    }

    private fun showStatus(text: String, color: Int, progress: Int = -1) {
        statusText?.text = text
        statusText?.setTextColor(color)
        statusText?.visibility = VISIBLE
        statusBar?.visibility = if (progress >= 0) VISIBLE else GONE
        if (progress >= 0) statusBar?.fraction = (progress.coerceIn(0, 100)) / 100f
    }

    private fun hideStatus() {
        statusText?.visibility = GONE
        statusSub?.visibility = GONE
        statusBar?.visibility = GONE
    }

    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            if (destroyed) return
            when (state) {
                Player.STATE_READY -> {
                    playerRetry = 0
                    hideStatus()
                    updatePlayerControls()
                    scheduleHideControls()
                }
                Player.STATE_BUFFERING -> {
                    if (streamStarted) {
                        showStatus("缓冲中…", Ui.WARN)
                        showPlayerControls(autoHide = false)
                    }
                }
                Player.STATE_ENDED -> onEpisodeEnded()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (destroyed || screen != Screen.PLAYER) return
            updatePlayerControls()
            if (isPlaying) scheduleHideControls() else showPlayerControls(autoHide = false)
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(MainActivity.TAG, "drama player error ${error.errorCodeName}: ${error.message}", error)
            if (destroyed || screen != Screen.PLAYER) return
            showPlayerControls(autoHide = false)
            if (playerRetry < 1) {
                playerRetry++
                showStatus("画面加载失败，正在重试…", Ui.WARN)
                main.postDelayed({
                    if (destroyed || screen != Screen.PLAYER || player == null || !streamStarted) return@postDelayed
                    val info = playback
                    if (info != null) startStream(info)
                }, 1500)
            } else {
                val code = error.errorCodeName
                val msg = if (code.contains("IO") || code.contains("UNEXPECTED")) {
                    "视频流连接失败 —— 按返回键选集重试"
                } else {
                    "这一集在电视上播放失败（$code）"
                }
                showStatus(msg, Ui.DANGER)
            }
        }
    }

    private fun togglePlay() {
        val p = player ?: return
        if (!streamStarted) return
        try {
            p.playWhenReady = !p.playWhenReady
        } catch (_: Throwable) {
        }
        updatePlayerControls()
        // 暂停时把控件留在屏幕上；继续播时让它们过几秒再自动收起
        if (p.playWhenReady) showPlayerControls() else showPlayerControls(autoHide = false)
    }

    private fun seekBy(deltaMs: Long) {
        val p = player ?: return
        if (!streamStarted) return
        try {
            p.seekTo((p.currentPosition + deltaMs).coerceAtLeast(0))
        } catch (_: Throwable) {
        }
    }

    private fun playAdjacent(delta: Int) {
        val d = detail ?: return
        val cur = currentEp ?: return
        val idx = d.episodes.indexOfFirst { it.id == cur.id }
        if (idx < 0) return
        var i = idx + delta
        while (i in d.episodes.indices) {
            if (d.episodes[i].playable) {
                playEpisode(d.episodes[i])
                return
            }
            i += delta
        }
        showToast(if (delta > 0) "已经是最后一集" else "已经是第一集", false)
    }

    private fun onEpisodeEnded() {
        val d = detail ?: return
        val cur = currentEp ?: return
        val idx = d.episodes.indexOfFirst { it.id == cur.id }
        val next = if (idx >= 0) d.episodes.drop(idx + 1).firstOrNull { it.playable } else null
        if (next != null) {
            playEpisode(next)
        } else {
            saveProgress(d.id, cur, 0)
            showToast("已播完最后一集", false)
            exitPlayerToDetail()
        }
    }

    private fun cycleDefinition() {
        val list = playback?.definitions?.takeIf { it.isNotEmpty() } ?: listOf("480p", "720p")
        val idx = list.indexOf(definition)
        val next = if (idx < 0) list[0] else list[(idx + 1) % list.size]
        if (next == definition) return
        val pos = try {
            player?.currentPosition ?: 0L
        } catch (_: Throwable) {
            0L
        }
        definition = next
        prefs.edit().putString("drama_def", definition).apply()
        defBtn?.text = "清晰度 $definition"
        pollSeq++
        streamStarted = false
        playback = null
        playerRetry = 0
        resumeMs = pos
        releasePlayer()
        ensurePlayer()
        showPlayerControls(autoHide = false)
        showStatus("正在切换清晰度 $definition…", Ui.WARN)
        val seq = pollSeq
        if (currentEp != null) askPlayback(seq)
    }

    // ---------------------------------------------------------------- 工具

    private fun errorText(t: Throwable, fallback: String): String = when (t) {
        is ApiException -> t.message ?: fallback
        else -> t.message?.takeIf { it.isNotBlank() } ?: fallback
    }

    private fun showToast(text: String, error: Boolean) {
        toastView.text = text
        toastView.setTextColor(if (error) Ui.DANGER else Ui.OK)
        toastView.visibility = VISIBLE
        toastRunnable?.let { main.removeCallbacks(it) }
        val r = Runnable { toastView.visibility = GONE }
        toastRunnable = r
        main.postDelayed(r, 3500)
    }
}
