package cn.clubspace.tv

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/** 接口错误：status 为 HTTP 状态码（0 表示本地错误，如连接失败/写盘失败）。 */
class ApiException(val status: Int, message: String) : Exception(message)

data class NowPlaying(
    val nodeId: String,
    val source: String,
    val name: String,
    val startedBy: String,
    val startedByName: String,
    val startedAt: Long,
    val playedToken: Long,
    val paused: Boolean,
    val positionMs: Long,
    val pausedByName: String?,
)

data class QueueItem(
    val id: String,
    val nodeId: String,
    val source: String,
    val name: String,
    val addedBy: String,
    val addedByName: String,
)

data class MusicMember(val id: String, val name: String, val joinedAt: Long)

data class RoomView(
    val nowPlaying: NowPlaying?,
    val queue: List<QueueItem>,
    val members: List<MusicMember>,
    val inRoom: Boolean,
)

data class TrackItem(val id: String, val name: String, val artist: String, val durationMs: Long)

data class FileTrack(val id: String, val name: String, val ownerName: String)

data class PlaylistSummary(
    val id: String,
    val name: String,
    val description: String,
    val creatorName: String,
    val itemCount: Int,
)

data class PlaylistItem(
    val id: String,
    val nodeId: String,
    val source: String,
    val title: String,
    val artist: String,
    val durationMs: Long,
)

data class PlaylistDetail(
    val id: String,
    val name: String,
    val description: String,
    val creatorName: String,
    val items: List<PlaylistItem>,
)

data class ScreenCastInfo(
    val id: String,
    val title: String,
    val ownerId: String,
    val ownerName: String,
    val width: Int,
    val height: Int,
    val fps: Int,
    val viewers: Int,
    val hasFrame: Boolean,
    val hasAudio: Boolean,
    /** "h264"（WebCodecs 投屏，TV 用 MediaCodec 硬解）或 "jpeg"（旧/回落模式，走 MJPEG）。 */
    val videoCodec: String,
    val allowControl: Boolean,
    val startedAt: Long,
)

data class OnlineSearchResult(
    val degraded: Boolean,
    val message: String?,
    val results: List<TrackItem>,
)

data class DramaCard(
    val id: String,
    val title: String,
    val description: String,
    val episodeCount: Int,
    val coverUrl: String?,
)

data class DramaList(
    val items: List<DramaCard>,
    val cursor: String?,
    val hasMore: Boolean,
    val degraded: Boolean,
    val message: String?,
)

data class DramaEpisode(
    val id: String,
    val number: Int,
    val title: String,
    val playable: Boolean,
)

data class DramaSeason(
    val id: String,
    val title: String,
    val index: Int,
    val episodeCount: Int,
    val current: Boolean,
)

data class DramaInfo(
    val id: String,
    val title: String,
    val description: String,
    val episodeCount: Int,
    val coverUrl: String?,
    val tags: List<String>,
    val heat: Long,
    val rightText: String,
    val seasons: List<DramaSeason>,
    val episodes: List<DramaEpisode>,
)

data class DramaDetail(
    val degraded: Boolean,
    val message: String?,
    val drama: DramaInfo?,
)

data class DramaPlayback(
    val episodeId: String,
    val definition: String,
    val definitions: List<String>,
    val state: String,
    val durationSeconds: Int,
    val progress: Int,
    val streamUrl: String,
    val error: String?,
    val errorCode: String?,
    val degraded: Boolean,
    val message: String?,
)

/**
 * 平台 HTTP 客户端。
 *
 * - HTTPS 的信任锚 = 内置社团根 CA（res/raw/wl_ca.crt）+ 系统信任库（换公网域名时也能用）；
 * - 会话走 Cookie（wl_session），持久化在 SharedPreferences，30 天免登录；
 * - 所有方法都是阻塞调用，必须在后台线程使用。
 */
class Api(context: Context, baseUrl: String) {

