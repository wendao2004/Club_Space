package cn.clubspace.tv

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.LinearLayout

/**
 * 社团空间 · 听歌房（原生 Android TV 客户端，不依赖系统 WebView）。
 *
 * 微鲸 W50A 这类 YunOS 电视把系统 WebView 禁用了（com.android.webview 未安装），
 * 任何 WebView 壳都会在启动时崩溃，所以这里用纯原生 View + MediaPlayer 重写听歌房：
 *   - 登录（自绘 ASCII 屏幕键盘，避开 YunOS 输入法的 WebView 崩溃）
 *   - 加入听歌房 / 轮询房间 / 对时 / 整首缓存后 MediaPlayer 同步播放
 *   - 队列（两次 OK 撤下）、歌单（播放全部 / 单曲排入）、在线曲库搜索（B 站音源）、文件曲库
 *   - 遥控器：方向键焦点导航、OK 确认、返回逐级退回、媒体键与频道键映射
 */
class MainActivity : Activity() {

    private lateinit var root: FrameLayout
    private lateinit var prefs: SharedPreferences
    val mainHandler = Handler(Looper.getMainLooper())

    var serverUrl: String = DEFAULT_SERVER
        private set

    lateinit var api: Api
        private set

    private var controller: MusicController? = null
    private var homeView: HomeView? = null
    private var loginView: LoginView? = null
    private var dramaView: DramaView? = null
    private var castView: CastView? = null
    private var keyboardView: KeyBoardView? = null
    private var keyboardReturnFocus: View? = null
    private var lastBackAt = 0L

    companion object {
        const val TAG = "WlTv"
        const val PREFS = "wl_tv"
        const val DEFAULT_SERVER = "https://192.168.1.243:9443"

        /** 调试/批量部署时可用：adb shell am start -n cn.clubspace.tv/.MainActivity --es server_url http://192.168.1.185:3100 */
        const val EXTRA_SERVER_URL = "server_url"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        serverUrl = normalizeServer(prefs.getString("server_url", null) ?: DEFAULT_SERVER)
        try {
            intent?.getStringExtra(EXTRA_SERVER_URL)?.takeIf { it.isNotBlank() }?.let { raw ->
                val normalized = normalizeServer(raw)
                prefs.edit().putString("server_url", normalized).apply()
                serverUrl = normalized
            }
        } catch (_: Throwable) {
        }
        api = Api(this, serverUrl)

        root = FrameLayout(this).apply { setBackgroundColor(Ui.BG) }
        setContentView(root)
        try {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } catch (_: Throwable) {
        }
        hideSystemUi()

        if (api.isLoggedIn) verifySession() else showLogin(null)
        showLastCrashIfAny()
    }

    /**
     * 上次运行如果抛了未捕获异常（CrashLog 已把堆栈写进 files/last-crash.txt 并尝试上报服务端），
     * 这里把它弹出来给用户看：电视上没 adb 也能直接截图/拍照反馈；看过一次即清除，不反复打扰。
     */
    private fun showLastCrashIfAny() {
        val text = CrashLog.read(this) ?: return
        CrashLog.clear(this)
        try {
            android.app.AlertDialog.Builder(this)
                .setTitle("上次运行发生崩溃（已记录）")
                .setMessage(text.take(4000))
                .setPositiveButton("知道了", null)
                .show()
        } catch (_: Throwable) {
        }
    }

    // ---------------------------------------------------------------- 服务器地址

    private fun normalizeServer(raw: String): String {
        var s = raw.trim().trimEnd('/')
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://$s"
        return s
    }

    /** 保存并应用新的服务器地址；地址变化时清掉旧会话（不同服务器的 cookie 不可混用）。 */
    fun applyServerUrl(raw: String): String {
        val normalized = normalizeServer(raw)
        prefs.edit().putString("server_url", normalized).apply()
        if (normalized != serverUrl) {
            serverUrl = normalized
            api = Api(this, normalized)
        }
        return normalized
    }

    // ---------------------------------------------------------------- 界面切换

    private fun clearRoot() {
        keyboardView = null
        keyboardReturnFocus = null
        dramaView?.shutdown()
        dramaView = null
        castView?.shutdown()
        castView = null
        root.removeAllViews()
    }

    private fun teardownHome() {
        controller?.listener = null
        controller?.shutdown()
        controller = null
        homeView = null
    }

