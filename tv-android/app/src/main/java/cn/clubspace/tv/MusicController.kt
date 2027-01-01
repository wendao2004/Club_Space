package cn.clubspace.tv

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import java.io.File
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.roundToInt

/** 音频本地缓存（整首下载后交给 ExoPlayer 播放，避免系统播放器不会信任自建 CA 的问题）。 */
class AudioStore(context: Context) {
    private val dir = File(context.filesDir, "audio").apply { mkdirs() }

    fun fileFor(baseUrl: String, ref: String): File {
        val digest = MessageDigest.getInstance("SHA-1").digest("$baseUrl|$ref".toByteArray(Charsets.UTF_8))
        val key = digest.joinToString("") { "%02x".format(it) }
        return File(dir, "$key.audio")
    }

    fun touch(file: File) {
        try {
            file.setLastModified(System.currentTimeMillis())
        } catch (_: Throwable) {
        }
    }

    /** 超出上限时按最近使用时间淘汰最旧的缓存（keep 指向当前在播的文件，不删）。 */
    fun prune(keep: File?, maxBytes: Long = 600L * 1024 * 1024) {
        try {
            val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".audio") }?.sortedBy { it.lastModified() } ?: return
            var total = files.sumOf { it.length() }
            for (f in files) {
                if (total <= maxBytes) break
                if (keep != null && f.absolutePath == keep.absolutePath) continue
                total -= f.length()
                f.delete()
            }
        } catch (_: Throwable) {
        }
    }
}

/**
 * 听歌房状态机：轮询房间 + 对时 + 下载缓存 + ExoPlayer 同步播放。
 *
 * 与网页端保持一致的服务端权威语义：
 *  - 进度只有服务端说了算（paused ? positionMs : 服务端此刻 - startedAt）；
 *  - 播放前先对时（5 次 `/api/music/time` 取 RTT 最小样本）；
 *  - 暂停/继续/切歌/拖动/播完上报都走服务端，本机只做执行与校正。
 *
 * 为什么用 ExoPlayer 而不是系统 MediaPlayer：B 站在线音源是 fMP4（moof 分片），
 * W50A 自带的 MediaPlayer 对它 seekTo 不生效（进度永远停在 0 反复重来），
 * ExoPlayer 的 Mp4Extractor 能正确索引与跳转。
 */
