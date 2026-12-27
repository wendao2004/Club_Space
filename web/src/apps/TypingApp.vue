<script setup lang="ts">
/**
 * 打字背单词 · TypeWords 窗口宿主。
 *
 * 原自定义打字练习界面已替换为移植的 TypeWords（GPL-3.0）——
 * 独立 Nuxt 静态产物（apps/typewords → server/public/apps/typewords，
 * 按 /typewords/ 前缀托管）。这里只放一个同源 iframe：会话 cookie
 * 直接复用，TypeWords 的数据同步走 /api/typewords/sync。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/typewords/words/"
    title="打字背单词"
    icon="text"
    build-cmd="pnpm -F @wl/typewords build"
  />
</template>