    private fun verifySession() {
        showLoading("正在验证登录状态…")
        val apiNow = api
        Thread {
            var ok = false
            var error: String? = null
            try {
                ok = apiNow.me() != null
            } catch (t: Throwable) {
                error = t.message?.takeIf { it.isNotBlank() } ?: "连接服务器失败"
            }
            runOnUi {
                when {
                    ok -> showHome()
                    error != null -> showRetry(error)
                    else -> {
                        apiNow.clearCookie()
                        showLogin("登录已过期，请重新登录")
                    }
                }
            }
        }.start()
    }

    private fun showLoading(text: String) {
        teardownHome()
        loginView = null
        clearRoot()
        root.addView(
            Ui.text(this, text, 26f, Ui.MUTED).apply { gravity = Gravity.CENTER },
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
        )
    }

    private fun showRetry(message: String) {
        teardownHome()
        loginView = null
        clearRoot()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(Ui.dp(this@MainActivity, 64f), 0, Ui.dp(this@MainActivity, 64f), 0)
        }
        box.addView(Ui.text(this, "连不上服务器", 34f, Ui.FG, bold = true))
        box.addView(
            Ui.text(this, "$message\n$serverUrl", 20f, Ui.MUTED).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(0, Ui.dp(this@MainActivity, 16f), 0, Ui.dp(this@MainActivity, 28f))
            },
        )
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val retry = Ui.button(this, "重试", primary = true, sp = 22f).apply {
            setOnClickListener { verifySession() }
        }
        val relogin = Ui.button(this, "重新登录", sp = 20f).apply {
            setOnClickListener {
                api.clearCookie()
                showLogin("请重新登录")
            }
        }
        row.addView(retry)
        row.addView(relogin)
        box.addView(row)
        root.addView(
            box,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER),
        )
        retry.requestFocus()
    }

    fun showLogin(message: String?) {
        teardownHome()
        clearRoot()
        val view = LoginView(this, message)
        loginView = view
        root.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        root.post { view.focusInitial() }
    }

    fun showHome() {
        clearRoot()
        loginView = null
        val c = MusicController(this, api)
        val hv = HomeView(this, c)
        c.listener = hv
        controller = c
        homeView = hv
        root.addView(hv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        c.start()
        root.post { hv.requestInitialFocus() }
    }

    // ---------------------------------------------------------------- 短剧

    /** 从听歌房切到短剧：停音乐（本地播放 + 轮询），保留 HomeView 以便返回。 */
    fun showDrama() {
        if (dramaView != null) return
        val hv = homeView ?: return
        closeKeyboard()
        controller?.stop()
        root.removeView(hv)
        val dv = DramaView(this, api)
        dramaView = dv
        root.addView(dv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        dv.onEnter()
    }

    /** 从短剧退回听歌房：恢复定时刷新与音乐播放（若已被房间 TTL 移出会自动重进）。 */
    fun exitDrama() {
        val dv = dramaView ?: return
        dramaView = null
        dv.shutdown()
        root.removeView(dv)
        val hv = homeView ?: return
        if (hv.parent != root) {
            root.addView(hv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        controller?.start()
        hv.post { hv.restoreFocusAfterDrama() }
    }

    // ---------------------------------------------------------------- 投屏（观看端）

    /** 从听歌房切到投屏：暂停音乐与控制器的定时轮询，保留 HomeView 以便返回。 */
    fun showCast() {
        if (castView != null) return
        val hv = homeView ?: return
        closeKeyboard()
        controller?.stop()
        root.removeView(hv)
        val cv = CastView(this, api)
        castView = cv
        root.addView(cv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        cv.onEnter()
    }

    /** 从投屏退回听歌房：恢复定时刷新与音乐播放（若已被房间 TTL 移出会自动重进）。 */
    fun exitCast() {
        val cv = castView ?: return
        castView = null
        cv.shutdown()
        root.removeView(cv)
        val hv = homeView ?: return
        if (hv.parent != root) {
            root.addView(hv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        controller?.start()
        hv.post { hv.restoreFocusAfterCast() }
    }

    fun onSessionExpired() {
        api.clearCookie()
        showLogin("登录已过期，请重新登录")
    }

    fun runOnUi(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }

    // ---------------------------------------------------------------- 屏幕键盘

    fun openKeyboard(title: String, initial: String, masked: Boolean, pinyin: Boolean = false, onOk: (String) -> Unit) {
        closeKeyboard()
        keyboardReturnFocus = currentFocus
        val kb = KeyBoardView(this, title, initial, masked, pinyin, onOk)
        keyboardView = kb
        root.addView(kb, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        kb.post { kb.requestInitialFocus() }
    }

    fun closeKeyboard() {
        val kb = keyboardView ?: return
        keyboardView = null
        // 从窗口移除当前聚焦的键盘时，系统会同步把焦点踢回窗口第一个可聚焦视图（顶部第一个页签），
        // 进而触发页签的 onFocusChange 把页面切到「正在播放」。这里在移除期间屏蔽页签自动切换。
        homeView?.suppressTabFocus = true
        root.removeView(kb)
        homeView?.suppressTabFocus = false
        val back = keyboardReturnFocus
        keyboardReturnFocus = null
        back?.let { if (it.parent != null) it.requestFocus() }
    }

    fun hideIme(view: View? = null) {
        try {
            val v = view ?: currentFocus ?: return
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            imm.hideSoftInputFromWindow(v.windowToken, 0)
        } catch (_: Throwable) {
        }
    }

    // ---------------------------------------------------------------- 生命周期

    @Suppress("DEPRECATION")
    fun hideSystemUi() {
        try {
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                )
        } catch (_: Throwable) {
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    override fun onResume() {
        super.onResume()
        hideSystemUi()
        val dv = dramaView
        if (dv != null) {
            dv.onResume()
            return
        }
        val cv = castView
        if (cv != null) {
            cv.onResume()
            return
        }
        controller?.start()
        homeView?.let { hv -> hv.post { if (currentFocus == null) hv.requestInitialFocus() } }
    }

    override fun onPause() {
        super.onPause()
        hideIme()
        val dv = dramaView
        val cv = castView
        if (dv != null) dv.onPause() else if (cv != null) cv.onPause() else controller?.stop()
    }

    override fun onDestroy() {
        castView?.shutdown()
        castView = null
        teardownHome()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- 遥控器按键

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            if (castView != null) {
                // 投屏界面：方向键 / OK 交给系统做焦点移动与点击；媒体键不控制听歌房（控制器已暂停）
                // 每次按键顺手重新收起状态栏/导航栏（部分固件按键会唤出系统栏）
                hideSystemUi()
                return super.dispatchKeyEvent(event)
            }
            val dv = dramaView
            if (dv != null) {
                if (dv.handleMediaKey(event.keyCode)) return true
                // 播放控件隐藏时：方向/OK/菜单键先唤出控件，不传给被隐藏的按钮
                if (dv.handleKeyDownForOverlay(event.keyCode)) return true
                return super.dispatchKeyEvent(event)
            }
            val c = controller
            when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                KeyEvent.KEYCODE_HEADSETHOOK,
                KeyEvent.KEYCODE_MEDIA_PLAY,
                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    if (c != null) {
                        c.togglePlay()
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_NEXT -> {
                    if (c != null) {
                        c.skip()
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                    if (c != null) {
                        c.restartTrack()
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    if (c != null) {
                        c.seekBy(15_000L)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    if (c != null) {
                        c.seekBy(-15_000L)
                        return true
                    }
                }
                KeyEvent.KEYCODE_CHANNEL_UP -> {
                    if (c != null) {
                        c.adjustVolume(0.05f)
                        return true
                    }
                }
                KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                    if (c != null) {
                        c.adjustVolume(-0.05f)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MUTE -> {
                    if (c != null) {
                        c.toggleMute()
                        return true
                    }
                }
                KeyEvent.KEYCODE_MENU -> {
                    if (c != null && keyboardView == null) {
                        c.calibrateClock()
                        homeView?.showToast("正在重新对时…", false)
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (keyboardView != null) {
            closeKeyboard()
            return
        }
        val cv = castView
        if (cv != null) {
            if (cv.handleBack()) return
            exitCast()
            return
        }
        val dv = dramaView
        if (dv != null) {
            if (dv.handleBack()) return
            exitDrama()
            return
        }
        if (loginView != null) {
            finish()
            return
        }
        val hv = homeView
        if (hv != null) {
            if (hv.handleBack()) return
            val now = SystemClock.elapsedRealtime()
            if (now - lastBackAt < 2500) {
                finish()
                return
            }
            lastBackAt = now
            hv.showToast("再按一次返回退出应用", false)
            return
        }
        super.onBackPressed()
    }
}
