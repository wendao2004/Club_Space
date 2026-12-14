<script setup lang="ts">
/**
 * 笔记（Notes）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 notes（AGPL-3.0-only，见 apps/notes/LICENSE）。
 * 数据存 `data/notes/<userId>/`，走同源 /api/notes。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/notes/"
    title="笔记"
    icon="file"
    build-cmd="pnpm -F @wl/notes build"
  />
</template>
