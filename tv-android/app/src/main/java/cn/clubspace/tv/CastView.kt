package cn.clubspace.tv

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.Surface
import android.graphics.SurfaceTexture
import android.view.TextureView
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.nio.ByteBuffer

/**
 * 局域网投屏（观看端）。
 *
 * 电脑在「社团空间 → 投屏」里开始共享屏幕后，电视端进入这里就能看到画面。
 *
 * 传输用的是服务端的 MJPEG 长流（GET /api/screen/casts/:id/stream，
 * multipart/x-mixed-replace）：本客户端不引 WebSocket 库，用现成的
 * HttpURLConnection + 自定义 CA 信任读输入流，按边界切出每帧 JPEG 再交给
 * BitmapFactory 解码。服务端说明见 server/src/screen-cast.ts。
 *
 * 画面优先走 H.264 长流（GET /api/screen/casts/:id/h264，14 字节头 + Annex-B 访问单元），
 * 后台线程收包 → MediaCodec 硬解直接输出到 SurfaceView（不经 Canvas 二次拷贝，最低延迟）；
 * 视频编码由电脑端 WebCodecs 负责（H.264 Baseline/Main/High，无 B 帧，2 秒一个关键帧）。
 * 只有电脑端回落 JPEG 模式（videoCodec=jpeg）时才走旧的 MJPEG 长流 + ImageView。
 * 连上 /h264 后服务端会先补发缓存的整段 GOP（从关键帧开始），不用等下一个关键帧。
 *
 * 声音走另一条 HTTP 长流（GET /api/screen/casts/:id/audio）：内容是
 * `[0x01][u16 LE 采样率][u8 声道数][u16 LE PCM 字节数][PCM16LE...]` 连续包，
 * 后台线程读包，直接喂给 AudioTrack 播放（未压缩 PCM，老电视不必依赖 Opus 解码器）。
 *
 * 两个界面：
 *   - 列表：每 3 秒轮询 /api/screen/casts，方向键选一路，OK 观看；
 *   - 观看：全屏 ImageView 显示画面，返回键先退回列表（activity 层再按一次回听歌房）。
 *
 * 断线自动重连：流结束/超时都会回到连接循环；投屏已结束时服务端返回 404，
 * 界面显示「投屏已结束」，按返回键即可回到列表。
 */
class CastView(private val host: MainActivity, private val api: Api) : FrameLayout(host) {

    private val main = Handler(Looper.getMainLooper())
    private companion object {
        const val TAG = "WlTv"
    }
    private var running = true
    private var needFocus = true
    private var poller: Thread? = null

    private var casts: List<ScreenCastInfo> = emptyList()
    private var listSig = "initial"
    private var refreshing = false

    // ---------------------------------------------------------------- 列表界面

    private val listPanel = LinearLayout(host)
    private val listBox = LinearLayout(host)

    // ---------------------------------------------------------------- 观看界面

    private val watchPanel = FrameLayout(host)
    private val imageView = ImageView(host)
    private val watchTitle = Ui.text(host, "", 22f, Color.WHITE, bold = true)
    private val watchSub = Ui.text(host, "", 16f, Color.parseColor("#d6e2f5"))
    private val watchStatus = Ui.text(host, "", 26f, Color.WHITE)
    private val watchStatusBox = FrameLayout(host)

    private var watchId: String? = null
    private var watchGen = 0
    private var watchThread: Thread? = null
    private var watchConn: HttpURLConnection? = null
    private val videoBox = FrameLayout(host)
    private val textureView = TextureView(host)

    private class H264Packet(val key: Boolean, val ptsUs: Long, val width: Int, val height: Int, val data: ByteArray)

    private val h264Lock = Object()
    private val h264Queue = ArrayDeque<H264Packet>()
    private var h264Thread: Thread? = null
    private var h264Conn: HttpURLConnection? = null
    private var h264DecoderThread: Thread? = null
    private var h264Surface: Surface? = null
    private var h264WaitKey = true
    private var watchUseH264 = false
    /** 最近一次从关键帧解析出的 SPS/PPS（后续关键帧若省略参数集也能重建解码器）。 */
    private var h264SpsPps: Pair<ByteArray, ByteArray>? = null
    /** 「解码缓冲不足」提示的节流（只让解码线程读写）。 */
    private var lastBufWarnAt = 0L
    private var lastStatAt = 0L

    /**
     * TextureView 的 SurfaceTexture 回调（替代 SurfaceView 打洞方案）。
     *
     * 微鲸这台 YunOS 5.0 电视上，SurfaceView 的硬件视频层（HWC overlay / YV12）虽然
     * 出现在 SurfaceFlinger 里，但窗口层没有开洞（transparentRegion 为空），
     * 解码出来的帧被黑底窗口盖住 → 一直黑屏。TextureView 走普通 View 层 + GPU 合成，
     * 不依赖 SurfaceView 打洞和硬件 overlay，画面能和顶栏/提示文字正确叠在一起。
     */
    private val surfaceListener = object : TextureView.SurfaceTextureListener {
        override fun onSurfaceTextureAvailable(st: SurfaceTexture, width: Int, height: Int) {
            Log.i(TAG, "surfaceTextureAvailable ${width}x$height")
            synchronized(h264Lock) {
                h264Surface = Surface(st)
                h264Lock.notifyAll()
            }
        }

        override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, width: Int, height: Int) {
        }

