<script setup lang="ts">
/**
 * 演示（Presentation）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 presentation（AGPL-3.0-only，见
 * apps/presentation/LICENSE）。数据存 `data/presentation/<userId>/`，
 * 走同源 /api/presentation。
 *
 * 支持 `?file=` 投递（上游的 `onLaunchedWithItems`），所以以后把 .pptx 也接到
 * 它上面时不需要再动这里。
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
    src="/presentation/"
    title="演示"
    icon="slide"
    build-cmd="pnpm -F @wl/presentation build"
    :file="file"
    :download="node"
  />
</template>