    val baseUrl: String = baseUrl.trim().trimEnd('/')
    private val prefs: SharedPreferences = context.getSharedPreferences("wl_tv", Context.MODE_PRIVATE)
    private val sslFactory = buildWlSslFactory(context)

    var cookie: String? = prefs.getString(KEY_COOKIE, null)
        private set

    val isLoggedIn: Boolean get() = !cookie.isNullOrEmpty()

    companion object {
        private const val KEY_COOKIE = "session_cookie"

        /** 兼容 encodeURIComponent：空格要保持 %20 而不是 +。 */
        fun enc(value: String): String =
            URLEncoder.encode(value, "UTF-8").replace("+", "%20")
    }

    // ---------------------------------------------------------------- 认证

    /** 返回 user 对象；若账号绑定两步验证，返回 {"needTotp":true,"challenge":...}。 */
    fun login(username: String, password: String): JSONObject {
        val body = JSONObject().put("username", username).put("password", password)
        return exec("POST", "/api/auth/login", body, allow401 = true)
    }

    fun loginTotp(challenge: String, code: String): JSONObject {
        val body = JSONObject().put("challenge", challenge).put("code", code)
        return exec("POST", "/api/auth/login/totp", body, allow401 = true)
    }

    /** 当前会话对应的用户；未登录/会话失效返回 null。 */
    fun me(): JSONObject? = try {
        exec("GET", "/api/auth/me", null, allow401 = true).optJSONObject("user")
    } catch (e: ApiException) {
        if (e.status == 401) null else throw e
    }

    fun logout() {
        try {
            exec("POST", "/api/auth/logout", JSONObject(), allow401 = true)
        } catch (_: Throwable) {
        }
        clearCookie()
    }

    fun clearCookie() {
        cookie = null
        prefs.edit().remove(KEY_COOKIE).apply()
    }

    // ---------------------------------------------------------------- 听歌房

    fun time(): Long = exec("GET", "/api/music/time", null).getLong("now")

    fun room(): RoomView = parseRoomJson(exec("GET", "/api/music/room", null))

    fun join(): RoomView = parseRoomJson(exec("POST", "/api/music/join", JSONObject()))

    fun leave(): RoomView = parseRoomJson(exec("POST", "/api/music/leave", JSONObject()))

    fun heartbeat(): Boolean = exec("POST", "/api/music/heartbeat", JSONObject()).optBoolean("inRoom")

    fun pause(): RoomView = parseRoomJson(exec("POST", "/api/music/pause", JSONObject()))

    fun resume(): RoomView = parseRoomJson(exec("POST", "/api/music/resume", JSONObject()))

    fun seek(positionMs: Long): RoomView =
        parseRoomJson(exec("POST", "/api/music/seek", JSONObject().put("positionMs", positionMs)))

    fun skip(): RoomView = parseRoomJson(exec("POST", "/api/music/skip", JSONObject()))

    fun ended(playedToken: Long): Boolean =
        exec("POST", "/api/music/ended", JSONObject().put("playedToken", playedToken)).optBoolean("advanced")

    fun enqueue(nodeId: String): RoomView =
        parseRoomJson(exec("POST", "/api/music/queue", JSONObject().put("nodeId", nodeId)))

    fun enqueueOnline(onlineId: String, title: String): RoomView =
        parseRoomJson(exec("POST", "/api/music/queue", JSONObject().put("onlineId", onlineId).put("title", title)))

    /**
     * 撤下队列。
     *
     * 注意必须带一个空 JSON 体：HttpURLConnection 的 DELETE 会带 Content-Length: 0 且没有
     * Content-Type，Fastify 5 会以 415 Unsupported Media Type 拒绝；带 application/json 的
     * `{}` 才是服务端能解析的请求。
     */
    fun removeQueue(itemId: String): RoomView =
        parseRoomJson(exec("DELETE", "/api/music/queue/${enc(itemId)}", JSONObject()))

