<!--
  分层动态应用图标（kubai-icons）。

  和线稿的 Icon.vue 是两套东西：这套是「分层 + 渐变 + 投影 + 悬停形变」的彩色图标，
  由 design/kubai-icons 里的引擎（src/lib/kubai-dynamic.js）在页面里驱动——
  颜色从应用自己的 tint 推导整套渐变，悬停时播放物体本身的动作（掀盖、走子、落票）。

  用在哪：桌面、开始菜单格子、任务栏这些「应用图标」位；14~18px 的小位图
  （工具栏、按钮）继续用线稿 Icon.vue，分层图标在那个尺寸下细节会糊。

  悬停的触发区是最近的 [data-icon-motion] 宿主（图标旁常有文字，只悬停字形太窄），
  没有宿主就用图标本身。prefers-reduced-motion 由引擎处理，动作直接跳到终点。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ICONS, go, mountIcon, runtime } from '@/lib/kubai-dynamic.js'
import type { KubaiInstance, KubaiPalette } from '@/lib/kubai-dynamic.js'

const props = withDefaults(
  defineProps<{
    /** kubai 图标名（中文，与 ICONS 里的 name 对应） */
    name: string
    /** 主色：应用的 tint，整套渐变由它推导 */
    tint?: string
    /** 渲染尺寸（正方形视口，图标内容约 31:29 居中） */
    size?: number
  }>(),
  { size: 26 },
)

const host = ref<HTMLElement>()
let inst: KubaiInstance | null = null
let bindEl: HTMLElement | null = null

// 引擎用挂载序号生成渐变/蒙版的 DOM id——同一个图标会同时出现在桌面、开始菜单和
// 任务栏，序号必须每个实例唯一，否则动其中一个会把别的实例的蒙版一起改掉。
// 颜色按实例各占一个调色板槽位，跟着该应用自己的 tint。
const palette = (runtime.palette ??= { colors: [] }) as KubaiPalette

function onEnter(e: PointerEvent): void {
  if (e.pointerType !== 'mouse' || !inst) return
  inst.hover++
  go(inst)
}
function onLeave(e: PointerEvent): void {
  if (e.pointerType !== 'mouse' || !inst) return
  inst.hover = Math.max(0, inst.hover - 1)
  go(inst)
}

onMounted(() => {
  const icon = ICONS.find((x) => x.name === props.name)
  if (!icon || !host.value) {
    if (import.meta.env.DEV) console.warn(`[AppIcon] 未定义的动态图标名: ${props.name}`)
    return
  }
  const idx = palette.colors.length
  palette.colors.push(props.tint ?? '#5393FF')
  inst = mountIcon(icon, idx, host.value)
  const svg = host.value.querySelector('svg')
  if (svg) {
    svg.setAttribute('width', String(props.size))
    svg.setAttribute('height', String(props.size))
  }
  // 悬停区优先用宿主（桌面图标块 / 开始菜单格子 / 任务栏按钮都带 data-icon-motion）
  bindEl = host.value.closest<HTMLElement>('[data-icon-motion]') ?? host.value
  bindEl.addEventListener('pointerenter', onEnter)
  bindEl.addEventListener('pointerleave', onLeave)
})

onBeforeUnmount(() => {
  if (inst) cancelAnimationFrame(inst.raf)
  bindEl?.removeEventListener('pointerenter', onEnter)
  bindEl?.removeEventListener('pointerleave', onLeave)
  inst = null
  bindEl = null
})
</script>

<template>
  <span ref="host" class="app-icon" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true" />
</template>

<style scoped>
.app-icon {
  display: inline-grid;
  place-items: center;
}
.app-icon :deep(svg) {
  display: block;
  overflow: visible;
}
</style>
