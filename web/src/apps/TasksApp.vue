<script setup lang="ts">
/**
 * 任务清单 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 tasks（MIT，仓库根 LICENSE；见 apps/tasks/LICENSE）。
 * 数据走同源 /api/tasks（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 任务清单（Tasks）：待办、循环任务、日历订阅（.ics）。与原「任务」并存：那个是桌面便签式的轻量清单，这个是完整的任务管理。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/tasks/"
    title="任务清单"
    icon="check"
    build-cmd="pnpm -F @wl/tasks build"
  />
</template>
