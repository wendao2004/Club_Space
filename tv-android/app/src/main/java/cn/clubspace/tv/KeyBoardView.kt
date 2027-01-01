package cn.clubspace.tv

import android.content.Context
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.min

/** 精简拼音字表（res/raw/pinyin_dict.txt，410 个音节、GB2312 常用字按常用度排序）。 */
object PinyinDict {
    private var map: Map<String, String>? = null

    fun ensure(ctx: Context): Map<String, String> {
        map?.let { return it }
        val m = HashMap<String, String>()
        try {
            ctx.applicationContext.resources.openRawResource(R.raw.pinyin_dict).bufferedReader(Charsets.UTF_8)
                .useLines { lines ->
                    for (line in lines) {
                        val i = line.indexOf(':')
                        if (i > 0) m[line.substring(0, i)] = line.substring(i + 1)
                    }
                }
        } catch (_: Throwable) {
        }
        map = m
        return m
    }

    fun lookup(ctx: Context, pinyin: String): String = ensure(ctx)[pinyin.lowercase()] ?: ""
}

/**
 * 遥控器用的屏幕键盘（纯 View 自绘，不依赖系统输入法）。
 *
 * 为什么不用系统输入法：W50A 这类 YunOS 电视的 com.aliyun.mobile.ime 自己就因为系统
 * 禁用的 WebView 在后台崩溃，实测 mShowRequested=true 但输入法窗口根本不会出现。
 *
 * 两种模式：
 *  - 普通 ASCII 模式（登录用）：字母/数字/符号 + 大小写切换；
 *  - 拼音模式（在线搜索用）：字母先进入拼音缓冲区，顶部候选栏列出候选字，方向键上到
 *    候选栏选字；按「空格」可以直接把字母原样输出（英文搜索）。
 */
