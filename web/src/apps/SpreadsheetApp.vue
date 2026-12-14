<script setup lang="ts">
/**
 * 表格（Spreadsheet）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 spreadsheet（AGPL-3.0-only，见
 * apps/spreadsheet/LICENSE）。数据存 `data/spreadsheet/<userId>/Spreadsheets/`，
 * 走同源 /api/spreadsheet。
 *
 * 与项目里原有的「表格」（sheet，服务端存储 + 多人协作）并存：那个是轻量的
 * 在线表格，这个是完整的 .xlsx 工作簿编辑器（公式、数据透视、切片器、图表）。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/spreadsheet/"
    title="表格"
    icon="grid"
    build-cmd="pnpm -F @wl/spreadsheet build"
  />
</template>
