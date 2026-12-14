<script setup lang="ts">
/**
 * 签名 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 signatures（MIT，仓库根 LICENSE；见 apps/signatures/LICENSE）。
 * 数据走同源 /api/signatures（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 签名（Signatures）：上传 PDF、画签名、落章、导出。把文件发给签署人的邮件通道依赖 Puter，内网里手动传递文件即可。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/signatures/"
    title="签名"
    icon="brush"
    build-cmd="pnpm -F @wl/signatures build"
  />
</template>
