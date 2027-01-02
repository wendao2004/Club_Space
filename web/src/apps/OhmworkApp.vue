<script setup lang="ts">
/**
 * 电子电路学堂（Ohmwork）· 窗口宿主。
 *
 * 上游 linjiejim/ohmwork（MIT）：React 19 + Vite 的静态课程站（apps/ohmwork/web →
 * server/public/apps/ohmwork，由 STATIC_APPS 按 /ohmwork/ 托管）。课程、交互仿真、
 * 立体拆板全部在浏览器里跑，进度只存本地；AI 助教用读者自己的 DeepSeek key 直连。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/ohmwork/"
    title="电子电路学堂"
    icon="bulb"
    build-cmd="pnpm -F @wl/ohmwork build"
  />
</template>
