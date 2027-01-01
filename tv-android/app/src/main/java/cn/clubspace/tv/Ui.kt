package cn.clubspace.tv

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/** 统一的配色、圆角背景与基础控件（原生 View，不依赖 AndroidX）。 */
object Ui {
    val BG = Color.parseColor("#070b14")
    val PANEL = Color.parseColor("#0d1527")
    val ITEM = Color.parseColor("#131d33")
    val ITEM_FOCUS = Color.parseColor("#23365e")
    val STROKE = Color.parseColor("#223252")
    val FG = Color.parseColor("#eef3fb")
    val MUTED = Color.parseColor("#9fb2cd")
    val ACCENT = Color.parseColor("#4f9cff")
    val WARN = Color.parseColor("#ffd166")
    val DANGER = Color.parseColor("#ff6b6b")
    val OK = Color.parseColor("#46d39a")

    fun dp(ctx: Context, v: Float): Int = (v * ctx.resources.displayMetrics.density + 0.5f).toInt()

    fun roundRect(ctx: Context, fill: Int, stroke: Int?, strokeDp: Float = 2f, radiusDp: Float = 12f): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(ctx, radiusDp).toFloat()
            setColor(fill)
            if (stroke != null) setStroke(dp(ctx, strokeDp), stroke)
        }

    private fun stateList(normal: GradientDrawable, focused: GradientDrawable): StateListDrawable =
        StateListDrawable().apply {
            addState(intArrayOf(-android.R.attr.state_enabled), normal)
            addState(intArrayOf(android.R.attr.state_focused), focused)
            addState(intArrayOf(android.R.attr.state_pressed), focused)
            addState(intArrayOf(), normal)
        }

    /** 列表行 / 输入行：聚焦时黄框高亮。 */
    fun focusBg(ctx: Context): StateListDrawable =
        stateList(roundRect(ctx, ITEM, STROKE, 1.5f), roundRect(ctx, ITEM_FOCUS, WARN, 3f))

    fun inputBg(ctx: Context): StateListDrawable =
        stateList(roundRect(ctx, PANEL, STROKE, 1.5f), roundRect(ctx, ITEM_FOCUS, WARN, 3f))

    /** 胶囊按钮。 */
    fun pillBg(ctx: Context, fill: Int, stroke: Int?): StateListDrawable =
        stateList(
            roundRect(ctx, fill, stroke, 1.5f, 22f),
            roundRect(ctx, if (fill == ACCENT) ACCENT else ITEM_FOCUS, WARN, 3f, 22f),
        )

    fun text(ctx: Context, s: CharSequence = "", sp: Float = 18f, color: Int = FG, bold: Boolean = false): TextView =
        TextView(ctx).apply {
            text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
            setTextColor(color)
            if (bold) typeface = Typeface.DEFAULT_BOLD
            includeFontPadding = false
        }

    fun button(ctx: Context, label: CharSequence, primary: Boolean = false, sp: Float = 20f): TextView =
        TextView(ctx).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
            setTextColor(if (primary) Color.WHITE else FG)
            gravity = Gravity.CENTER
            isFocusable = true
            isClickable = true
            setBackground(pillBg(ctx, if (primary) ACCENT else ITEM, if (primary) null else STROKE))
            val px = dp(ctx, 20f)
            setPadding(px, dp(ctx, 12f), px, dp(ctx, 12f))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { rightMargin = dp(ctx, 12f) }
        }

    fun isFocusInside(v: View?, ancestor: View): Boolean {
        var cur = v
        while (cur != null) {
            if (cur === ancestor) return true
            cur = cur.parent as? View
        }
        return false
    }

    fun formatTime(ms: Long): String {
        val total = (ms.coerceAtLeast(0) / 1000).toInt()
        val h = total / 3600
        val m = (total % 3600) / 60
        val s = total % 60
        return if (h > 0) String.format("%d:%02d:%02d", h, m, s) else String.format("%02d:%02d", m, s)
    }
}

/** 两行列表行：主标题 + 副标题，可聚焦可点击。 */
class RowView(ctx: Context, title: String, sub: String = "", titleSp: Float = 20f, subSp: Float = 15f) : LinearLayout(ctx) {
    val titleView: TextView
    val subView: TextView