        override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
            Log.i(TAG, "surfaceTextureDestroyed")
            synchronized(h264Lock) {
                h264Surface = null
                h264Lock.notifyAll()
            }
            return true
        }

        override fun onSurfaceTextureUpdated(st: SurfaceTexture) {
        }
    }

    private var audioThread: Thread? = null
    private var audioConn: HttpURLConnection? = null
    private var audioTrack: AudioTrack? = null
    private var audioTrackRate = 0
    private var audioTrackChannels = 0
    private var lastBitmap: Bitmap? = null

    init {
        setBackgroundColor(Ui.BG)

        // ---------------- 列表
        listPanel.orientation = LinearLayout.VERTICAL
        val header = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(host, 40f), Ui.dp(host, 22f), Ui.dp(host, 40f), Ui.dp(host, 4f))
        }
        header.addView(Ui.text(host, "投屏", 28f, Ui.FG, bold = true))
        header.addView(View(host), LinearLayout.LayoutParams(0, 1, 1f))
        header.addView(Ui.text(host, "OK 观看 · 返回键回听歌房", 18f, Ui.MUTED))
        listPanel.addView(header)
        listPanel.addView(
            Ui.text(host, "局域网内正在进行的屏幕广播（每 3 秒自动刷新）", 17f, Ui.MUTED).apply {
                setPadding(Ui.dp(host, 40f), 0, Ui.dp(host, 40f), Ui.dp(host, 14f))
            },
        )
        val scroll = ScrollView(host).apply { isFocusable = false }
        listBox.orientation = LinearLayout.VERTICAL
        listBox.setPadding(Ui.dp(host, 40f), 0, Ui.dp(host, 40f), Ui.dp(host, 20f))
        listBox.addView(
            Ui.text(host, "正在读取投屏列表…", 20f, Ui.MUTED).apply {
                setPadding(0, Ui.dp(host, 90f), 0, 0)
                gravity = Gravity.CENTER
            },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        scroll.addView(listBox, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        listPanel.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        addView(listPanel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // ---------------- 观看
        watchPanel.setBackgroundColor(Color.BLACK)
        watchPanel.visibility = GONE
        imageView.scaleType = ImageView.ScaleType.FIT_CENTER
        imageView.setBackgroundColor(Color.BLACK)
        textureView.visibility = GONE
        textureView.isOpaque = true
        textureView.surfaceTextureListener = surfaceListener
        videoBox.addView(imageView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        videoBox.addView(textureView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        watchPanel.addView(videoBox, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 顶部信息条（半透明黑底）
        val topBar = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(120, 0, 0, 0))
            setPadding(Ui.dp(host, 28f), Ui.dp(host, 12f), Ui.dp(host, 28f), Ui.dp(host, 12f))
        }
        val titleBox = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
        titleBox.addView(watchTitle)
        titleBox.addView(watchSub)
        topBar.addView(titleBox)
        topBar.addView(View(host), LinearLayout.LayoutParams(0, 1, 1f))
        topBar.addView(Ui.text(host, "返回键退出观看", 16f, Color.parseColor("#c9d6ea")))
        watchPanel.addView(
            topBar,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.TOP),
        )

        // 中央状态遮罩（连接中 / 重连中 / 投屏已结束）
        watchStatusBox.setBackgroundColor(Color.argb(150, 0, 0, 0))
        watchStatus.gravity = Gravity.CENTER
        watchStatusBox.addView(watchStatus, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        watchPanel.addView(watchStatusBox, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(watchPanel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    // ---------------------------------------------------------------- 生命周期（由 MainActivity 调用）

    fun onEnter() {
        running = true
        needFocus = true
        startPoller()
    }

    fun onPause() {
        // 退到后台时断开长流，避免后台占连接；回到前台由 onResume 重新连
        if (watchPanel.visibility == View.VISIBLE) {
            stopStream()
            setStatus("已暂停，返回后继续观看")
        }
    }

    fun onResume() {
        running = true
        startPoller()
        val id = watchId
        if (watchPanel.visibility == View.VISIBLE && id != null) {
            host.hideSystemUi()
            setStatus("正在连接投屏…")
            startStream(id)
        }
    }

    fun shutdown() {
        running = false
        stopStream()
        poller?.interrupt()
        poller = null
        main.removeCallbacksAndMessages(null)
        releaseBitmap()
    }

    /** 返回键：观看中先退回列表并返回 true；在列表里返回 false（交给 activity 退出投屏）。 */
    fun handleBack(): Boolean {
        if (watchPanel.visibility == View.VISIBLE) {
            exitWatch()
            return true
        }
        return false
    }

    // ---------------------------------------------------------------- 列表轮询

    private fun startPoller() {
        if (poller?.isAlive == true) return
        poller = Thread({
            while (running) {
                refreshOnce()
                try {
                    Thread.sleep(3000)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }, "wl-cast-poll").also {
            it.isDaemon = true
            it.start()
        }
    }

    private fun refreshOnce() {
        if (refreshing || !running) return
        refreshing = true
        try {
            val list = api.screenCasts()
            main.post {
                refreshing = false
                if (running) applyList(list)
            }
        } catch (e: ApiException) {
            refreshing = false
            if (e.status == 401) {
                host.runOnUi { host.onSessionExpired() }
                return
            }
            // 其他错误保持上一次列表，3 秒后重试
        } catch (_: Throwable) {
            refreshing = false
        }
    }

    private fun applyList(list: List<ScreenCastInfo>) {
        casts = list
        val sig = list.joinToString("|") {
            "${it.id}:${it.title}:${it.ownerName}:${it.width}x${it.height}:${it.fps}:${it.viewers}"
        }
        if (sig == listSig) return
        listSig = sig
        rebuildList()
    }

    private fun rebuildList() {
        val focused = host.currentFocus
        val hadFocus = Ui.isFocusInside(focused, listBox)
        val oldIndex = if (hadFocus) listBox.indexOfChild(focused) else -1

        listBox.removeAllViews()
        if (casts.isEmpty()) {
            listBox.addView(
                Ui.text(
                    host,
                    "当前没有人投屏\n\n在电脑上打开「社团空间」→「投屏」，点击「开始投屏」\n画面会在 3 秒内自动出现在这里",
                    20f,
                    Ui.MUTED,
                ).apply {
                    gravity = Gravity.CENTER
                    setPadding(0, Ui.dp(host, 90f), 0, 0)
                },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
            )
        } else {
            for (c in casts) {
                val row = RowView(host, c.title, subLine(c))
                row.setOnClickListener { openWatch(c) }
                listBox.addView(row)
            }
        }

        if (listPanel.visibility != View.VISIBLE) return
        if (hadFocus && listBox.childCount > 0) {
            val target = listBox.getChildAt(oldIndex.coerceIn(0, listBox.childCount - 1))
            if (target.isFocusable) {
                target.requestFocus()
                needFocus = false
                return
            }
        }
        if (needFocus || host.currentFocus == null) {
            val first = firstFocusableRow()
            if (first != null) {
                val ok = first.requestFocus()
                if (ok) {
                    needFocus = false
                } else {
                    // 列表可能还没完成布局：下一拍再试一次
                    listBox.post {
                        if (running && needFocus && listPanel.visibility == View.VISIBLE) {
                            if (firstFocusableRow()?.requestFocus() == true) needFocus = false
                        }
                    }
                }
            }
        }
    }

    private fun firstFocusableRow(): View? {
        for (i in 0 until listBox.childCount) {
            val c = listBox.getChildAt(i)
            if (c.isFocusable) return c
        }
        return null
    }

    private fun subLine(c: ScreenCastInfo): String {
        val parts = ArrayList<String>()
        parts.add("发起人 ${c.ownerName}")
        if (c.width > 0 && c.height > 0) parts.add("${c.width}×${c.height}")
        if (c.fps > 0) parts.add("${c.fps} fps")
        parts.add("${c.viewers} 人观看")
        if (c.videoCodec == "h264") parts.add("H.264")
        if (c.hasAudio) parts.add("有声")
        return parts.joinToString(" · ") + " · 按 OK 观看"
    }

    // ---------------------------------------------------------------- 观看 / 返回

    private fun openWatch(cast: ScreenCastInfo) {
        listPanel.visibility = GONE
        watchPanel.visibility = VISIBLE
        host.hideSystemUi()
        watchUseH264 = cast.videoCodec == "h264"
        if (watchUseH264) {
            imageView.visibility = View.GONE
            textureView.visibility = View.VISIBLE
        } else {
            textureView.visibility = View.GONE
            imageView.visibility = View.VISIBLE
        }
        synchronized(h264Lock) {
            h264Queue.clear()
            h264WaitKey = true
            h264Lock.notifyAll()
        }
        Log.i(TAG, "openWatch id=${cast.id} codec=${cast.videoCodec} ${cast.width}x${cast.height}@${cast.fps} h264=${watchUseH264} audio=${cast.hasAudio}")
        watchId = cast.id
        watchTitle.text = cast.title.ifBlank { "投屏" }
        watchSub.text = subLine(cast).removeSuffix(" · 按 OK 观看")
        releaseBitmap()
        imageView.setImageDrawable(null)
        setStatus("正在连接投屏…")
        startStream(cast.id)
    }

    private fun exitWatch() {
        stopStream()
        watchId = null
        hideStatus()
        imageView.setImageDrawable(null)
        releaseBitmap()
        watchPanel.visibility = GONE
        listPanel.visibility = VISIBLE
        needFocus = true
        // 立刻刷新一次列表（不必等下一个 3 秒周期），并清掉签名以便重排
        listSig = "return"
        Thread({ refreshOnce() }, "wl-cast-refresh").also {
            it.isDaemon = true
            it.start()
        }
        // 如果列表内容与清掉签名前一致，refreshOnce 里的 applyList 会触发重建与聚焦；
        // 万一后台刷新失败，也要保证当前行可聚焦：
        if (listBox.childCount > 0) {
            firstFocusableRow()?.requestFocus()
            needFocus = false
        }
    }

    private fun releaseBitmap() {
        val old = lastBitmap
        lastBitmap = null
        if (old != null && !old.isRecycled) {
            try {
                old.recycle()
            } catch (_: Throwable) {
            }
        }
    }

    // ---------------------------------------------------------------- MJPEG 长流

    private fun startStream(castId: String) {
        stopStream()
        val gen = ++watchGen
        if (watchUseH264) {
            val connThread = Thread({ h264Loop(castId, gen) }, "wl-cast-h264")
            connThread.isDaemon = true
            h264Thread = connThread
            connThread.start()
            val decThread = Thread({ h264DecodeLoop(gen) }, "wl-cast-h264-dec")
            decThread.isDaemon = true
            h264DecoderThread = decThread
            decThread.start()
        } else {
            val thread = Thread({ streamLoop(castId, gen) }, "wl-cast-stream")
            thread.isDaemon = true
            watchThread = thread
            thread.start()
        }
        val audio = Thread({ audioLoop(castId, gen) }, "wl-cast-audio")
        audio.isDaemon = true
        audioThread = audio
        audio.start()
    }

    private fun stopStream() {
        watchGen++
        val conn = watchConn
        watchConn = null
        try {
            conn?.disconnect()
        } catch (_: Throwable) {
        }
        try {
            watchThread?.interrupt()
        } catch (_: Throwable) {
        }
        watchThread = null
        val aconn = audioConn
        audioConn = null
        try {
            aconn?.disconnect()
        } catch (_: Throwable) {
        }
        try {
            audioThread?.interrupt()
        } catch (_: Throwable) {
        }
        audioThread = null
        releaseAudioTrack()
        val hconn = h264Conn
        h264Conn = null
        try {
            hconn?.disconnect()
        } catch (_: Throwable) {
        }
        try {
            h264Thread?.interrupt()
        } catch (_: Throwable) {
        }
        h264Thread = null
        val decThread = h264DecoderThread
        h264DecoderThread = null
        try {
            decThread?.interrupt()
        } catch (_: Throwable) {
        }
        synchronized(h264Lock) {
            h264Queue.clear()
            h264Lock.notifyAll()
        }
        // 等解码线程收尾（最多 120ms）再返回：它可能正在 releaseOutputBuffer 渲染，
        // 上层随后会隐藏 SurfaceView / 销毁 Surface，先让原生调用结束更稳。
        try {
            decThread?.join(120L)
        } catch (_: InterruptedException) {
        }
        h264SpsPps = null
    }

    private fun streamLoop(castId: String, gen: Int) {
        var attempt = 0
        while (running && watchGen == gen) {
            var conn: HttpURLConnection? = null
            try {
                val c = api.openCastStream(castId)
                conn = c
                watchConn = c
                val code = c.responseCode
                if (code == 401) {
                    fail(gen, "登录已过期，请重新登录")
                    return
                }
                if (code == 404 || code == 410) {
                    fail(gen, "投屏已结束")
                    return
                }
                if (code == 429) {
                    fail(gen, "观看人数已满，请稍后再试")
                    return
                }
                if (code == 409) {
                    // 列表状态滞后（列表显示 jpeg 但服务端已是 H.264）：本机切到 H.264 路径重连
                    main.post {
                        if (running && watchGen == gen) {
                            watchUseH264 = true
                            imageView.visibility = View.GONE
                            textureView.visibility = View.VISIBLE
                            setStatus("正在切换高清模式…")
                            startStream(castId)
                        }
                    }
                    return
                }
                if (code != 200) throw IOException("HTTP $code")
                attempt = 0
                readMjpeg(c.inputStream, gen)
                throw IOException("stream ended")
            } catch (_: InterruptedException) {
                return
            } catch (t: Throwable) {
                if (!running || watchGen != gen) return
                attempt++
                if (attempt == 1) updateStatus(gen, "连接中断，正在重连…")
                try {
                    Thread.sleep(if (attempt <= 2) 900L else 2500L)
                } catch (_: InterruptedException) {
                    return
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
                if (conn != null && watchConn === conn) watchConn = null
            }
        }
    }

    private fun readMjpeg(raw: InputStream, gen: Int) {
        val input = BufferedInputStream(raw, 64 * 1024)
        var firstFrame = true
        while (running && watchGen == gen) {
            val boundary = readLine(input) ?: throw IOException("stream ended")
            if (!boundary.startsWith("--")) continue
            var length = -1
            var sawHeader = false
            while (true) {
                val line = readLine(input) ?: throw IOException("stream ended")
                if (line.isEmpty()) break
                sawHeader = true
                if (line.startsWith("Content-Length:", ignoreCase = true)) {
                    length = line.substringAfter(':').trim().toIntOrNull() ?: -1
                }
            }
            if (!sawHeader || length <= 0 || length > 4 * 1024 * 1024) throw IOException("bad frame part")
            val bytes = ByteArray(length)
            var off = 0
            while (off < length) {
                val n = input.read(bytes, off, length - off)
                if (n < 0) throw IOException("stream ended mid frame")
                off += n
            }
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, length) ?: continue
            if (!running || watchGen != gen) {
                bmp.recycle()
                return
            }
            val showFirst = firstFrame
            firstFrame = false
            main.post {
                if (watchGen != gen || !running) {
                    bmp.recycle()
                    return@post
                }
                showFrame(bmp, showFirst)
            }
        }
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder(64)
        while (true) {
            val b = input.read()
            if (b < 0) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) return sb.toString().trimEnd('\r')
            if (sb.length < 256) sb.append(b.toChar())
        }
    }

    private fun showFrame(bmp: Bitmap, firstFrame: Boolean) {
        if (watchPanel.visibility != View.VISIBLE) {
            bmp.recycle()
            return
        }
        val old = lastBitmap
        lastBitmap = bmp
        imageView.setImageBitmap(bmp)
        if (old != null && old !== bmp && !old.isRecycled) {
            try {
                old.recycle()
            } catch (_: Throwable) {
            }
        }
        if (firstFrame) {
            hideStatus()
            host.hideSystemUi()
        }
    }

    // ---------------------------------------------------------------- H.264 长流 + MediaCodec 硬解

    private fun h264Loop(castId: String, gen: Int) {
        while (running && watchGen == gen) {
            var conn: HttpURLConnection? = null
            try {
                val c = api.openCastH264Stream(castId)
                conn = c
                h264Conn = c
                val code = c.responseCode
                if (code == 401) {
                    fail(gen, "登录已过期，请重新登录")
                    return
                }
                if (code == 404 || code == 410) {
                    fail(gen, "投屏已结束")
                    return
                }
                if (code == 429) {
                    fail(gen, "观看人数已满，请稍后再试")
                    return
                }
                if (code == 409) {
                    // 服务端还是 JPEG 模式（列表状态比服务端新）：退回 MJPEG 路径
                    main.post {
                        if (running && watchGen == gen) {
                            watchUseH264 = false
                            textureView.visibility = View.GONE
                            imageView.visibility = View.VISIBLE
                            startStream(castId)
                        }
                    }
                    return
                }
                Log.i(TAG, "h264 stream HTTP $code")
                if (code != 200) throw IOException("HTTP $code")
                readH264Stream(c.inputStream, gen)
                throw IOException("h264 stream ended")
            } catch (_: InterruptedException) {
                return
            } catch (_: Throwable) {
                if (!running || watchGen != gen) return
                updateStatus(gen, "连接中断，正在重连…")
                try {
                    Thread.sleep(900L)
                } catch (_: InterruptedException) {
                    return
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
                if (conn != null && h264Conn === conn) h264Conn = null
            }
        }
    }

    private fun readH264Stream(raw: InputStream, gen: Int) {
        val input = BufferedInputStream(raw, 64 * 1024)
        val header = ByteArray(14)
        while (running && watchGen == gen) {
            if (!readFully(input, header, 14)) throw IOException("h264 stream ended")
            if ((header[0].toInt() and 0xFF) != 0x02) throw IOException("bad h264 packet")
            val key = (header[1].toInt() and 1) == 1
            val ptsMs = ((header[2].toLong() and 0xFF)) or
                ((header[3].toLong() and 0xFF) shl 8) or
                ((header[4].toLong() and 0xFF) shl 16) or
                ((header[5].toLong() and 0xFF) shl 24)
            val width = ((header[6].toInt() and 0xFF)) or ((header[7].toInt() and 0xFF) shl 8)
            val height = ((header[8].toInt() and 0xFF)) or ((header[9].toInt() and 0xFF) shl 8)
            val dataLen = ((header[10].toLong() and 0xFF)) or
                ((header[11].toLong() and 0xFF) shl 8) or
                ((header[12].toLong() and 0xFF) shl 16) or
                ((header[13].toLong() and 0xFF) shl 24)
            if (width < 16 || width > 7680 || height < 16 || height > 7680 || dataLen <= 0 || dataLen > 2 * 1024 * 1024) {
                throw IOException("bad h264 header")
            }
            val data = ByteArray(dataLen.toInt())
            if (!readFully(input, data, data.size)) throw IOException("h264 stream ended")
            enqueueH264(H264Packet(key, ptsMs * 1000L, width, height, data))
        }
    }

    private fun enqueueH264(pkt: H264Packet) {
        synchronized(h264Lock) {
            if (h264WaitKey) {
                if (!pkt.key) return
                h264WaitKey = false
                h264Queue.clear()
            }
            if (h264Queue.size >= 8) {
                // 积压过多（解码跟不上/网络突发）：清空并等下一个关键帧，避免延迟越滚越大与花屏
                h264Queue.clear()
                if (!pkt.key) {
                    h264WaitKey = true
                    return
                }
            }
            h264Queue.addLast(pkt)
            h264Lock.notifyAll()
        }
    }

    private fun h264DecodeLoop(gen: Int) {
        val info = MediaCodec.BufferInfo()
        var firstFrameShown = false
        var inFed = 0
        var outFrames = 0
        while (running && watchGen == gen) {
            var codec: MediaCodec? = null
            try {
                // 等 SurfaceView 的 Surface 就绪（且尚未失效）
                Log.i(TAG, "dec: waiting surface (gen=$gen)")
                var surface: Surface? = null
                while (running && watchGen == gen) {
                    surface = synchronized(h264Lock) { h264Surface }
                    if (surface != null && surface.isValid) break
                    surface = null
                    Thread.sleep(10)
                }
                if (surface == null || !running || watchGen != gen) return
                Log.i(TAG, "dec: surface ready valid=${surface.isValid}")

                while (running && watchGen == gen) {
                    // Surface 被销毁（退出观看 / 切后台 / 视图移除）就跳出、释放解码器，
                    // 绝不对失效 Surface 调 configure / releaseOutputBuffer（原生层会崩）
                    if (!surface.isValid) break
                    val pkt: H264Packet? = synchronized(h264Lock) {
                        var p = h264Queue.removeFirstOrNull()
                        if (p == null) {
                            try {
                                h264Lock.wait(5)
                            } catch (_: InterruptedException) {
                                return
                            }
                            p = h264Queue.removeFirstOrNull()
                        }
                        p
                    }
                    if (pkt != null && codec == null) {
                        // 没有解码器时只接受关键帧，并从关键帧里取 SPS/PPS 配置 MediaCodec
                        if (!pkt.key) continue
                        val fresh = extractSpsPps(pkt.data)
                        if (fresh != null) h264SpsPps = fresh
                        val params = fresh ?: h264SpsPps ?: continue
                        if (!surface.isValid) continue
                        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, pkt.width, pkt.height)
                        format.setByteBuffer("csd-0", ByteBuffer.wrap(params.first))
                        format.setByteBuffer("csd-1", ByteBuffer.wrap(params.second))
                        try {
                            // ⚠️ 关键帧可能有 100-250KB，而解码器默认输入缓冲常常只有几十 KB。
                            // 不显式要大的输入缓冲时 inputBuf.put() 会 BufferOverflow（原来被 catch 吞掉，
                            // 缓冲被泄漏、解码器永远收不到关键帧 → 黑屏无画面）。
                            // 1MB 足够 1080p 关键帧，也比 2MB 少占一点老设备内存。
                            format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 1024 * 1024)
                        } catch (_: Throwable) {
                        }
                        try {
                            // 低延迟解码：解码器不额外缓存输入/输出（老系统不认识就忽略该键）
                            format.setInteger("low-latency", 1)
                        } catch (_: Throwable) {
                        }
                        try {
                            format.setInteger(MediaFormat.KEY_FRAME_RATE, 30)
                        } catch (_: Throwable) {
                        }
                        Log.i(TAG, "dec: configuring ${pkt.width}x${pkt.height} key=${pkt.key} pktLen=${pkt.data.size} csd0=${params.first.size} csd1=${params.second.size}")
                        val c = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
                        try {
                            c.configure(format, surface, null, 0)
                            c.start()
                            Log.i(TAG, "dec: codec started name=${c.name}")
                        } catch (t: Throwable) {
                            Log.e(TAG, "dec: configure/start failed", t)
                            // configure/start 失败时 codec 还没赋给外层变量，必须就地释放，否则解码器实例泄漏
                            try {
                                c.release()
                            } catch (_: Throwable) {
                            }
                            throw t
                        }
                        codec = c
                    }

                    if (pkt != null && codec != null) {
                        val inIndex = try {
                            codec.dequeueInputBuffer(200L)
                        } catch (_: Throwable) {
                            -1
                        }
                        if (inIndex >= 0) {
                            val inputBuf = acquireInputBuffer(codec, inIndex)
                            if (inputBuf != null && inputBuf.capacity() >= pkt.data.size) {
                                try {
                                    inputBuf.clear()
                                    inputBuf.put(pkt.data)
                                    codec.queueInputBuffer(inIndex, 0, pkt.data.size, pkt.ptsUs, 0)
                                    inFed++
                                } catch (_: Throwable) {
                                    try {
                                        codec.queueInputBuffer(inIndex, 0, 0, 0, 0)
                                    } catch (_: Throwable) {
                                    }
                                }
                            } else {
                                // 装不下（关键帧比解码器给的输入缓冲大，设备又没理会 KEY_MAX_INPUT_SIZE）。
                                // 空缓冲必须还回去避免泄漏；**不能**在这里抛异常反复重建解码器
                                // ——2.4.1 就是这么写的，每 2 秒建/毁一次 MediaCodec，老电视直接闪退。
                                // 改为：丢掉当前帧、清队列等下一个关键帧，并把原因和替代方案提示到屏幕上。
                                try {
                                    codec.queueInputBuffer(inIndex, 0, 0, 0, 0)
                                } catch (_: Throwable) {
                                }
                                val nowMs = System.currentTimeMillis()
                                if (nowMs - lastBufWarnAt > 3000) {
                                    lastBufWarnAt = nowMs
                                    Log.e(TAG, "dec: input buffer too small need=${pkt.data.size} cap=${inputBuf?.capacity() ?: -1}")
                                    updateStatus(
                                        gen,
                                        "解码缓冲不足（需要 ${pkt.data.size} 字节，只有 ${inputBuf?.capacity() ?: 0}）\n请把电脑端「编码」改为「兼容 · JPEG」",
                                    )
                                }
                                synchronized(h264Lock) {
                                    h264Queue.clear()
                                    h264WaitKey = true
                                }
                            }
                        }
                        drainH264Decoder(codec, info, gen) {
                            outFrames++
                            if (!firstFrameShown) {
                                firstFrameShown = true
                                Log.i(TAG, "dec: FIRST FRAME rendered")
                                main.post {
                                    if (running && watchGen == gen) {
                                        hideStatus()
                                        host.hideSystemUi()
                                    }
                                }
                            }
                        }
                    } else if (codec != null) {
                        drainH264Decoder(codec, info, gen) {
                            outFrames++
                            if (!firstFrameShown) {
                                firstFrameShown = true
                                main.post {
                                    if (running && watchGen == gen) {
                                        hideStatus()
                                        host.hideSystemUi()
                                    }
                                }
                            }
                        }
                    }
                    logDecodeStats(gen, codec, inFed, outFrames)
                }
            } catch (_: InterruptedException) {
                return
            } catch (t: Throwable) {
                if (!running || watchGen != gen) return
                synchronized(h264Lock) {
                    h264Queue.clear()
                    h264WaitKey = true
                }
                val reason = t.message?.take(60) ?: t.javaClass.simpleName
                Log.e(TAG, "dec: error $reason", t)
                updateStatus(gen, "画面解码异常，正在重试…（$reason）")
                try {
                    Thread.sleep(300L)
                } catch (_: InterruptedException) {
                    return
                }
            } finally {
                if (codec != null) {
                    try {
                        codec.stop()
                    } catch (_: Throwable) {
                    }
                    try {
                        codec.release()
                    } catch (_: Throwable) {
                    }
                }
            }
        }
    }

    /** 诊断统计（只让解码线程读写）：每秒打印一次，供 adb logcat -s WlTv 定位黑屏原因。 */
    private fun logDecodeStats(gen: Int, codec: MediaCodec?, inFed: Int, outFrames: Int) {
        val now = System.currentTimeMillis()
        if (now - lastStatAt < 2000) return
        val q = synchronized(h264Lock) { h264Queue.size }
        lastStatAt = now
        Log.i(TAG, "dec: stats gen=$gen codec=${codec != null} inFed=$inFed out=$outFrames q=$q qSize=${codec?.inputBuffers?.size ?: -1}")
    }

    /** 短超时排空解码输出：Surface 模式直接 releaseOutputBuffer(render=true) 合成上屏。 */
    private inline fun drainH264Decoder(codec: MediaCodec, info: MediaCodec.BufferInfo, gen: Int, onFrame: () -> Unit) {
        var guard = 0
        while (guard++ < 8 && running && watchGen == gen) {
            val outIndex = try {
                codec.dequeueOutputBuffer(info, 0L)
            } catch (_: Throwable) {
                break
            }
            if (outIndex >= 0) {
                val alive = running && watchGen == gen
                try {
                    // alive=false（已停止/切换）时不渲染，避免对即将销毁的 Surface 出帧
                    codec.releaseOutputBuffer(outIndex, alive)
                } catch (_: Throwable) {
                }
                if (!alive) break
                onFrame()
            } else if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED || outIndex == MediaCodec.INFO_OUTPUT_BUFFERS_CHANGED) {
                // 格式变化/缓冲区数组更新：继续取输出
            } else {
                break
            }
        }
    }

    /** 取输入缓冲：API 21+ 用 getInputBuffer；更老的系统（API 19/20）只有 getInputBuffers()。 */
    @Suppress("DEPRECATION")
    private fun acquireInputBuffer(codec: MediaCodec, inIndex: Int): ByteBuffer? {
        try {
            if (Build.VERSION.SDK_INT >= 21) {
                val b = codec.getInputBuffer(inIndex)
                if (b != null) return b
            }
        } catch (_: Throwable) {
        }
        return try {
            val arr = codec.getInputBuffers()
            if (inIndex in arr.indices) arr[inIndex] else null
        } catch (_: Throwable) {
            null
        }
    }

    /** 从 Annex-B 访问单元里找 SPS(7) 与 PPS(8)，连同起始码一起交给 MediaCodec 的 csd-0/csd-1。 */
    private fun extractSpsPps(data: ByteArray): Pair<ByteArray, ByteArray>? {
        val n = data.size
        if (n < 12) return null
        val starts = ArrayList<Int>(4)
        var i = 0
        while (i + 3 < n) {
            if (data[i].toInt() == 0 && data[i + 1].toInt() == 0) {
                if (data[i + 2].toInt() == 1) {
                    starts.add(i)
                    i += 3
                    continue
                }
                if (i + 4 < n && data[i + 2].toInt() == 0 && data[i + 3].toInt() == 1) {
                    starts.add(i)
                    i += 4
                    continue
                }
            }
            i++
        }
        if (starts.isEmpty()) return null
        var sps: ByteArray? = null
        var pps: ByteArray? = null
        for ((k, start) in starts.withIndex()) {
            val scLen = if (data[start + 2].toInt() == 1) 3 else 4
            val nalStart = start + scLen
            if (nalStart >= n) continue
            val nalType = data[nalStart].toInt() and 0x1F
            val end = if (k + 1 < starts.size) starts[k + 1] else n
            if (nalType == 7 && sps == null) sps = data.copyOfRange(start, end)
            if (nalType == 8 && pps == null) pps = data.copyOfRange(start, end)
            if (sps != null && pps != null) break
        }
        val s = sps ?: return null
        val p = pps ?: return null
        return Pair(s, p)
    }

    // ---------------------------------------------------------------- 音频长流（AudioTrack）

    private fun audioLoop(castId: String, gen: Int) {
        while (running && watchGen == gen) {
            var conn: HttpURLConnection? = null
            try {
                val c = api.openCastAudioStream(castId)
                conn = c
                audioConn = c
                val code = c.responseCode
                if (code == 401 || code == 404 || code == 410 || code == 429) return
                if (code != 200) throw IOException("HTTP $code")
                readAudioStream(c.inputStream, gen)
                throw IOException("audio stream ended")
            } catch (_: InterruptedException) {
                return
            } catch (_: Throwable) {
                if (!running || watchGen != gen) return
                try {
                    Thread.sleep(1200L)
                } catch (_: InterruptedException) {
                    return
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
                if (conn != null && audioConn === conn) audioConn = null
            }
        }
    }

    private fun readAudioStream(raw: InputStream, gen: Int) {
        val input = BufferedInputStream(raw, 16 * 1024)
        val header = ByteArray(6)
        val payload = ByteArray(8192)
        while (running && watchGen == gen) {
            if (!readFully(input, header, 6)) throw IOException("audio stream ended")
            if ((header[0].toInt() and 0xFF) != 0x01) throw IOException("bad audio packet")
            val sampleRate = (header[1].toInt() and 0xFF) or ((header[2].toInt() and 0xFF) shl 8)
            val channels = header[3].toInt() and 0xFF
            val payloadLen = (header[4].toInt() and 0xFF) or ((header[5].toInt() and 0xFF) shl 8)
            if (sampleRate < 8000 || sampleRate > 48000 || (channels != 1 && channels != 2) ||
                payloadLen <= 0 || payloadLen > payload.size
            ) {
                throw IOException("bad audio header")
            }
            if (!readFully(input, payload, payloadLen)) throw IOException("audio stream ended")
            val track = ensureAudioTrack(sampleRate, channels) ?: continue
            try {
                // 阻塞写入 = 按播放速度自然限流；返回负值说明 Track 出错，释放后重建
                if (track.write(payload, 0, payloadLen) < 0) releaseAudioTrack()
            } catch (_: Throwable) {
                releaseAudioTrack()
            }
        }
    }

    private fun readFully(input: InputStream, buf: ByteArray, len: Int): Boolean {
        var off = 0
        while (off < len) {
            val n = input.read(buf, off, len - off)
            if (n < 0) return false
            off += n
        }
        return true
    }

    private fun ensureAudioTrack(sampleRate: Int, channels: Int): AudioTrack? {
        val existing = audioTrack
        if (existing != null && audioTrackRate == sampleRate && audioTrackChannels == channels) return existing
        releaseAudioTrack()
        val channelMask = if (channels == 2) AudioFormat.CHANNEL_OUT_STEREO else AudioFormat.CHANNEL_OUT_MONO
        val minBuf = try {
            AudioTrack.getMinBufferSize(sampleRate, channelMask, AudioFormat.ENCODING_PCM_16BIT)
        } catch (_: Throwable) {
            -1
        }
        // 约 120ms 缓冲：太大会明显增加延迟，太小在弱电视上会断续
        val want = sampleRate * channels * 2 / 8
        val bufSize = maxOf(if (minBuf > 0) minBuf else want, want)
        val track = try {
            @Suppress("DEPRECATION")
            AudioTrack(
                AudioManager.STREAM_MUSIC,
                sampleRate,
                channelMask,
                AudioFormat.ENCODING_PCM_16BIT,
                bufSize,
                AudioTrack.MODE_STREAM,
            )
        } catch (_: Throwable) {
            return null
        }
        try {
            if (track.state != AudioTrack.STATE_INITIALIZED) {
                track.release()
                return null
            }
            track.play()
        } catch (_: Throwable) {
            try {
                track.release()
            } catch (_: Throwable) {
            }
            return null
        }
        audioTrack = track
        audioTrackRate = sampleRate
        audioTrackChannels = channels
        return track
    }

    private fun releaseAudioTrack() {
        val t = audioTrack
        audioTrack = null
        audioTrackRate = 0
        audioTrackChannels = 0
        if (t != null) {
            try {
                t.pause()
            } catch (_: Throwable) {
            }
            try {
                t.flush()
            } catch (_: Throwable) {
            }
            try {
                t.stop()
            } catch (_: Throwable) {
            }
            try {
                t.release()
            } catch (_: Throwable) {
            }
        }
    }

    // ---------------------------------------------------------------- 状态提示

    private fun setStatus(text: String) {
        watchStatus.text = text
        watchStatusBox.visibility = View.VISIBLE
    }

    private fun hideStatus() {
        watchStatusBox.visibility = View.GONE
    }

    private fun updateStatus(gen: Int, text: String) {
        main.post {
            if (running && watchGen == gen && watchPanel.visibility == View.VISIBLE) setStatus(text)
        }
    }

    private fun fail(gen: Int, text: String) {
        main.post {
            if (running && watchGen == gen && watchPanel.visibility == View.VISIBLE) setStatus(text)
        }
    }
}
