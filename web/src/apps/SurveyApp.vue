<script setup lang="ts">
/**
 * 问卷 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 survey（MIT，仓库根 LICENSE；见 apps/survey/LICENSE）。
 * 数据走同源 /api/survey（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 问卷（Survey）：创建问卷、收集回答、结果统计。对外发布问卷依赖 Puter worker，内网里只能在应用内填写。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/survey/"
    title="问卷"
    icon="vote"
    build-cmd="pnpm -F @wl/survey build"
  />
</template>