class KeyBoardView(
    private val host: MainActivity,
    title: String,
    initial: String,
    private val masked: Boolean,
    private val pinyinMode: Boolean,
    private val onDone: (String) -> Unit,
) : LinearLayout(host) {

    private var value: String = initial.take(160)
    private var compose: String = ""
    private var upper = false
    private val letters = ArrayList<Pair<TextView, Char>>()
    private val rows = ArrayList<List<TextView>>()

    private val preview: TextView
    private val candidateBar: LinearLayout
    private val hintView: TextView

    private var candidates: String = ""
    private var candidateOffset = 0

    companion object {
        private const val PAGE = 15
    }

    init {
        orientation = VERTICAL
        setBackgroundColor(Ui.BG)
        val padH = Ui.dp(context, 40f)
        val padV = Ui.dp(context, 22f)
        setPadding(padH, padV, padH, padV)

        addView(
            Ui.text(context, if (pinyinMode) "$title（拼音选字 · 空格输出字母）" else title, 23f, Ui.WARN, bold = true).apply {
                setPadding(0, 0, 0, Ui.dp(context, 10f))
            },
        )
        preview = Ui.text(context, "", 25f, Ui.FG).apply {
            setSingleLine(true)
            ellipsize = android.text.TextUtils.TruncateAt.START
            gravity = Gravity.CENTER_VERTICAL
            setBackground(Ui.roundRect(context, Ui.PANEL, Ui.STROKE, 1.5f, 12f))
            setPadding(Ui.dp(context, 16f), Ui.dp(context, 12f), Ui.dp(context, 16f), Ui.dp(context, 12f))
        }
        addView(
            preview,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = Ui.dp(context, 8f)
            },
        )

        // 候选字栏（仅拼音模式、有拼音缓冲区时显示）
        candidateBar = LinearLayout(context).apply {
            orientation = HORIZONTAL
            visibility = GONE
        }
        addView(
            candidateBar,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = Ui.dp(context, 4f)
            },
        )

        // 字母行（拼音模式下始终小写）
        addRow(listOf("a", "b", "c", "d", "e", "f", "g", "h", "i", "j").map { letterKey(it) })
        addRow(listOf("k", "l", "m", "n", "o", "p", "q", "r", "s", "t").map { letterKey(it) })
        val row3 = ArrayList<TextView>()
        for (ch in listOf("u", "v", "w", "x", "y", "z")) row3.add(letterKey(ch))
        row3.add(makeKey("退格", 2f) { backspace() })
        row3.add(makeKey("清空", 2f) { value = ""; compose = ""; refreshCandidates(); updatePreview() })
        addRow(row3)

        // 数字
        addRow("1234567890".map { ch -> makeKey(ch.toString(), 1f) { inputChar(ch.toString()) } })

        // 符号（覆盖网址、用户名常见字符；拼音模式下这些字符不进拼音缓冲区）
        addRow(
            listOf("-", "_", ".", ":", "/", "@", "#", "!", "?", "%", "&", "=").map { ch ->
                makeKey(ch, 1f) { inputChar(ch) }
            },
        )

        // 底部功能键
        val bottom = ArrayList<TextView>()
        if (pinyinMode) {
            bottom.add(makeKey("空格", 2f) { space() })
        } else {
            bottom.add(makeKey("Aa 大小写", 2f) { toggleCase() })
        }
        bottom.add(makeKey("取消", 4f) { host.closeKeyboard() })
        bottom.add(
            makeKey("完成", 4f) {
                flushComposeRaw()
                val v = value
                host.closeKeyboard()
                onDone(v)
            },
        )
        addRow(bottom)

        hintView = Ui.text(
            context,
            if (pinyinMode) "字母=拼音 · 上方向键进候选栏选字 · 空格=输出字母 · 返回键收起"
            else "方向键移动 · OK 输入 · 返回键收起键盘",
            15f,
            Ui.MUTED,
        ).apply {
            gravity = Gravity.CENTER
            setPadding(0, Ui.dp(context, 10f), 0, 0)
        }
        addView(hintView)

        linkFocus()
        updatePreview()
    }

    // ---------------------------------------------------------------- 构建

    private fun addRow(keys: List<TextView>) {
        val row = LinearLayout(context).apply { orientation = HORIZONTAL }
        for (k in keys) row.addView(k)
        rows.add(keys)
        addView(row)
    }

    private fun letterKey(ch: String): TextView {
        val view = makeKey(if (upper) ch.uppercase() else ch, 1f) {
            if (pinyinMode) inputCompose(ch) else inputChar(if (upper) ch.uppercase() else ch)
        }
        if (!pinyinMode) letters.add(view to ch[0])
        return view
    }

    private fun makeKey(label: String, weight: Float, onClick: () -> Unit): TextView {
        val ctx: Context = context
        return TextView(ctx).apply {
            id = View.generateViewId()
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setTextColor(Ui.FG)
            gravity = Gravity.CENTER
            isFocusable = true
            isClickable = true
            setBackground(Ui.focusBg(ctx))
            layoutParams = LayoutParams(0, Ui.dp(ctx, 50f), weight).apply {
                setMargins(Ui.dp(ctx, 4f), Ui.dp(ctx, 4f), Ui.dp(ctx, 4f), Ui.dp(ctx, 4f))
            }
            setOnClickListener { onClick() }
        }
    }

    private fun makeCandidateKey(label: String, weight: Float, onClick: () -> Unit): TextView {
        val ctx: Context = context
        return TextView(ctx).apply {
            id = View.generateViewId()
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTextColor(Ui.FG)
            gravity = Gravity.CENTER
            isFocusable = true
            isClickable = true
            setBackground(Ui.focusBg(ctx))
            minWidth = Ui.dp(ctx, 60f)
            setPadding(Ui.dp(ctx, 8f), 0, Ui.dp(ctx, 8f), 0)
            layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, Ui.dp(ctx, 48f)).apply {
                setMargins(Ui.dp(ctx, 3f), Ui.dp(ctx, 3f), Ui.dp(ctx, 3f), Ui.dp(ctx, 3f))
            }
            setOnClickListener { onClick() }
        }
    }

    /** 按当前布局重算方向键焦点链（候选栏出现/消失后也要重算）。 */
    private fun linkFocus() {
        val candCount = if (candidateBar.visibility == View.VISIBLE) candidateBar.childCount else 0
        for (i in 0 until candCount) {
            val v = candidateBar.getChildAt(i) as? TextView ?: continue
            if (i > 0) v.nextFocusLeftId = candidateBar.getChildAt(i - 1).id
            if (i < candCount - 1) v.nextFocusRightId = candidateBar.getChildAt(i + 1).id
            val downRow = rows[0]
            v.nextFocusDownId = downRow[min(i, downRow.size - 1)].id
        }
        for ((r, row) in rows.withIndex()) {
            for ((i, v) in row.withIndex()) {
                if (i > 0) v.nextFocusLeftId = row[i - 1].id
                if (i < row.size - 1) v.nextFocusRightId = row[i + 1].id
                if (r == 0) {
                    if (candCount > 0) v.nextFocusUpId = candidateBar.getChildAt(min(i, candCount - 1)).id
                } else {
                    val above = rows[r - 1]
                    v.nextFocusUpId = above[min(i, above.size - 1)].id
                }
                val below = rows.getOrNull(r + 1)
                if (below != null) v.nextFocusDownId = below[min(i, below.size - 1)].id else v.nextFocusDownId = 0
            }
        }
    }

    // ---------------------------------------------------------------- 输入逻辑

    private fun inputChar(s: String) {
        if (pinyinMode && compose.isNotEmpty()) flushComposeRaw()
        if (value.length >= 160) return
        value += s
        updatePreview()
    }

    private fun inputCompose(ch: String) {
        if (compose.length >= 16) return
        compose += ch
        refreshCandidates()
        updatePreview()
    }

    private fun space() {
        if (compose.isNotEmpty()) {
            flushComposeRaw()
        } else if (value.length < 160) {
            value += " "
        }
        updatePreview()
    }

    private fun flushComposeRaw() {
        if (compose.isNotEmpty()) {
            if (value.length + compose.length <= 160) value += compose
            compose = ""
            refreshCandidates()
        }
    }

    private fun backspace() {
        if (compose.isNotEmpty()) {
            compose = compose.dropLast(1)
            refreshCandidates()
        } else if (value.isNotEmpty()) {
            value = value.dropLast(1)
        }
        updatePreview()
    }

    private fun commitCandidate(ch: String) {
        if (value.length < 160) value += ch
        compose = ""
        refreshCandidates()
        updatePreview()
        rows[0].firstOrNull()?.requestFocus()
    }

    private fun toggleCase() {
        upper = !upper
        for ((view, ch) in letters) {
            view.text = if (upper) ch.uppercase() else ch.toString()
        }
    }

    private fun updatePreview() {
        if (value.isEmpty() && compose.isEmpty()) {
            preview.text = "（空）"
            preview.setTextColor(Ui.MUTED)
            return
        }
        preview.setTextColor(Ui.FG)
        preview.text = when {
            masked -> "•".repeat(value.length)
            compose.isNotEmpty() -> "$value$compose"
            else -> value
        }
    }

    // ---------------------------------------------------------------- 候选栏

    private fun refreshCandidates() {
        candidates = if (pinyinMode && compose.isNotEmpty()) PinyinDict.lookup(context, compose) else ""
        candidateOffset = 0
        renderCandidates()
    }

    private fun renderCandidates() {
        candidateBar.removeAllViews()
        if (candidates.isEmpty()) {
            candidateBar.visibility = View.GONE
            linkFocus()
            return
        }
        val start = candidateOffset.coerceIn(0, (candidates.length - 1).coerceAtLeast(0))
        val end = min(candidates.length, start + PAGE)
        val page = candidates.substring(start, end)
        val hasMore = end < candidates.length
        val weight = 1f
        for (ch in page) {
            candidateBar.addView(makeCandidateKey(ch.toString(), weight) { commitCandidate(ch.toString()) })
        }
        if (hasMore) {
            candidateBar.addView(makeCandidateKey("更多▸", 2f) {
                candidateOffset = end
                renderCandidates()
                linkFocus()
                candidateBar.getChildAt(0)?.requestFocus()
            })
        }
        candidateBar.visibility = View.VISIBLE
        linkFocus()
    }

    fun requestInitialFocus() {
        rows.firstOrNull()?.firstOrNull()?.requestFocus()
    }
}
