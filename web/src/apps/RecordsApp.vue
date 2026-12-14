<script setup lang="ts">
/**
 * 数据表（Records）· 窗口宿主。
 *
 * 应用本体是移植来的独立静态产物（apps/records → server/public/apps/records，
 * 由后端按 /records/ 前缀托管）。宿主那一层（iframe、未构建提示）是共用的，
 * 见 components/PortedAppFrame.vue —— 文档应用用的是同一个。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/records/"
    title="数据表"
    icon="db"
    build-cmd="pnpm -F @wl/records build"
  />
</template>
