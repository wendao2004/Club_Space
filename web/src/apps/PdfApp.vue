<script setup lang="ts">
/**
 * PDF · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 pdf（AGPL-3.0-only，见 apps/pdf/LICENSE）。
 * 数据存 `data/pdf/<userId>/PDF Editor/`，走同源 /api/pdf。
 *
 * OCR 是纯前端跑的（tesseract.js 的 wasm 与英文模型随产物发布，不连 CDN），
 * 所以没有网络也能识别扫描件。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/pdf/"
    title="PDF"
    icon="pdf"
    build-cmd="pnpm -F @wl/pdf build"
  />
</template>
