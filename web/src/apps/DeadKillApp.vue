<script setup lang="ts">
/**
 * 死寂 · 落地卡片。
 *
 * 真正的游戏是独立页面（注册表里的 `external: './dead-kill/'`），桌面图标与
 * 开始菜单都直接开新标签页 —— 第一人称射击要指针锁和全屏，塞进窗口 iframe
 * 里会被浏览器的权限策略拦，表现是"鼠标动不了"，很难查。
 *
 * 所以这个组件只在两种情况下露出来：手机壳里点开，或者用 `?app=deadkill`
 * 深链接把它当普通窗口打开。那时给一张说明卡 + 一个按钮，比一个空白窗口
 * （或者干脆什么都没有）有用。
 */
import { computed, ref } from 'vue'
import Icon from '@/components/Icon.vue'
import { findApp, openExternal } from '@/apps/registry'

const app = findApp('deadkill')
const name = computed(() => app?.name ?? '死寂')
const description = computed(() => app?.description ?? '')

const blocked = ref(false)

function start(): void {
  if (app && openExternal(app)) return
  blocked.value = true
}
</script>

<template>
  <div class="dk">
    <div class="dk__head">
      <span class="dk__icon"><Icon name="crosshair" :size="30" /></span>
      <div class="dk__meta">
        <h2 class="dk__title">{{ name }}</h2>
        <p class="dk__sub">{{ description }}</p>
      </div>
    </div>

    <ul class="dk__list">
      <li>摸三条线索，问出血巢的位置</li>
      <li>站进巢穴放逐，全场都会看见那道光</li>
      <li>带着赏金走进撤离点 —— 中途倒下就什么都没有</li>
    </ul>

    <button class="dk__go" type="button" @click="start">
      <Icon name="crosshair" :size="16" />在新标签页开始
    </button>

    <p v-if="blocked" class="dk__warn">
      浏览器拦下了新标签页。允许本页弹窗，或直接访问 <code>/dead-kill/</code>。
    </p>
    <p class="dk__note">
      这是第一人称射击，需要键盘鼠标（WASD 移动、鼠标转头与开镜、指针锁）才能游玩；
      手机和平板只能查看介绍，无法操作。
    </p>
    <p class="dk__hint">
      WASD 移动 · 右键开镜 · R 换弹 · Shift 疾跑 · C 蹲下 · Esc 释放鼠标
    </p>
  </div>
</template>

<style scoped>
.dk {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-5);
  height: 100%;
  overflow: auto;
  color: var(--text);
  background: var(--surface-1);
}

.dk__head {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
}

.dk__icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  flex: 0 0 52px;
  border-radius: var(--radius-lg);
  color: var(--accent-text);
  background: var(--accent-soft);
}

.dk__meta {
  min-width: 0;
}

.dk__title {
  margin: 0 0 var(--space-1);
  font-size: var(--fs-title);
  font-weight: var(--fw-medium);
  line-height: var(--lh-tight);
}

.dk__sub {
  margin: 0;
  font-size: var(--fs-body);
  color: var(--text-secondary);
  line-height: var(--lh);
}

.dk__list {
  margin: 0;
  padding-left: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--fs-body);
  color: var(--text-secondary);
  line-height: var(--lh);
}

.dk__go {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  align-self: flex-start;
  height: var(--ctl-h);
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius);
  color: var(--accent-text);
  background: var(--accent);
  font-size: var(--fs-body);
  font-weight: var(--fw-medium);
  cursor: pointer;
  transition: background var(--dur) var(--ease-out);
}

.dk__go:hover {
  background: var(--accent-hover);
}

.dk__warn {
  margin: 0;
  font-size: var(--fs-caption);
  color: var(--danger);
}

.dk__note {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-secondary);
  font-size: var(--fs-caption);
  line-height: var(--lh);
}

.dk__hint {
  margin: 0;
  margin-top: auto;
  font-size: var(--fs-caption);
  color: var(--text-tertiary);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

@media (max-width: 560px) {
  .dk {
    gap: var(--space-3);
    padding: var(--space-4) var(--space-3);
  }

  .dk__title,
  .dk__sub,
  .dk__list,
  .dk__warn {
    overflow-wrap: anywhere;
  }

  .dk__go {
    align-self: stretch;
    min-height: 44px;
  }

  .dk__hint {
    margin-top: var(--space-2);
  }
}
</style>
