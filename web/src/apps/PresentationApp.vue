<script setup lang="ts">
/**
 * 演示（Presentation）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 presentation（AGPL-3.0-only，见
 * apps/presentation/LICENSE）。数据存 `data/presentation/<userId>/`，
 * 走同源 /api/presentation。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/presentation/"
    title="演示"
    icon="slide"
    build-cmd="pnpm -F @wl/presentation build"
  />
</template>
