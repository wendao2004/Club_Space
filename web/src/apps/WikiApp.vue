<script setup lang="ts">
/**
 * 维基 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 wiki（MIT，仓库根 LICENSE；见 apps/wiki/LICENSE）。
 * 数据走同源 /api/wiki（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 维基（Wiki）：个人与共享空间的知识库，Markdown 页面、目录、双向链接。多人实时协作依赖 Puter worker，内网为单人编辑。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/wiki/"
    title="维基"
    icon="notebook-text"
    build-cmd="pnpm -F @wl/wiki build"
  />
</template>