    fun playlistQueue(id: String): JSONObject = exec("POST", "/api/music/playlists/${enc(id)}/queue", JSONObject())

    // ---------------------------------------------------------------- 曲库 / 歌单

    fun tracks(): List<FileTrack> {
        val arr = exec("GET", "/api/music/tracks", null).optJSONArray("tracks") ?: JSONArray()
        val out = ArrayList<FileTrack>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(FileTrack(o.optString("id"), o.optString("name"), o.optString("ownerName")))
        }
        return out
    }

    fun onlineSearch(query: String, limit: Int = 30): OnlineSearchResult {
        val json = exec("GET", "/api/music/online/search?q=${enc(query)}&limit=$limit", null)
        val arr = json.optJSONArray("results") ?: JSONArray()
        val list = ArrayList<TrackItem>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            list.add(
                TrackItem(
                    id = o.optString("id"),
                    name = o.optString("name"),
                    artist = o.optString("artist"),
                    durationMs = o.optLong("durationMs"),
                ),
            )
        }
        return OnlineSearchResult(
            degraded = json.optBoolean("degraded"),
            message = if (json.has("message")) json.optString("message") else null,
            results = list,
        )
    }

    fun playlists(): List<PlaylistSummary> {
        val arr = exec("GET", "/api/music/playlists", null).optJSONArray("playlists") ?: JSONArray()
        val out = ArrayList<PlaylistSummary>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(parsePlaylistSummary(o))
        }
        return out
    }

    fun playlist(id: String): PlaylistDetail {
        val o = exec("GET", "/api/music/playlists/${enc(id)}", null).optJSONObject("playlist")
            ?: throw ApiException(404, "歌单不存在")
        val items = ArrayList<PlaylistItem>()
        val arr = o.optJSONArray("items") ?: JSONArray()
        for (i in 0 until arr.length()) {
            val it = arr.optJSONObject(i) ?: continue
            items.add(
                PlaylistItem(
                    id = it.optString("id"),
                    nodeId = it.optString("nodeId"),
                    source = it.optString("source", "file"),
                    title = it.optString("title"),
                    artist = it.optString("artist"),
                    durationMs = it.optLong("durationMs"),
                ),
            )
        }
        val s = parsePlaylistSummary(o)
        return PlaylistDetail(s.id, s.name, s.description, s.creatorName, items)
    }

    private fun parsePlaylistSummary(o: JSONObject) = PlaylistSummary(
        id = o.optString("id"),
        name = o.optString("name"),
        description = o.optString("description"),
        creatorName = o.optString("creatorName"),
        itemCount = o.optInt("itemCount"),
    )

    // ---------------------------------------------------------------- 在线短剧

    fun dramaDiscover(cursor: String? = null): DramaList {
        val qs = if (cursor.isNullOrEmpty()) "" else "?cursor=${enc(cursor)}"
        return parseDramaList(exec("GET", "/api/drama/discover$qs", null))
    }

    fun dramaSearch(keyword: String, cursor: String? = null): DramaList {
        val sb = StringBuilder("?q=").append(enc(keyword))
        if (!cursor.isNullOrEmpty()) sb.append("&cursor=").append(enc(cursor))
        return parseDramaList(exec("GET", "/api/drama/search$sb", null))
    }

    fun dramaDetail(seriesId: String): DramaDetail {
        val o = exec("GET", "/api/drama/series/${enc(seriesId)}", null)
        val d = o.optJSONObject("drama")
        return DramaDetail(
            degraded = o.optBoolean("degraded"),
            message = optNullableString(o, "message"),
            drama = if (d == null) null else parseDramaInfo(d),
        )
    }

    fun dramaPlayback(episodeId: String, definition: String?, warm: Boolean = false): DramaPlayback {
        val qs = StringBuilder()
        if (!definition.isNullOrEmpty()) qs.append("def=").append(enc(definition))
        if (warm) {
            if (qs.isNotEmpty()) qs.append('&')
            qs.append("warm=1")
        }
        val suffix = if (qs.isEmpty()) "" else "?$qs"
        val o = exec("GET", "/api/drama/episodes/${enc(episodeId)}/playback$suffix", null)
        return DramaPlayback(
            episodeId = o.optString("episodeId"),
            definition = o.optString("definition").ifEmpty { definition ?: "" },
            definitions = optStringList(o, "definitions"),
            state = o.optString("state"),
            durationSeconds = o.optInt("durationSeconds"),
            progress = o.optInt("progress"),
            streamUrl = o.optString("streamUrl"),
            error = optNullableString(o, "error"),
            errorCode = optNullableString(o, "errorCode"),
            degraded = o.optBoolean("degraded"),
            message = optNullableString(o, "message"),
        )
    }

    /** 下载封面等二进制资源（带会话 Cookie 与内置 CA 信任），失败返回 null。 */
    fun fetchBytes(path: String): ByteArray? {
        val conn = open(path, "GET", null)
        return try {
            if (conn.responseCode in 200..299) conn.inputStream.use { it.readBytes() } else null
        } catch (_: Throwable) {
            null
        } finally {
            conn.disconnect()
        }
    }

    private fun optNullableString(o: JSONObject, key: String): String? {
        if (!o.has(key) || o.isNull(key)) return null
        return o.optString(key).takeIf { it.isNotEmpty() }
    }

    private fun optStringList(o: JSONObject, key: String): List<String> {
        val arr = o.optJSONArray(key) ?: return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optString(i)
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    private fun parseDramaList(o: JSONObject): DramaList {
        val arr = o.optJSONArray("items") ?: JSONArray()
        val items = ArrayList<DramaCard>(arr.length())
        for (i in 0 until arr.length()) {
            val c = arr.optJSONObject(i) ?: continue
            items.add(
                DramaCard(
                    id = c.optString("id"),
                    title = c.optString("title"),
                    description = c.optString("description"),
                    episodeCount = c.optInt("episodeCount"),
                    coverUrl = optNullableString(c, "coverUrl"),
                ),
            )
        }
        return DramaList(
            items = items,
            cursor = optNullableString(o, "cursor"),
            hasMore = o.optBoolean("hasMore"),
            degraded = o.optBoolean("degraded"),
            message = optNullableString(o, "message"),
        )
    }

    private fun parseDramaInfo(d: JSONObject): DramaInfo {
        val tags = ArrayList<String>()
        d.optJSONArray("tags")?.let { arr ->
            for (i in 0 until arr.length()) {
                val t = arr.optString(i)
                if (t.isNotEmpty()) tags.add(t)
            }
        }
        val seasons = ArrayList<DramaSeason>()
        d.optJSONArray("seasons")?.let { arr ->
            for (i in 0 until arr.length()) {
                val s = arr.optJSONObject(i) ?: continue
                seasons.add(
                    DramaSeason(
                        id = s.optString("id"),
                        title = s.optString("title"),
                        index = s.optInt("index"),
                        episodeCount = s.optInt("episodeCount"),
                        current = s.optBoolean("current"),
                    ),
                )
            }
        }
        val episodes = ArrayList<DramaEpisode>()
        d.optJSONArray("episodes")?.let { arr ->
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                episodes.add(
                    DramaEpisode(
                        id = e.optString("id"),
                        number = e.optInt("number"),
                        title = e.optString("title"),
                        playable = e.optBoolean("playable", true),
                    ),
                )
            }
        }
        return DramaInfo(
            id = d.optString("id"),
            title = d.optString("title"),
            description = d.optString("description"),
            episodeCount = d.optInt("episodeCount"),
            coverUrl = optNullableString(d, "coverUrl"),
            tags = tags,
            heat = d.optLong("heat"),
            rightText = d.optString("rightText"),
            seasons = seasons,
            episodes = episodes,
        )
    }

    // ---------------------------------------------------------------- 音频流地址

    /** 与 /tv/ 页面一致：在线曲目（bi: 前缀）走转流接口，文件曲目走房间流接口。 */
    fun trackPath(ref: String): String =
        if (ref.startsWith("bi:")) "/api/music/online/stream?trackId=${enc(ref)}"
        else "/api/music/stream/${enc(ref)}"

    /** 把整首音频下载到本地文件（.part 临时文件写完再改名，避免半截文件被当缓存）。 */
    fun downloadTo(path: String, dest: File) {
        val tmp = File(dest.parentFile, dest.name + ".part")
        try {
            val conn = open(path, "GET", null)
            try {
                val code = conn.responseCode
                if (code != 200) {
                    val msg = try {
                        conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                    } catch (_: Throwable) {
                        null
                    }
                    val parsed = try {
                        JSONObject(msg ?: "").optString("error")
                    } catch (_: Throwable) {
                        ""
                    }
                    throw ApiException(code, parsed.ifEmpty { "音频下载失败（$code）" })
                }
                conn.inputStream.use { input ->
                    FileOutputStream(tmp).use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            if (Thread.currentThread().isInterrupted) throw InterruptedException("已取消")
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                        }
                    }
                }
            } finally {
                conn.disconnect()
            }
            if (dest.exists()) dest.delete()
            if (!tmp.renameTo(dest)) throw ApiException(0, "写入音频缓存失败")
        } catch (t: Throwable) {
            try {
                tmp.delete()
            } catch (_: Throwable) {
            }
            throw t
        }
    }

    // ---------------------------------------------------------------- 局域网投屏

    /** 当前正在进行的投屏列表（服务端内存里的实时状态）。 */
    fun screenCasts(): List<ScreenCastInfo> {
        val arr = exec("GET", "/api/screen/casts", null).optJSONArray("casts") ?: JSONArray()
        val out = ArrayList<ScreenCastInfo>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(
                ScreenCastInfo(
                    id = o.optString("id"),
                    title = o.optString("title"),
                    ownerId = o.optString("ownerId"),
                    ownerName = o.optString("ownerName"),
                    width = o.optInt("width"),
                    height = o.optInt("height"),
                    fps = o.optInt("fps"),
                    viewers = o.optInt("viewers"),
                    hasFrame = o.optBoolean("hasFrame"),
                    hasAudio = o.optBoolean("hasAudio"),
                    videoCodec = o.optString("videoCodec", "jpeg"),
                    allowControl = o.optBoolean("allowControl"),
                    startedAt = o.optLong("startedAt"),
                ),
            )
        }
        return out
    }

    /**
     * 打开某路投屏的 MJPEG 长流（multipart/x-mixed-replace）。
     *
     * 不用 exec：这条响应永远不会自己结束，readTimeout 给得比帧间隔宽松得多即可；
     * 调用方负责读流，并在取消时 disconnect() 打断阻塞读。
     */
    fun openCastStream(castId: String): HttpURLConnection {
        val url = URL(baseUrl + "/api/screen/casts/" + enc(castId) + "/stream")
        val conn = url.openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection) conn.sslSocketFactory = sslFactory
        conn.requestMethod = "GET"
        conn.connectTimeout = 8000
        conn.readTimeout = 20000
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        conn.setRequestProperty("Accept", "multipart/x-mixed-replace,*/*")
        conn.setRequestProperty("User-Agent", "WlTvNative/2.2")
        cookie?.let { conn.setRequestProperty("Cookie", it) }
        return conn
    }

    /**
     * 打开某路投屏的 H.264 长流（14 字节头 + Annex-B 访问单元的连续包）。
     *
     * 服务端连上后会先补发缓存的整个 GOP（从最新关键帧起），所以新连接的电视不用等下一个关键帧。
     * readTimeout=0：没有画面更新时不能误判超时重连；取消时由调用方 disconnect 打断阻塞读。
     */
    fun openCastH264Stream(castId: String): HttpURLConnection {
        val url = URL(baseUrl + "/api/screen/casts/" + enc(castId) + "/h264")
        val conn = url.openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection) conn.sslSocketFactory = sslFactory
        conn.requestMethod = "GET"
        conn.connectTimeout = 8000
        conn.readTimeout = 0
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        conn.setRequestProperty("Accept", "application/octet-stream")
        conn.setRequestProperty("User-Agent", "WlTvNative/2.4")
        cookie?.let { conn.setRequestProperty("Cookie", it) }
        return conn
    }

    /**
     * 打开某路投屏的音频长流（6 字节头 + PCM16LE 的连续包）。
     *
     * 单独一条 HTTP 连接：MJPEG 长流只装 JPEG 帧，不方便混音频；
     * readTimeout=0（无声音时不发数据，不能按超时重连），取消时由调用方 disconnect 打断阻塞读。
     */
    fun openCastAudioStream(castId: String): HttpURLConnection {
        val url = URL(baseUrl + "/api/screen/casts/" + enc(castId) + "/audio")
        val conn = url.openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection) conn.sslSocketFactory = sslFactory
        conn.requestMethod = "GET"
        conn.connectTimeout = 8000
        conn.readTimeout = 0
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        conn.setRequestProperty("Accept", "application/octet-stream")
        conn.setRequestProperty("User-Agent", "WlTvNative/2.3")
        cookie?.let { conn.setRequestProperty("Cookie", it) }
        return conn
    }

    // ---------------------------------------------------------------- 底层请求

    private fun open(path: String, method: String, body: JSONObject?): HttpURLConnection {
        val url = URL(if (path.startsWith("http://") || path.startsWith("https://")) path else baseUrl + path)
        val conn = url.openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection) {
            conn.sslSocketFactory = sslFactory
        }
        conn.requestMethod = method
        conn.connectTimeout = 8000
        conn.readTimeout = 15000
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("User-Agent", "WlTvNative/2.0")
        cookie?.let { conn.setRequestProperty("Cookie", it) }
        if (body != null) {
            val bytes = body.toString().toByteArray(Charsets.UTF_8)
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
        }
        return conn
    }

    private fun exec(method: String, path: String, body: JSONObject?, allow401: Boolean = false): JSONObject {
        val conn = open(path, method, body)
        try {
            val code = conn.responseCode
            captureCookie(conn)
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = try {
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            } catch (_: Throwable) {
                ""
            }
            val json = try {
                if (text.isBlank()) JSONObject() else JSONObject(text)
            } catch (_: Throwable) {
                JSONObject()
            }
            if (code in 200..299) return json
            val msg = json.optString("error").ifEmpty {
                when (code) {
                    401 -> "请先登录"
                    403 -> "没有权限"
                    404 -> "资源不存在"
                    429 -> "操作过于频繁，稍后再试"
                    else -> "请求失败（$code）"
                }
            }
            throw ApiException(code, msg)
        } catch (e: java.net.SocketTimeoutException) {
            throw ApiException(0, "连接超时，请确认 NAS 在线且和电视在同一网络")
        } catch (e: java.net.UnknownHostException) {
            throw ApiException(0, "无法解析服务器地址")
        } catch (e: java.net.ConnectException) {
            throw ApiException(0, "连不上服务器，请确认地址和端口")
        } finally {
            conn.disconnect()
        }
    }

    private fun captureCookie(conn: HttpURLConnection) {
        try {
            val values = conn.headerFields.filterKeys { it != null && it.equals("Set-Cookie", true) }.values.flatten()
            for (raw in values) {
                val first = raw.substringBefore(';')
                val name = first.substringBefore('=')
                if (name != "wl_session") continue
                val value = first.substringAfter('=')
                if (value.isEmpty() || raw.contains("1970")) {
                    clearCookie()
                } else {
                    cookie = "$name=$value"
                    prefs.edit().putString(KEY_COOKIE, cookie).apply()
                }
            }
        } catch (_: Throwable) {
        }
    }
}

