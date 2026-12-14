<script setup lang="ts">
/**
 * 日历 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 calendar（MIT，仓库根 LICENSE；见 apps/calendar/LICENSE）。
 * 数据走同源 /api/calendar（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 日历（Calendar）：事件、提醒、订阅、约会预约页。预约发布依赖 Puter 的对外 worker，内网里这部分不可用。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/calendar/"
    title="日历"
    icon="clock"
    build-cmd="pnpm -F @wl/calendar build"
  />
</template>
