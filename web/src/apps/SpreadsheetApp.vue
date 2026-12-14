<script setup lang="ts">
/**
 * 表格（Spreadsheet）· 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 spreadsheet（AGPL-3.0-only，见
 * apps/spreadsheet/LICENSE）。数据存 `data/spreadsheet/<userId>/Spreadsheets/`，
 * 走同源 /api/spreadsheet。
 *
 * **现在它是 .xlsx 的默认编辑器**：文件管理器双击一份工作簿，把
 * `@node/<文件id>/<名字>` 通过 `?file=` 传进来，直接对文件区里那份文件读写。
 *
 * `lang=zh-Hans`：这个应用**自带官方简体中文**（`src/locales/zh-Hans`，1500+ 条
 * 完整译文），所以它不需要宿主的汉化层，只要在地址上指定语言 —— 比运行时
 * 替换文本质量高得多，也是唯一一个能一步到位的。
 */
import { computed } from 'vue'
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

const props = defineProps<{ win: WindowInstance }>()

const file = computed(() => String((props.win.args?.file as string | undefined) ?? ''))

/** 只读打开时「下载原件」的出口 —— 应用里那句提示要配一个真能拿到文件的按钮。 */
const node = computed(() => (props.win.args?.node as { id: string; name: string } | undefined) ?? null)
/** 应用自己的界面语言：官方简中。用户在应用内切换过语言时它存在 localStorage 里并优先生效。 */
const query = { lang: 'zh-Hans' }
</script>

<template>
  <PortedAppFrame
    src="/spreadsheet/"
    title="表格"
    icon="grid"
    build-cmd="pnpm -F @wl/spreadsheet build"
    :file="file"
    :query="query"
    :download="node"
  />
</template>
