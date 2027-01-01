package cn.clubspace.tv

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.util.LruCache
import java.util.concurrent.ExecutorService

/**
 * 短剧封面加载：内存 LRU + 后台线程下载 + 按显示宽度降采样。
 *
 * 封面走 [Api.fetchBytes]（带会话 Cookie、内置社团根 CA），地址是服务端给的
 * `/api/drama/cover?p=...`。失败一律返回 null，卡片用渐变占位图兜底，不影响列表。
 */
class CoverLoader(
    private val api: Api,
    private val io: ExecutorService,
    private val main: Handler,
) {
    private val cache = object : LruCache<String, Bitmap>(16 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }

    /** 同一地址只下一次；同一地址的多个回调等一次下载完一起通知。 */
    private val waiting = HashMap<String, MutableList<(Bitmap?) -> Unit>>()

    /**
     * 同步命中缓存时直接返回 bitmap 且不触发回调；
     * 未命中时后台加载，完成后在主线程回调（可能为 null）。
     */
    fun load(path: String?, maxWidth: Int = 360, callback: (Bitmap?) -> Unit): Bitmap? {
        if (path.isNullOrEmpty()) return null
        cache.get(path)?.let { return it }
        synchronized(this) {
            waiting.getOrPut(path) { ArrayList() }.add(callback)
            if (waiting[path]!!.size > 1) return null
        }
        io.execute {
            val bmp = try {
                val bytes = api.fetchBytes(path)
                if (bytes == null) null else decodeScaled(bytes, maxWidth)
            } catch (_: Throwable) {
                null
            }
            if (bmp != null) cache.put(path, bmp)
            val callbacks = synchronized(this) { waiting.remove(path) ?: emptyList() }
            main.post {
                for (cb in callbacks) cb(bmp)
            }
        }
        return null
    }

    private fun decodeScaled(bytes: ByteArray, maxWidth: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }
}
