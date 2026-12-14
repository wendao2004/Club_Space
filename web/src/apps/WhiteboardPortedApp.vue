<script setup lang="ts">
/**
 * 白板（Whiteboard）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 whiteboard（AGPL-3.0-only，见
 * apps/whiteboard/LICENSE）。它的本地数据在 IndexedDB，云端镜像走
 * 同源 /api/whiteboard（`data/whiteboard/<userId>/`）。
 *
 * 与项目里原有的「白板」（whiteboard，服务端场景 JSON + SSE 实时同步）
 * 并存：那个是多人同步的轻量白板，这个是无极画布的单机重工具。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/whiteboard/"
    title="白板（画布）"
    icon="layout"
    build-cmd="pnpm -F @wl/whiteboard build"
  />
</template>
