<script setup lang="ts">
/**
 * 笔记（Notes）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 notes（AGPL-3.0-only，见 apps/notes/LICENSE）。
 * 数据存 `data/notes/<userId>/`，走同源 /api/notes。
 *
 * 支持 `?file=` 投递（上游的 `onLaunchedWithItems`）。
 */
import { computed } from 'vue'
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

const props = defineProps<{ win: WindowInstance }>()

const file = computed(() => String((props.win.args?.file as string | undefined) ?? ''))

/** 只读打开时「下载原件」的出口 —— 应用里那句提示要配一个真能拿到文件的按钮。 */
const node = computed(() => (props.win.args?.node as { id: string; name: string } | undefined) ?? null)
</script>

<template>
  <PortedAppFrame
    src="/notes/"
    title="笔记"
    icon="file"
    build-cmd="pnpm -F @wl/notes build"
    :file="file"
    :download="node"
  />
</template>