class MusicController(
    context: Context,
    private val api: Api,
) {
    interface Listener {
        fun onRoom(room: RoomView?)
        fun onPlayback()
        fun onToast(text: String, error: Boolean)
        fun onSessionExpired()
    }

    var listener: Listener? = null

    private val appContext: Context = context.applicationContext
    private val prefs: SharedPreferences = appContext.getSharedPreferences("wl_tv", Context.MODE_PRIVATE)
    private val cache = AudioStore(appContext)
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newCachedThreadPool()
    private val preloading: MutableSet<String> = Collections.synchronizedSet(HashSet())

    @Volatile
    var room: RoomView? = null
        private set

    var wantInRoom: Boolean = prefs.getBoolean("want_in_room", false)
        private set

    var clockReady: Boolean = false
        private set

    var buffering: Boolean = false
        private set

    var audioError: String? = null
        private set

    var durationMs: Long = 0L
        private set

    var volume: Float = prefs.getFloat("volume", 0.8f).coerceIn(0f, 1f)
        private set

    var muted: Boolean = prefs.getBoolean("muted", false)
        private set

    // ---------------------------------------------------------------- 内部状态

    private var started = false
    private var roomRequestSeq = 0
    private var roomAppliedSeq = 0
    private var roomInFlight = false
    private var sessionExpiredNotified = false

    private var clockAnchorServerMs = 0L
    private var clockAnchorElapsedMs = 0L
    private var calibrating = false

    private var player: ExoPlayer? = null
    private var playerState: Int = Player.STATE_IDLE
    private var playerReady = false
    private var currentRef: String? = null
    private var currentToken: Long = -1L
    private var currentNp: NowPlaying? = null
    private var currentFile: File? = null
    private var lastSeekElapsed = 0L
    private var retryCount = 0

    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            playerState = state
            val np = currentNp
            if (player == null || np == null) return
            when (state) {
                Player.STATE_BUFFERING -> {
                    buffering = true
                    listener?.onPlayback()
                }
                Player.STATE_READY -> {
                    buffering = false
                    audioError = null
                    val dur = player?.duration ?: 0L
                    if (dur > 0) durationMs = dur
                    player?.playWhenReady = !np.paused
                    listener?.onPlayback()
                }
                Player.STATE_ENDED -> onCompleted()
                else -> {
                }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            val ref = currentRef ?: ""
            val token = currentToken
            Log.w(TAG, "exo error ref=$ref code=${error.errorCodeName}", error)
            playerReady = false
            buffering = false
            audioError = if (ref.startsWith("bi:")) "在线流加载失败 —— 稍后重试…"
            else "这首歌的格式电视放不了（试试 mp3 / m4a）"
            listener?.onPlayback()
            val formatProblem = error.errorCodeName.contains("UNSUPPORTED") || error.errorCodeName.contains("PARSING")
            if (!formatProblem && retryCount < 2) {
                retryCount++
                main.postDelayed({
                    if (currentRef == ref && currentToken == token) {
                        buffering = true
                        audioError = null
                        listener?.onPlayback()
                        io.execute { prepareTrack(ref, token) }
                    }
                }, 1500)
            }
        }
    }

    companion object {
        private const val TAG = "WlTv"
        /** 允许的漂移；超过就直接 seek。 */
        private const val DRIFT_SEEK_MS = 450L
    }

    // ---------------------------------------------------------------- 生命周期

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (!started) return
            tick()
            main.postDelayed(this, 250)
        }
    }

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!started) return
            refreshRoom()
            main.postDelayed(this, 2000)
        }
    }

    private val heartbeatRunnable = object : Runnable {
        override fun run() {
            if (!started) return
            heartbeat()
            main.postDelayed(this, 30_000)
        }
    }

    private val clockRunnable = object : Runnable {
        override fun run() {
            if (!started) return
            calibrateClock()
            main.postDelayed(this, 60_000)
        }
    }

    fun start() {
        if (started) return
        started = true
        main.post(tickRunnable)
        main.post(pollRunnable)
        main.postDelayed(heartbeatRunnable, 30_000)
        calibrateClock()
        main.postDelayed(clockRunnable, 60_000)
    }

    fun stop() {
        started = false
        main.removeCallbacks(tickRunnable)
        main.removeCallbacks(pollRunnable)
        main.removeCallbacks(heartbeatRunnable)
        main.removeCallbacks(clockRunnable)
        stopPlayer()
    }

    fun shutdown() {
        stop()
        io.shutdownNow()
    }

    // ---------------------------------------------------------------- 房间轮询

    fun refreshRoom() {
        if (roomInFlight) return
        roomInFlight = true
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val r = api.room()
                main.post {
                    roomInFlight = false
                    applyRoom(seq, r)
                }
            } catch (t: Throwable) {
                main.post {
                    roomInFlight = false
                    if (t is ApiException && t.status == 401) notifySessionExpired()
                }
            }
        }
    }

    private fun applyRoom(seq: Int, r: RoomView) {
        if (seq < roomAppliedSeq) return
        roomAppliedSeq = seq
        room = r
        if (r.inRoom && !wantInRoom) {
            wantInRoom = true
            prefs.edit().putBoolean("want_in_room", true).apply()
        }
        listener?.onRoom(r)
        syncPlayback(r)
        // 上次是「在厅里」但服务端已按心跳 TTL 把我们判出去（应用重开/电视待机）：
        // 立刻静默重进，不等 30 秒一次的心跳（否则首屏会停在「未加入听歌房」）。
        if (!r.inRoom && wantInRoom && started) maybeRejoin()
    }

    private var lastRejoinElapsed = 0L

    private fun maybeRejoin() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastRejoinElapsed < 8000) return
        lastRejoinElapsed = now
        main.postDelayed({
            if (!started || !wantInRoom) return@postDelayed
            if (room?.inRoom == true) return@postDelayed
            val seq = ++roomRequestSeq
            io.execute {
                try {
                    val r = api.join()
                    main.post { applyRoom(seq, r) }
                } catch (_: Throwable) {
                    // 静默：失败由下一轮轮询/心跳重试，不弹错误打扰用户
                }
            }
        }, 500)
    }

    private fun heartbeat() {
        io.execute {
            try {
                val inRoom = api.heartbeat()
                if (!inRoom && wantInRoom) {
                    main.post { join() }
                }
            } catch (t: Throwable) {
                if (t is ApiException && t.status == 401) notifySessionExpired()
            }
        }
    }

    // ---------------------------------------------------------------- 对时

    fun calibrateClock() {
        if (calibrating) return
        calibrating = true
        io.execute {
            val samples = ArrayList<Triple<Long, Long, Long>>()
            for (i in 0 until 5) {
                val t0 = SystemClock.elapsedRealtime()
                try {
                    val now = api.time()
                    val t1 = SystemClock.elapsedRealtime()
                    val rtt = t1 - t0
                    if (rtt in 1..2000) samples.add(Triple(rtt, now, t0 + rtt / 2))
                } catch (_: Throwable) {
                }
            }
            main.post {
                calibrating = false
                val best = samples.minByOrNull { it.first }
                if (best != null) {
                    clockAnchorServerMs = best.second
                    clockAnchorElapsedMs = best.third
                    clockReady = true
                }
                listener?.onPlayback()
            }
        }
    }

    /** 服务端此刻（毫秒）；没有有效锚点为 null。 */
    fun serverNow(): Long? =
        if (!clockReady) null else clockAnchorServerMs + (SystemClock.elapsedRealtime() - clockAnchorElapsedMs)

    private fun targetMs(np: NowPlaying): Long {
        if (np.paused) return np.positionMs
        val now = serverNow() ?: return 0
        return (now - np.startedAt).coerceAtLeast(0)
    }

    /** 界面上显示的进度（毫秒）：暂停时固定，播放中按服务端时钟推算。 */
    fun displayPositionMs(): Long {
        val np = currentNp ?: return 0
        return targetMs(np)
    }

    // ---------------------------------------------------------------- 用户动作

    private fun toast(text: String, error: Boolean) {
        listener?.onToast(text, error)
    }

    private fun handleError(t: Throwable, fallback: String) {
        if (t is ApiException && t.status == 401) {
            notifySessionExpired()
            return
        }
        val msg = when (t) {
            is ApiException -> t.message ?: fallback
            else -> t.message?.takeIf { it.isNotBlank() } ?: fallback
        }
        toast(msg, true)
    }

    private fun notifySessionExpired() {
        if (sessionExpiredNotified) return
        sessionExpiredNotified = true
        main.post { listener?.onSessionExpired() }
    }

    private fun runRoomAction(fallback: String, block: () -> RoomView) {
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val r = block()
                main.post { applyRoom(seq, r) }
            } catch (t: Throwable) {
                main.post { handleError(t, fallback) }
            }
        }
    }

    fun join() = runRoomAction("加入失败") { api.join() }

    fun leave() {
        wantInRoom = false
        prefs.edit().putBoolean("want_in_room", false).apply()
        runRoomAction("离开失败") { api.leave() }
    }

    fun pause() = runRoomAction("暂停失败") { api.pause() }

    fun resume() = runRoomAction("继续播放失败") { api.resume() }

    fun seekTo(ms: Long) {
        val target = ms.coerceAtLeast(0)
        runRoomAction("跳转失败") { api.seek(target) }
    }

    fun skip() = runRoomAction("切歌失败") { api.skip() }

    fun togglePlay() {
        val r = room ?: return
        if (!r.inRoom) {
            join()
            return
        }
        val np = r.nowPlaying ?: return
        if (np.paused) resume() else pause()
    }

    fun seekBy(deltaMs: Long) {
        val r = room
        if (r == null || !r.inRoom || r.nowPlaying == null) {
            toast("先加入听歌房才能操作", true)
            return
        }
        var target = displayPositionMs() + deltaMs
        if (target < 0) target = 0
        if (durationMs > 0 && target > durationMs) target = durationMs
        seekTo(target)
    }

    fun restartTrack() {
        val r = room
        if (r == null || !r.inRoom || r.nowPlaying == null) return
        seekTo(0)
    }

    fun enqueueFile(nodeId: String, name: String) {
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val r = api.enqueue(nodeId)
                main.post {
                    applyRoom(seq, r)
                    toast("已排进队列：$name", false)
                }
            } catch (t: Throwable) {
                main.post { handleError(t, "排播失败") }
            }
        }
    }

    fun enqueueOnline(onlineId: String, title: String) {
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val r = api.enqueueOnline(onlineId, title)
                main.post {
                    applyRoom(seq, r)
                    toast("已排进队列：$title", false)
                }
            } catch (t: Throwable) {
                main.post { handleError(t, "排播失败") }
            }
        }
    }

    fun enqueuePlaylistItem(item: PlaylistItem) {
        if (item.source == "online") enqueueOnline(item.nodeId, item.title)
        else enqueueFile(item.nodeId, item.title)
    }

    fun removeQueued(itemId: String, name: String) {
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val r = api.removeQueue(itemId)
                main.post {
                    applyRoom(seq, r)
                    toast("已撤下：$name", false)
                }
            } catch (t: Throwable) {
                main.post { handleError(t, "撤下失败") }
            }
        }
    }

    fun enqueuePlaylist(playlistId: String, name: String) {
        val seq = ++roomRequestSeq
        io.execute {
            try {
                val json = api.playlistQueue(playlistId)
                val added = json.optInt("added")
                val skipped = json.optInt("skipped")
                val roomObj = json.optJSONObject("room")
                main.post {
                    if (roomObj != null) applyRoom(seq, parseRoomJson(roomObj))
                    val tail = if (skipped > 0) "（另有 $skipped 首失效/队列已满）" else ""
                    if (added > 0) toast("已把 $added 首排进队列：$name$tail", false)
                    else toast("没有可排入的曲目：$name$tail", true)
                }
            } catch (t: Throwable) {
                main.post { handleError(t, "播放全部失败") }
            }
        }
    }

    fun loadTracks(callback: (List<FileTrack>?, String?) -> Unit) {
        io.execute {
            try {
                val list = api.tracks()
                main.post { callback(list, null) }
            } catch (t: Throwable) {
                main.post { callback(null, errorText(t, "加载文件曲库失败")) }
            }
        }
    }

    fun loadPlaylists(callback: (List<PlaylistSummary>?, String?) -> Unit) {
        io.execute {
            try {
                val list = api.playlists()
                main.post { callback(list, null) }
            } catch (t: Throwable) {
                main.post { callback(null, errorText(t, "加载歌单失败")) }
            }
        }
    }

    fun loadPlaylist(id: String, callback: (PlaylistDetail?, String?) -> Unit) {
        io.execute {
            try {
                val detail = api.playlist(id)
                main.post { callback(detail, null) }
            } catch (t: Throwable) {
                if (t is ApiException && t.status == 401) notifySessionExpired()
                main.post { callback(null, errorText(t, "加载歌单失败")) }
            }
        }
    }

    fun searchOnline(query: String, callback: (OnlineSearchResult?, String?) -> Unit) {
        io.execute {
            try {
                val res = api.onlineSearch(query, 30)
                main.post { callback(res, null) }
            } catch (t: Throwable) {
                if (t is ApiException && t.status == 401) notifySessionExpired()
                main.post { callback(null, errorText(t, "搜索失败")) }
            }
        }
    }

    private fun errorText(t: Throwable, fallback: String): String = when (t) {
        is ApiException -> t.message ?: fallback
        else -> t.message?.takeIf { it.isNotBlank() } ?: fallback
    }

    // ---------------------------------------------------------------- 音量

    private fun applyVolume() {
        try {
            player?.volume = if (muted) 0f else volume
        } catch (_: Throwable) {
        }
    }

    fun adjustVolume(delta: Float) {
        volume = (volume + delta).coerceIn(0f, 1f)
        if (delta > 0f) muted = false
        prefs.edit().putFloat("volume", volume).putBoolean("muted", muted).apply()
        applyVolume()
        toast("音量 ${(volume * 100).roundToInt()}%" + if (muted) "（已静音）" else "", false)
        listener?.onPlayback()
    }

    fun toggleMute() {
        muted = !muted
        prefs.edit().putBoolean("muted", muted).apply()
        applyVolume()
        toast(if (muted) "已静音" else "取消静音（音量 ${(volume * 100).roundToInt()}%）", false)
        listener?.onPlayback()
    }

    // ---------------------------------------------------------------- 播放同步

    private fun syncPlayback(r: RoomView?) {
        val np = if (r != null && r.inRoom) r.nowPlaying else null
        currentNp = np
        if (np == null) {
            stopPlayer()
            return
        }
        if (np.nodeId != currentRef || np.playedToken != currentToken) {
            startTrack(np)
            return
        }
        val p = player
        if (p == null || !playerReady) return
        try {
            if (np.paused) {
                if (p.playWhenReady) p.playWhenReady = false
                if (abs(p.currentPosition - np.positionMs) > 1200) {
                    safeSeek(p, clampTarget(np.positionMs))
                }
            } else if (serverNow() != null) {
                val target = targetMs(np)
                if (abs(p.currentPosition - target) > 350) {
                    safeSeek(p, clampTarget(target))
                }
                if (!p.playWhenReady) {
                    p.playWhenReady = true
                    lastSeekElapsed = SystemClock.elapsedRealtime()
                    Log.d(TAG, "play ref=$currentRef target=$target")
                }
            }
        } catch (_: Throwable) {
        }
        listener?.onPlayback()
    }

    private fun clampTarget(target: Long): Long {
        if (durationMs <= 0) return target.coerceAtLeast(0)
        return target.coerceIn(0, (durationMs - 300).coerceAtLeast(0))
    }

    private fun safeSeek(p: ExoPlayer, ms: Long) {
        try {
            p.seekTo(ms.coerceAtLeast(0))
        } catch (_: Throwable) {
        }
    }

    private fun startTrack(np: NowPlaying) {
        releasePlayer()
        currentRef = np.nodeId
        currentToken = np.playedToken
        currentNp = np
        retryCount = 0
        buffering = true
        audioError = null
        durationMs = 0
        listener?.onPlayback()
        val ref = np.nodeId
        val token = np.playedToken
        io.execute { prepareTrack(ref, token) }
    }

    /** 后台线程：确保本地缓存有这首，然后在主线程交给 ExoPlayer。 */
    private fun prepareTrack(ref: String, token: Long) {
        try {
            val file = cache.fileFor(api.baseUrl, ref)
            if (!file.exists() || file.length() == 0L) {
                api.downloadTo(api.trackPath(ref), file)
            }
            cache.touch(file)
            Log.d(TAG, "cached ref=$ref size=${file.length()}")
            if (Thread.currentThread().isInterrupted) return
            main.post {
                if (currentRef != ref || currentToken != token) return@post
                currentFile = file
                try {
                    openPlayer(file)
                } catch (t: Throwable) {
                    failTrack(ref, token, "播放器初始化失败：" + (t.message ?: t.javaClass.simpleName))
                }
            }
            cache.prune(keep = file)
            preloadNext()
        } catch (t: Throwable) {
            main.post {
                if (currentRef != ref || currentToken != token) return@post
                val msg = when (t) {
                    is ApiException -> t.message ?: "音频加载失败"
                    else -> "音频加载失败：" + (t.message ?: t.javaClass.simpleName)
                }
                failTrack(ref, token, msg)
            }
        }
    }

    private fun failTrack(ref: String, token: Long, message: String) {
        playerReady = false
        buffering = false
        audioError = message
        listener?.onPlayback()
        if (retryCount < 2 && !message.contains("格式")) {
            retryCount++
            main.postDelayed({
                if (currentRef == ref && currentToken == token) {
                    buffering = true
                    audioError = null
                    listener?.onPlayback()
                    io.execute { prepareTrack(ref, token) }
                }
            }, 1500)
        }
    }

    private fun openPlayer(file: File) {
        releasePlayer()
        val np = currentNp
        val paused = np?.paused == true
        val target = clampTarget(np?.let { targetMs(it) } ?: 0L)
        val p = ExoPlayer.Builder(appContext).build()
        p.addListener(playerListener)
        p.volume = if (muted) 0f else volume
        player = p
        playerReady = true
        playerState = Player.STATE_BUFFERING
        buffering = true
        p.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
        p.playWhenReady = !paused
        p.prepare()
        p.seekTo(target)
        lastSeekElapsed = SystemClock.elapsedRealtime()
        Log.d(TAG, "exo prepare ref=$currentRef target=$target paused=$paused")
        listener?.onPlayback()
    }

    private fun onCompleted() {
        val np = currentNp ?: return
        if (np.paused) return
        val token = np.playedToken
        io.execute {
            try {
                val advanced = api.ended(token)
                if (advanced) main.post { refreshRoom() }
            } catch (_: Throwable) {
            }
        }
    }

    /** 每 250ms：漂移校正 + 通知界面刷新进度。 */
    private fun tick() {
        val np = currentNp
        val p = player
        if (np != null && p != null && playerReady && clockReady) {
            try {
                if (durationMs <= 0L && playerState == Player.STATE_READY) {
                    val dur = p.duration
                    if (dur > 0) durationMs = dur
                }
                if (p.playWhenReady && playerState == Player.STATE_READY) {
                    val target = targetMs(np)
                    val actual = p.currentPosition
                    val drift = target - actual
                    val sinceSeek = SystemClock.elapsedRealtime() - lastSeekElapsed
                    if (sinceSeek > 1200 && abs(drift) > DRIFT_SEEK_MS) {
                        val clamped = clampTarget(target)
                        safeSeek(p, clamped)
                        lastSeekElapsed = SystemClock.elapsedRealtime()
                        Log.d(TAG, "drift=${drift}ms -> seek ${clamped}ms")
                    }
                }
            } catch (_: Throwable) {
            }
        }
        listener?.onPlayback()
    }

    /** 预取队列头那首（下一首切歌时直接有本地缓存）。 */
    private fun preloadNext() {
        val r = room ?: return
        val head = r.queue.firstOrNull() ?: return
        val ref = head.nodeId
        if (ref == currentRef) return
        if (!preloading.add(ref)) return
        try {
            val f = cache.fileFor(api.baseUrl, ref)
            if (!f.exists() || f.length() == 0L) {
                api.downloadTo(api.trackPath(ref), f)
                cache.touch(f)
                cache.prune(keep = currentFile ?: f)
            }
        } catch (_: Throwable) {
        } finally {
            preloading.remove(ref)
        }
    }

    private fun releasePlayer() {
        playerReady = false
        playerState = Player.STATE_IDLE
        val p = player
        player = null
        if (p != null) {
            try {
                p.removeListener(playerListener)
                p.release()
            } catch (_: Throwable) {
            }
        }
    }

    private fun stopPlayer() {
        releasePlayer()
        currentRef = null
        currentToken = -1L
        currentNp = null
        durationMs = 0
        buffering = false
        audioError = null
        listener?.onPlayback()
    }
}
