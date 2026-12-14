<script setup lang="ts">
/**
 * 文档（Documents）· 窗口宿主。
 *
 * 应用本体是移植来的独立静态产物（apps/documents → server/public/apps/documents，
 * 由后端按 /documents/ 前缀托管）。它把上游对 Puter 云的依赖换成了同源的
 * /api/documents，所以 iframe 只要同源就自带登录态。
 *
 * **现在它是 .docx 的默认编辑器**：文件管理器双击一份文档，把
 * `@node/<文件id>/<名字>` 通过 `?file=` 传进来，垫片再交给上游的桌面投递
 * 契约 —— 应用读写的就是文件区里那份文件本身，保存后文件管理器里立刻是新内容。
 * 原来那个轻量编辑器（doc-editor）的入口已移除，组件仍保留在仓库里可回退。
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
    src="/documents/"
    title="文档"
    icon="text"
    build-cmd="pnpm -F @wl/documents build"
    :file="file"
    :download="node"
  />
</template>
