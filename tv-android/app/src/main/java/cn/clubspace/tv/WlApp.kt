package cn.clubspace.tv

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Process
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 全局崩溃日志。
 *
 * 微鲸这类 YunOS 电视没法方便地接 adb 看 logcat，所以进程里任何未捕获异常都落盘：
 *   - 内部存储 files/last-crash.txt：下次启动时 MainActivity 会把它直接显示在屏幕上
 *   - 外部 files/crash.txt（Android/data/cn.clubspace.tv/files/）：文件管理器/电脑能直接拷出来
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

    fun installCrashHandler(app: Application) {
        val prev = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                write(app, thread, error)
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

    fun write(context: Context, thread: Thread, error: Throwable) {
        val text = buildString {
            append("time: ")
            append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date()))
            append('\n')
            append("device: ").append(deviceInfo()).append('\n')
            append("thread: ").append(thread.name).append('\n')
            append(Log.getStackTraceString(error))
        }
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
