<script setup lang="ts">
/**
 * 文档（Documents）· 窗口宿主。
 *
 * 应用本体是移植来的独立静态产物（apps/documents → server/public/apps/documents，
 * 由后端按 /documents/ 前缀托管）。它把上游对 Puter 云的依赖换成了同源的
 * /api/documents，所以 iframe 只要同源就自带登录态。
 *
 * 与项目里原有的「文档编辑」（doc-editor，纯 Vue + 轻量 docx 读写）并存：
 * 那个是双击 .docx 时的快速编辑，这个是完整排版（分页、样式、表格、页眉页脚、
 * 目录、邮件合并）。两者定位不同，不互相替代。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/documents/"
    title="文档"
    icon="text"
    build-cmd="pnpm -F @wl/documents build"
  />
</template>
