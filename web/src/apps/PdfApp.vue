<script setup lang="ts">
/**
 * PDF · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 pdf（AGPL-3.0-only，见 apps/pdf/LICENSE）。
 * 数据存 `data/pdf/<userId>/PDF Editor/`，走同源 /api/pdf。
 *
 * **现在它是 .pdf 的默认打开方式**：文件管理器双击一份 PDF，把
 * `@node/<文件id>/<名字>` 通过 `?file=` 传进来，垫片交给上游的
 * `ui.onItemsOpened` —— 批注、填写、签名都直接写回文件区里那份文件。
 *
 * OCR 是纯前端跑的（tesseract.js 的 wasm 与英文模型随产物发布，不连 CDN），
 * 所以没有网络也能识别扫描件。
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
    src="/pdf/"
    title="PDF"
    icon="pdf"
    build-cmd="pnpm -F @wl/pdf build"
    :file="file"
    :download="node"
  />
</template>
