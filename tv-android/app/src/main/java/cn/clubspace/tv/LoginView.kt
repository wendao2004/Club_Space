package cn.clubspace.tv

import android.content.Context
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView

/** 登录页：服务器地址 / 用户名 / 密码 /（可选）两步验证动态口令。全部用自绘键盘输入。 */
class LoginView(
    private val host: MainActivity,
    initialMessage: String?,
) : LinearLayout(host) {

    private val prefs = host.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE)

    private var serverUrl: String = host.serverUrl
    private var username: String = prefs.getString("username", "") ?: ""
    private var password: String = ""
    private var totp: String = ""
    private var totpChallenge: String? = null
    private var busy = false

    private val serverRow: FieldRow
    private val userRow: FieldRow
    private val passRow: FieldRow
    private val totpRow: FieldRow
    private val loginBtn: TextView
    private val statusView: TextView

    init {
        orientation = VERTICAL
        setBackgroundColor(Ui.BG)
        val padH = Ui.dp(host, 96f)
        setPadding(padH, Ui.dp(host, 36f), padH, Ui.dp(host, 28f))

        addView(Ui.text(host, "社团空间", 40f, Ui.FG, bold = true))
        addView(
            Ui.text(host, "电视端 · 原生播放（不依赖 WebView）", 18f, Ui.MUTED).apply {
                setPadding(0, Ui.dp(host, 6f), 0, Ui.dp(host, 22f))
            },
        )

        serverRow = field("服务器地址")
        userRow = field("用户名")
        passRow = field("密码")
        totpRow = field("两步验证 · 动态口令（6 位数字）")
        totpRow.visibility = GONE

        serverRow.setValue(serverUrl)
        userRow.setValue(username)
        passRow.setValue(password)
        totpRow.setValue(totp)

        serverRow.setOnClickListener {
            host.openKeyboard("服务器地址（http:// 或 https:// 开头）", serverUrl, false) { v ->
                val next = v.trim()
                if (next.isEmpty()) {
                    setStatus("服务器地址不能为空", true)
                    return@openKeyboard
                }
                serverUrl = host.applyServerUrl(next)
                serverRow.setValue(serverUrl)
                setStatus("服务器地址已保存", false)
            }
        }
        userRow.setOnClickListener {
            resetTotpIfNeeded()
            host.openKeyboard("用户名", username, false) { v ->
                username = v.trim()
                userRow.setValue(username)
            }
        }
        passRow.setOnClickListener {
            resetTotpIfNeeded()
            host.openKeyboard("密码", password, true) { v ->
                password = v
                passRow.setValue(password, "•".repeat(password.length))
            }
        }
        totpRow.setOnClickListener {
            host.openKeyboard("动态口令（6 位数字）", totp, false) { v ->
                totp = v.filter { it.isDigit() }.take(6)
                totpRow.setValue(totp)
            }
        }

        loginBtn = Ui.button(host, "登录", primary = true, sp = 23f).apply {
            id = android.view.View.generateViewId()
            layoutParams = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                topMargin = Ui.dp(host, 8f)
            }
            minWidth = Ui.dp(host, 220f)
            setOnClickListener { submit() }
        }
        addView(loginBtn)

        statusView = Ui.text(host, initialMessage ?: "请输入用户名和密码登录（首次在一台设备登录后 30 天内免登录）", 19f, Ui.MUTED).apply {
            setPadding(0, Ui.dp(host, 18f), 0, 0)
            maxLines = 3
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        addView(statusView)

        val spacer = android.view.View(host)
        addView(spacer, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

        addView(
            Ui.text(
                host,
                "方向键选择 · OK 编辑 / 确认 · 返回键退出\n" +
                    "服务器地址默认是局域网直连 NAS（https://192.168.1.243:9443）",
                16f,
                Ui.MUTED,
            ).apply { gravity = Gravity.START; setLineSpacing(Ui.dp(host, 3f).toFloat(), 1f) },
        )

        updateFocusChain()
    }

    /**
     * 焦点链：服务器 → 用户名 → 密码 →（动态口令，仅两步验证时）→ 登录。
     * 必须有显式 nextFocus 链：两步验证行是 GONE 时，默认焦点搜索在 YunOS 上会留在原地。
     */
    private fun updateFocusChain() {
        serverRow.nextFocusDownId = userRow.id
        userRow.nextFocusUpId = serverRow.id
        userRow.nextFocusDownId = passRow.id
        passRow.nextFocusUpId = userRow.id
        if (totpChallenge != null) {
            passRow.nextFocusDownId = totpRow.id
            totpRow.nextFocusUpId = passRow.id
            totpRow.nextFocusDownId = loginBtn.id
            loginBtn.nextFocusUpId = totpRow.id
        } else {
            passRow.nextFocusDownId = loginBtn.id
            loginBtn.nextFocusUpId = passRow.id
        }
        loginBtn.nextFocusDownId = serverRow.id
    }

    private fun field(label: String): FieldRow {
        val row = FieldRow(host, label)
        row.id = android.view.View.generateViewId()
        addView(
            row,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = Ui.dp(host, 12f)
            },
        )
        return row
    }

    private fun resetTotpIfNeeded() {
        if (totpChallenge != null) {
            totpChallenge = null
            totp = ""
            totpRow.visibility = GONE
            totpRow.setValue("")
            loginBtn.text = "登录"
            updateFocusChain()
        }
    }

    private fun setStatus(text: String, error: Boolean) {
        statusView.text = text
        statusView.setTextColor(if (error) Ui.DANGER else Ui.MUTED)
    }

    fun focusInitial() {
        if (username.isEmpty()) userRow.requestFocus() else passRow.requestFocus()
    }

    fun handleBack(): Boolean {
        host.finish()
        return true
    }

    private fun submit() {
        if (busy) return
        val api = host.api
        val challenge = totpChallenge
        if (challenge == null) {
            if (username.isEmpty()) {
                setStatus("请先输入用户名", true)
                userRow.requestFocus()
                return
            }
            if (password.isEmpty()) {
                setStatus("请先输入密码", true)
                passRow.requestFocus()
                return
            }
            busy = true
            loginBtn.text = "正在登录…"
            setStatus("正在连接服务器并登录…", false)
            val u = username
            val p = password
            Thread {
                try {
                    val res = api.login(u, p)
                    host.runOnUi {
                        busy = false
                        if (res.optBoolean("needTotp")) {
                            totpChallenge = res.optString("challenge")
                            totp = ""
                            totpRow.setValue("")
                            totpRow.visibility = VISIBLE
                            loginBtn.text = "验证并登录"
                            updateFocusChain()
                            setStatus("该账号开启了两步验证，请输入动态口令（6 位数字）", false)
                            totpRow.requestFocus()
                        } else {
                            onLoginSuccess(res)
                        }
                    }
                } catch (t: Throwable) {
                    host.runOnUi {
                        busy = false
                        loginBtn.text = "登录"
                        setStatus(errorText(t), true)
                    }
                }
            }.start()
        } else {
            val code = totp.trim()
            if (code.length != 6) {
                setStatus("请输入 6 位动态口令", true)
                totpRow.requestFocus()
                return
            }
            busy = true
            loginBtn.text = "正在验证…"
            setStatus("正在校验动态口令…", false)
            Thread {
                try {
                    val res = api.loginTotp(challenge, code)
                    host.runOnUi {
                        busy = false
                        if (res.optJSONObject("user") != null) {
                            onLoginSuccess(res)
                        } else {
                            loginBtn.text = "验证并登录"
                            setStatus("动态口令校验失败，请重试", true)
                        }
                    }
                } catch (t: Throwable) {
                    host.runOnUi {
                        busy = false
                        loginBtn.text = "验证并登录"
                        setStatus(errorText(t), true)
                    }
                }
            }.start()
        }
    }

    private fun onLoginSuccess(res: org.json.JSONObject) {
        loginBtn.text = "登录"
        prefs.edit().putString("username", username).putString("server_url", serverUrl).apply()
        setStatus("登录成功，正在进入听歌房…", false)
        host.showHome()
    }

    private fun errorText(t: Throwable): String = when (t) {
        is ApiException -> t.message ?: "请求失败"
        else -> t.message?.takeIf { it.isNotBlank() } ?: "网络错误，请检查服务器地址与网络"
    }
}
