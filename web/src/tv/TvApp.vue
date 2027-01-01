<!--
  TV 入口根组件：启动 → 登录 → 听歌房。

  只负责三件事：等 bootstrap、没登录就显示 TV 登录页、登录后进 TvMusic。
  会话过期（任何接口 401）会通过 main.ts 注册的 unauthorized 处理器把
  auth.user 清空，这里自动回到登录页。
-->
<script setup lang="ts">
import { onMounted } from 'vue'
import { useAuth } from '@/stores/auth'
import TvLogin from './TvLogin.vue'
import TvMusic from './TvMusic.vue'

const auth = useAuth()

onMounted(async () => {
  await auth.load()
})
</script>

<template>
  <div v-if="!auth.ready" class="tv-boot">
    <div class="tv-boot__logo"><span /><span /><span /><span /></div>
    <p>正在连接…</p>
    <p v-if="auth.error" class="tv-boot__err">{{ auth.error }}</p>
  </div>
  <TvLogin v-else-if="!auth.loggedIn" />
  <TvMusic v-else />
</template>
