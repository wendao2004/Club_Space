<script setup lang="ts">
/**
 * 通讯录 · 窗口宿主。
 *
 * 移植自 HeyPuter/everything 的 contacts（MIT，仓库根 LICENSE；见 apps/contacts/LICENSE）。
 * 数据走同源 /api/contacts（kv 与文件都在应用自己的目录里，按用户隔离）。
 *
 * 通讯录（Contacts）：云端地址簿，检索、分组、导入导出。AI 智能录入需要 puter.ai，内网里自动隐藏。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
import type { WindowInstance } from '@/stores/windows'

defineProps<{ win: WindowInstance }>()
</script>

<template>
  <PortedAppFrame
    src="/contacts/"
    title="通讯录"
    icon="users"
    build-cmd="pnpm -F @wl/contacts build"
  />
</template>