/** 服务端房间视图 JSON → RoomView。 */
fun parseRoomJson(o: JSONObject): RoomView {
    val npObj = o.optJSONObject("nowPlaying")
    val np = if (npObj == null) null else NowPlaying(
        nodeId = npObj.optString("nodeId"),
        source = npObj.optString("source", "file"),
        name = npObj.optString("name"),
        startedBy = npObj.optString("startedBy"),
        startedByName = npObj.optString("startedByName"),
        startedAt = npObj.optLong("startedAt"),
        playedToken = npObj.optLong("playedToken"),
        paused = npObj.optBoolean("paused"),
        positionMs = npObj.optLong("positionMs"),
        pausedByName = if (npObj.isNull("pausedByName")) null else npObj.optString("pausedByName"),
    )
    val queue = ArrayList<QueueItem>()
    o.optJSONArray("queue")?.let { arr ->
        for (i in 0 until arr.length()) {
            val q = arr.optJSONObject(i) ?: continue
            queue.add(
                QueueItem(
                    id = q.optString("id"),
                    nodeId = q.optString("nodeId"),
                    source = q.optString("source", "file"),
                    name = q.optString("name"),
                    addedBy = q.optString("addedBy"),
                    addedByName = q.optString("addedByName"),
                ),
            )
        }
    }
    val members = ArrayList<MusicMember>()
    o.optJSONArray("members")?.let { arr ->
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            members.add(MusicMember(m.optString("id"), m.optString("name"), m.optLong("joinedAt")))
        }
    }
    return RoomView(np, queue, members, o.optBoolean("inRoom"))
}

