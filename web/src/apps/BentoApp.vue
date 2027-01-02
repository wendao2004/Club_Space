<script setup lang="ts">
/**
 * 在线协作PPT（Bento Slides）· 窗口宿主。
 *
 * 上游 nyblnet/bento（MIT）的单文件产物（apps/bento/web → server/public/apps/bento，
 * 由 STATIC_APPS 按 /bento/ 托管）。编辑器、演示、图表与协作都在该 HTML 内；
 * 保存走浏览器文件保存 / 下载，持久化边界见 apps/bento/README.md。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/bento/"
    title="在线协作PPT"
    icon="slide"
    build-cmd="pnpm -F @wl/bento build"
  />
</template>
