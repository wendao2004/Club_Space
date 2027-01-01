<!--
  TV 登录页：大字、大输入框，全部用遥控器操作。

  交互约定（useTvKeys + Android WebView）：
  - 进页面焦点自动落在第一个输入框；
  - 聚焦输入框按 OK → Android TV 弹出系统输入法（WebView 原生行为）；
  - 输入框之间用上下键移动；输入框内左右键留给光标；
  - Enter（输入法完成键）提交表单；
  - 首次运行（库里没有用户）显示"创建管理员"，否则普通登录；
  - 管理员账号绑定了两步验证时进入 6 位动态口令界面。
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import { ApiError } from '@/api'
import { useAuth } from '@/stores/auth'
import { tvFocus } from './spatial'
import { useTvKeys } from './useTvKeys'

const auth = useAuth()

const username = ref('')
const displayName = ref('')
const password = ref('')
const password2 = ref('')
const totpCode = ref('')
const busy = ref(false)
const error = ref('')
const firstInput = ref<HTMLInputElement | null>(null)

const totpMode = computed(() => auth.pendingTotp !== null)
const isFirstRun = computed(() => auth.firstRun)

useTvKeys({
  back: () => {
    if (auth.pendingTotp) {
      auth.cancelTotp()
      return true
    }
    const active = document.activeElement
    if (active instanceof HTMLElement && active.tagName === 'INPUT') {
      active.blur()
      return true
    }
    return false
  },
})

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return '操作失败，请重试'
}

async function submit(): Promise<void> {
  if (busy.value) return
  error.value = ''
  const name = username.value.trim()
  if (!name) {
    error.value = '请输入用户名'
    return
  }
  if (!password.value) {
    error.value = '请输入口令'
    return
  }
  busy.value = true
  try {
    if (isFirstRun.value) {
      if (name.length < 3 || name.length > 32) {
        error.value = '用户名需 3-32 位'
        return
      }
      if (!displayName.value.trim()) {
        error.value = '请填写显示名称'
        return
      }
      if (password.value.length < 8) {
        error.value = '口令至少 8 位'
        return
      }
      if (password.value !== password2.value) {
        error.value = '两次输入的口令不一致'
        return
      }
      await auth.register({ username: name, displayName: displayName.value.trim(), password: password.value })
      return
    }
    // 返回 false 表示账号绑定了两步验证，界面切到 totpMode
    await auth.login(name, password.value)
  } catch (err) {
    error.value = messageOf(err)
  } finally {
    busy.value = false
  }
}

async function submitTotp(): Promise<void> {
  if (busy.value) return
  error.value = ''
  const code = totpCode.value.trim()
  if (!/^\d{6}$/.test(code)) {
    error.value = '请输入 6 位动态口令'
    return
  }
  busy.value = true
  try {
    await auth.submitTotp(code)
  } catch (err) {
    error.value = messageOf(err)
  } finally {
    busy.value = false
  }
}

function cancelTotp(): void {
  auth.cancelTotp()
  totpCode.value = ''
  error.value = ''
}

/** 界面状态切换后把焦点放回第一个输入框。 */
function focusFirst(): void {
  void nextTick(() => tvFocus(firstInput.value))
}

onMounted(focusFirst)
watch([totpMode, isFirstRun], focusFirst)
</script>

