package cn.clubspace.tv

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Process
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 全局崩溃日志。
 *
 * 微鲸这类 YunOS 电视没法方便地接 adb 看 logcat，所以进程里任何未捕获异常都落盘并上报：
 *   - 内部存储 files/last-crash.txt：下次启动时 MainActivity 会弹窗把它显示在屏幕上
 *   - 外部 files/crash.txt（Android/data/cn.clubspace.tv/files/）：文件管理器/电脑能直接拷出来
 *   - POST {server_url}/api/tv/crash：服务端落到 DATA_DIR/tv-crash.log（不用连 adb 也能看）
 * 同时照常抛给系统，保证行为与原生日志一致。
 */
class WlApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // ExoPlayer 的 HTTP 数据源走进程默认 HttpsURLConnection（Android 5.x 不认 network_security_config），
        // 把内置社团根 CA 也装到默认 SSL 工厂，短剧视频流才不会报证书错误。
        installGlobalSslTrust(this)
        CrashLog.installCrashHandler(this)
    }
}

object CrashLog {
    private const val TAG = "WlTv"
    private const val FILE = "last-crash.txt"
    private const val PREFS = "wl_tv"

    fun installCrashHandler(app: Application) {
        val prev = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            val text = format(thread, error)
            try {
                writeText(app, text)
            } catch (_: Throwable) {
            }
            try {
                uploadBlocking(app, text)
            } catch (_: Throwable) {
            }
            try {
                prev?.uncaughtException(thread, error)
            } catch (_: Throwable) {
            }
            try {
                Process.killProcess(Process.myPid())
            } catch (_: Throwable) {
            }
            kotlin.system.exitProcess(10)
        }
    }

    fun deviceInfo(): String =
        "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"

    fun format(thread: Thread, error: Throwable): String = buildString {
        append("time: ")
        append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date()))
        append('\n')
        append("device: ").append(deviceInfo()).append('\n')
        append("thread: ").append(thread.name).append('\n')
        append(Log.getStackTraceString(error))
    }

    fun writeText(context: Context, text: String) {
        try {
            File(context.filesDir, FILE).writeText(text)
        } catch (_: Throwable) {
        }
        try {
            context.getExternalFilesDir(null)?.let { File(it, "crash.txt").writeText(text) }
        } catch (_: Throwable) {
        }
        try {
            Log.e(TAG, "CRASH\n$text")
        } catch (_: Throwable) {
        }
    }

    fun write(context: Context, thread: Thread, error: Throwable) {
        writeText(context, format(thread, error))
    }

    /**
     * 崩溃线程里同步等最多 2.2 秒，把堆栈 POST 给服务端（`/api/tv/crash`）。
     * 服务地址与会话 cookie 直接读 `wl_tv` prefs（与 Api 同一个文件、同一组键），
     * 这样即使崩溃发生在 Api 实例还没建好时也能上报。
     */
    private fun uploadBlocking(context: Context, text: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val server = prefs.getString("server_url", null)?.trim()?.trimEnd('/') ?: return
        if (server.isEmpty()) return
        val cookie = prefs.getString("session_cookie", null)
        val worker = Thread {
            var conn: HttpURLConnection? = null
            try {
                val c = URL("$server/api/tv/crash").openConnection() as HttpURLConnection
                conn = c
                c.connectTimeout = 2000
                c.readTimeout = 2000
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                if (!cookie.isNullOrEmpty()) c.setRequestProperty("Cookie", cookie)
                val body = JSONObject().put("text", text.take(30000)).toString()
                c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                c.responseCode
            } catch (_: Throwable) {
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
            }
        }
        worker.isDaemon = true
        worker.start()
        try {
            worker.join(2200L)
        } catch (_: Throwable) {
        }
    }

    fun read(context: Context): String? = try {
        val f = File(context.filesDir, FILE)
        if (f.exists()) f.readText().trim().takeIf { it.isNotEmpty() } else null
    } catch (_: Throwable) {
        null
    }

    fun clear(context: Context) {
        try {
            File(context.filesDir, FILE).delete()
        } catch (_: Throwable) {
        }
    }
}