    init {
        orientation = VERTICAL
        isFocusable = true
        isClickable = true
        setBackground(Ui.focusBg(ctx))
        val px = Ui.dp(ctx, 16f)
        setPadding(px, Ui.dp(ctx, 10f), px, Ui.dp(ctx, 10f))
        layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = Ui.dp(ctx, 8f)
        }
        titleView = Ui.text(ctx, title, titleSp, Ui.FG).apply {
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        addView(titleView)
        subView = Ui.text(ctx, sub, subSp, Ui.MUTED).apply {
            setPadding(0, Ui.dp(ctx, 4f), 0, 0)
        }
        addView(subView)
        subView.visibility = if (sub.isEmpty()) GONE else VISIBLE
    }

    fun setTitle(t: String) {
        titleView.text = t
    }

    fun setSub(t: String, color: Int = Ui.MUTED) {
        subView.text = t
        subView.setTextColor(color)
        subView.visibility = if (t.isEmpty()) GONE else VISIBLE
    }
}

/** 表单字段行：小标签 + 当前值。按 OK 唤起自绘键盘。 */
class FieldRow(ctx: Context, label: String) : LinearLayout(ctx) {
    private val labelView: TextView
    private val valueView: TextView

    init {
        orientation = VERTICAL
        isFocusable = true
        isClickable = true
        setBackground(Ui.focusBg(ctx))
        val px = Ui.dp(ctx, 18f)
        setPadding(px, Ui.dp(ctx, 10f), px, Ui.dp(ctx, 12f))
        labelView = Ui.text(ctx, label, 14f, Ui.MUTED)
        addView(labelView)
        valueView = Ui.text(ctx, "", 21f, Ui.FG).apply {
            setSingleLine(true)
            ellipsize = android.text.TextUtils.TruncateAt.START
            setPadding(0, Ui.dp(ctx, 5f), 0, 0)
        }
        addView(valueView)
    }

    fun setValue(v: String, display: String = v) {
        valueView.text = if (v.isEmpty()) "（未设置）" else display
        valueView.setTextColor(if (v.isEmpty()) Ui.MUTED else Ui.FG)
    }
}

/** 进度条（细圆角线，避免系统 ProgressBar 的主题差异）。 */
class ProgressLine(ctx: Context) : View(ctx) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    var fraction: Float = 0f
        set(value) {
            field = value.coerceIn(0f, 1f)
            invalidate()
        }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val h = height.toFloat()
        val r = h / 2f
        paint.color = Ui.STROKE
        canvas.drawRoundRect(RectF(0f, 0f, width.toFloat(), h), r, r, paint)
        val w = width * fraction
        if (w > 0f) {
            paint.color = Ui.ACCENT
            canvas.drawRoundRect(RectF(0f, 0f, w.coerceAtLeast(h), h), r, r, paint)
        }
    }
}

/** 封面：按曲名哈希生成渐变底色 + 首字。 */
class CoverView(ctx: Context) : View(ctx) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var c1 = Color.parseColor("#2b4a86")
    private var c2 = Color.parseColor("#1b2a4a")
    private var initial = "♪"

    fun setTrack(name: String?) {
        val n = name?.trim().orEmpty()
        initial = if (n.isEmpty()) "♪" else n.substring(0, 1)
        var h = 0
        for (ch in n) h = (h * 31 + ch.code) and 0x7fffffff
        val hue1 = (h % 360).toFloat()
        val hue2 = (hue1 + 42f) % 360f
        c1 = Color.HSVToColor(floatArrayOf(hue1, 0.55f, 0.72f))
        c2 = Color.HSVToColor(floatArrayOf(hue2, 0.62f, 0.40f))
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        val r = Ui.dp(context, 24f).toFloat()
        paint.shader = LinearGradient(0f, 0f, w, h, c1, c2, Shader.TileMode.CLAMP)
        canvas.drawRoundRect(RectF(0f, 0f, w, h), r, r, paint)
        paint.shader = null
        paint.color = Color.argb(36, 255, 255, 255)
        canvas.drawCircle(w * 0.78f, h * 0.20f, w * 0.30f, paint)
        paint.color = Color.WHITE
        paint.textSize = w * 0.42f
        paint.typeface = Typeface.DEFAULT_BOLD
        val tw = paint.measureText(initial)
        val fm = paint.fontMetrics
        canvas.drawText(initial, (w - tw) / 2f, h / 2f - (fm.ascent + fm.descent) / 2f, paint)
    }
}