<template>
  <div class="login">
    <div class="login__glow" aria-hidden="true"></div>
    <div class="login__card">
      <div class="login__brand">
        <span class="login__logo"><Icon name="audio" :size="36" /></span>
        <div class="login__brand-text">
          <h1>{{ auth.siteName || '社团空间' }}</h1>
          <p>电视端 · 听歌房</p>
        </div>
      </div>

      <!-- 两步验证 -->
      <template v-if="totpMode">
        <h2 class="login__title">两步验证</h2>
        <p class="login__desc">请输入验证器 App 里的 6 位动态口令</p>
        <form class="login__form" @submit.prevent="submitTotp">
          <label class="login__field">
            <span>动态口令</span>
            <input
              ref="firstInput"
              v-model="totpCode"
              class="login__input"
              data-tv-focusable
              data-testid="totp"
              inputmode="numeric"
              maxlength="6"
              autocomplete="one-time-code"
              placeholder="6 位数字"
            />
          </label>
          <p v-if="error" class="login__error">{{ error }}</p>
          <div class="login__actions">
            <button type="submit" class="login__btn login__btn--primary" data-tv-focusable :disabled="busy">
              {{ busy ? '验证中…' : '验证并进入' }}
            </button>
            <button type="button" class="login__btn" data-tv-focusable @click="cancelTotp">返回</button>
          </div>
        </form>
      </template>

      <!-- 首次运行：创建管理员 -->
      <template v-else-if="isFirstRun">
        <h2 class="login__title">创建管理员</h2>
        <p class="login__desc">首次运行：第一个账号会成为创建者，之后成员需邀请码注册</p>
        <form class="login__form" @submit.prevent="submit">
          <label class="login__field">
            <span>用户名</span>
            <input
              ref="firstInput"
              v-model="username"
              class="login__input"
              data-tv-focusable
              data-testid="username"
              autocomplete="username"
              placeholder="3-32 位"
            />
          </label>
          <label class="login__field">
            <span>显示名称</span>
            <input
              v-model="displayName"
              class="login__input"
              data-tv-focusable
              data-testid="displayName"
              placeholder="在厅里显示的名字"
            />
          </label>
          <label class="login__field">
            <span>口令</span>
            <input
              v-model="password"
              class="login__input"
              data-tv-focusable
              data-testid="password"
              type="password"
              autocomplete="new-password"
              placeholder="至少 8 位"
            />
          </label>
          <label class="login__field">
            <span>确认口令</span>
            <input
              v-model="password2"
              class="login__input"
              data-tv-focusable
              data-testid="password2"
              type="password"
              autocomplete="new-password"
              placeholder="再输一次"
            />
          </label>
          <p v-if="error" class="login__error">{{ error }}</p>
          <div class="login__actions">
            <button
              type="submit"
              class="login__btn login__btn--primary"
              data-tv-focusable
              data-testid="submit"
              :disabled="busy"
            >
              {{ busy ? '处理中…' : '创建管理员并进入' }}
            </button>
          </div>
        </form>
      </template>

      <!-- 普通登录 -->
      <template v-else>
        <h2 class="login__title">登录</h2>
        <p class="login__desc">用你的平台账号登录；遥控器按 OK 唤起输入键盘</p>
        <form class="login__form" @submit.prevent="submit">
          <label class="login__field">
            <span>用户名</span>
            <input
              ref="firstInput"
              v-model="username"
              class="login__input"
              data-tv-focusable
              data-testid="username"
              autocomplete="username"
              placeholder="用户名"
            />
          </label>
          <label class="login__field">
            <span>口令</span>
            <input
              v-model="password"
              class="login__input"
              data-tv-focusable
              data-testid="password"
              type="password"
              autocomplete="current-password"
              placeholder="口令"
            />
          </label>
          <p v-if="error" class="login__error">{{ error }}</p>
          <div class="login__actions">
            <button
              type="submit"
              class="login__btn login__btn--primary"
              data-tv-focusable
              data-testid="submit"
              :disabled="busy"
            >
              {{ busy ? '登录中…' : '登录' }}
            </button>
          </div>
        </form>
      </template>

      <p class="login__hint">方向键移动 · OK 确认/输入 · 返回键返回</p>
    </div>
  </div>
</template>

<style scoped>
.login {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background:
    radial-gradient(60rem 34rem at 12% -10%, #16386e 0%, transparent 62%),
    radial-gradient(46rem 28rem at 92% 8%, #3a1b6b 0%, transparent 58%),
    #070b14;
}

.login__glow {
  position: absolute;
  inset: 0;
  background: radial-gradient(30rem 18rem at 50% 110%, rgba(79, 156, 255, 0.22), transparent 70%);
  pointer-events: none;
}

.login__card {
  position: relative;
  width: min(46rem, 86vw);
  max-height: 94vh;
  overflow-y: auto;
  padding: 2rem 2.6rem 1.4rem;
  border-radius: 1.4rem;
  background: rgba(14, 21, 38, 0.86);
  border: 0.08rem solid rgba(120, 150, 200, 0.28);
  box-shadow: 0 1.6rem 4rem rgba(0, 0, 0, 0.55);
}

.login__brand {
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-bottom: 1.2rem;
}

.login__logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 3.6rem;
  height: 3.6rem;
  border-radius: 1rem;
  background: linear-gradient(135deg, #4f9cff, #7c5cff);
  color: #fff;
  flex: none;
}

.login__brand-text h1 {
  margin: 0;
  font-size: 1.7rem;
  letter-spacing: 0.02em;
}

.login__brand-text p {
  margin: 0.2rem 0 0;
  font-size: 1rem;
  color: #8fa3c0;
}

.login__title {
  margin: 0 0 0.3rem;
  font-size: 1.6rem;
}

.login__desc {
  margin: 0 0 1.1rem;
  font-size: 1.05rem;
  color: #93a6c4;
  line-height: 1.5;
}

.login__form {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.login__field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 1rem;
  color: #a9bbd6;
}

.login__input {
  height: 3rem;
  padding: 0 1rem;
  border-radius: 0.7rem;
  border: 0.1rem solid rgba(130, 160, 210, 0.35);
  background: rgba(8, 13, 26, 0.9);
  color: #f2f6fc;
  font-size: 1.3rem;
  font-family: inherit;
  outline: none;
}

.login__input::placeholder {
  color: #5f718c;
}

.login__error {
  margin: 0;
  padding: 0.5rem 0.8rem;
  border-radius: 0.5rem;
  background: rgba(255, 90, 90, 0.16);
  color: #ff9c9c;
  font-size: 1rem;
}

.login__actions {
  display: flex;
  gap: 0.8rem;
  margin-top: 0.4rem;
}

.login__btn {
  height: 3.1rem;
  padding: 0 1.6rem;
  border-radius: 0.7rem;
  border: 0.08rem solid rgba(130, 160, 210, 0.35);
  background: rgba(30, 44, 74, 0.9);
  color: #e8eefb;
  font-size: 1.15rem;
  font-weight: 600;
}

.login__btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #4f9cff, #3d7ef0);
  color: #fff;
}

.login__btn[disabled] {
  opacity: 0.55;
}

.login__hint {
  margin: 1.1rem 0 0;
  text-align: center;
  font-size: 0.85rem;
  color: #6f819d;
}
</style>