/**
 * 信任锚：内置社团根 CA + 系统默认信任库。
 * 主机名校验保持默认（证书 SAN 里包含 192.168.1.243 / wl.local / Tailscale MagicDNS 名）。
 */
internal fun buildWlSslFactory(context: Context): javax.net.ssl.SSLSocketFactory {
    val custom = try {
        val cf = CertificateFactory.getInstance("X.509")
        val ca = context.resources.openRawResource(R.raw.wl_ca).use { input ->
            cf.generateCertificate(input) as X509Certificate
        }
        val ks = KeyStore.getInstance(KeyStore.getDefaultType())
        ks.load(null, null)
        ks.setCertificateEntry("wl-ca", ca)
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(ks)
        (tmf.trustManagers.firstOrNull() as? X509TrustManager)
    } catch (_: Throwable) {
        null
    }
    val system = try {
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(null as KeyStore?)
        tmf.trustManagers.filterIsInstance<X509TrustManager>()
    } catch (_: Throwable) {
        emptyList()
    }
    val managers = listOfNotNull(custom) + system
    val combined = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            throw java.security.cert.CertificateException("不支持客户端证书")
        }

        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            var last: Throwable? = null
            for (m in managers) {
                try {
                    m.checkServerTrusted(chain, authType)
                    return
                } catch (t: Throwable) {
                    last = t
                }
            }
            throw java.security.cert.CertificateException(last?.message ?: "证书校验失败")
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> =
            managers.flatMap { it.acceptedIssuers.toList() }.toTypedArray()
    }
    val ctx = SSLContext.getInstance("TLS")
    ctx.init(null, arrayOf(combined), null)
    return ctx.socketFactory
}

/**
 * 给进程默认的 HttpsURLConnection 也装上内置社团根 CA 信任。
 *
 * Api 自己用自定义 SSLSocketFactory，但 ExoPlayer 的 DefaultHttpDataSource 走的是系统默认
 * 连接（Android 5.x 又不支持 network_security_config），不装这个会在播放短剧流时报证书错误。
 */
fun installGlobalSslTrust(context: Context) {
    try {
        HttpsURLConnection.setDefaultSSLSocketFactory(buildWlSslFactory(context))
    } catch (_: Throwable) {
    }
}

