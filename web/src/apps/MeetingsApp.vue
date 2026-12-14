<script setup lang="ts">
/**
 * 会议 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 meetings（MIT，仓库根 LICENSE；见 apps/meetings/LICENSE）。
 * 数据走同源 /api/meetings（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 会议（Meetings）：议程、纪要、屏幕共享与音视频。音视频的信令走 Puter peer 服务，内网里多人会议不可用，本地使用（议程/纪要/录制准备）正常。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/meetings/"
    title="会议"
    icon="video"
    build-cmd="pnpm -F @wl/meetings build"
  />
</template>
