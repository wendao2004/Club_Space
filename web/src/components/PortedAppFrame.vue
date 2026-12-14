<script setup lang="ts">
/**
 * 移植应用的窗口宿主（iframe）。
 *
 * 数据表与文档都是**独立构建的静态产物**，不是 Vue 组件：它们各自是几十上百个
 * 文件的 vanilla JS 应用，自己管 `#app` 根节点、自己挂全局键盘监听和 canvas。
 * 硬塞进 Vue 的组件树，等于让两套东西争夺同一棵 DOM 的所有权 —— 改一次上游
 * 就要跟着改一次。所以这里只做一件事：一个占满窗口的同源 iframe。
 *
 * 同源是关键：会话 cookie 照常带，`/api/<name>/*` 直接可用，不需要在父子之间
 * 传 token，也不需要在两套路由之间做桥。
 *
 * 代价是主题不跟随桌面（它们有自己的亮/暗切换，存在各自的 localStorage），
 * 以及 iframe 内的弹窗不会超出窗口边界 —— 对满屏应用都可以接受。
 *
 * 同源 iframe 还必须能识别"产物没构建"：后端对未构建的 `/<name>/` 返回 404
 * （见 index.ts 的 setNotFoundHandler），这里据此给出说明，而不是留一个白窗口。
 */
import { computed, onMounted, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'

const props = defineProps<{
  /** 必须带尾斜杠：产物里的资源是 './assets/...'，少了斜杠会算到上一级去。 */
  src: string
  title: string
  icon: string
  /** 产物缺失时提示的命令。 */
  buildCmd: string
  /**
   * 打开时顺带交给应用的文件（应用内相对路径，如 `@node/<id>/报告.docx`）。
   *
   * 走 `?file=`，由共用垫片 `/club/puter-club.js` 翻译成上游的桌面投递契约
   * （`ui.onItemsOpened`）。空串表示"打开应用首页"。
   */
  file?: string
  /** 附加查询参数（例如表格的 `lang=zh-Hans`）。 */
  query?: Record<string, string>
}>()

const state = ref<'probing' | 'ready' | 'missing'>('probing')

/** 真正塞进 iframe 的地址：`?file=` 与附加参数都在这里拼。 */
const frameSrc = computed(() => {
  const params = new URLSearchParams()
  if (props.file) params.set('file', props.file)
  for (const [k, v] of Object.entries(props.query ?? {})) {
    if (v) params.set(k, v)
  }
  const qs = params.toString()
  return qs ? `${props.src}?${qs}` : props.src
})

async function probe(): Promise<void> {
  state.value = 'probing'
  try {
    // 探的是**裸地址**：带 `?file=` 的请求一样会回页面，但探活只关心
    // "这个产物建出来了吗"，不该因为某个文件被删了就报"还没构建"。
    const res = await fetch(props.src, { headers: { accept: 'text/html' } })
    state.value = res.ok ? 'ready' : 'missing'
  } catch {
    state.value = 'missing'
  }
}

onMounted(probe)
watch(() => props.src, probe)
</script>

<template>
  <div class="ported">
    <iframe
      v-if="state === 'ready'"
      class="ported__frame"
      :src="frameSrc"
      :title="title"
      allow="clipboard-read; clipboard-write"
    />

    <div v-else-if="state === 'missing'" class="ported__hint">
      <span class="ported__icon"><Icon :name="icon" :size="28" /></span>
      <h2 class="ported__title">{{ title }}还没构建</h2>
      <p class="ported__sub">这个应用是独立打包的静态产物，需要先构建一次：</p>
      <code class="ported__code">{{ buildCmd }}</code>
      <p class="ported__sub">
        产物会落到 <code>server/public/apps/</code>，重启服务后刷新本页即可。
      </p>
    </div>

    <div v-else class="ported__hint">
      <span class="ported__icon"><Icon :name="icon" :size="28" /></span>
      <p class="ported__sub">正在打开{{ title }}…</p>
    </div>
  </div>
</template>

<style scoped>
.ported {
  height: 100%;
  background: var(--surface-1);
  color: var(--text);
}

.ported__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: var(--surface-1);
}

.ported__hint {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-6);
  height: 100%;
  overflow: auto;
}

.ported__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.ported__title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.ported__sub {
  margin: 0;
  max-width: 46ch;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
}

.ported__code {
  padding: 6px 10px;
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
  background: var(--surface-2);
  border: 1px solid var(--border);
}
</style>
