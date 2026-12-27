<script setup lang="ts">
// WebLearning 集成：根路径直接进入单词学习主页（原营销首页不再使用）
definePageMeta({ layout: 'empty' })
await navigateTo('/words', { replace: true })
</script>

<template>
  <div />
</template>
