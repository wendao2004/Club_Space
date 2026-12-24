<script setup lang="ts">
/**
 * ESP32 模拟器（esp32sim）· 窗口宿主。
 *
 * 上游是浏览器内 WebAssembly 模拟器，纯静态页面（apps/esp32sim/web →
 * server/public/apps/esp32sim，由 STATIC_APPS 按 /esp32sim/ 托管）。
 * 默认进入 run.html?wasm（工作台 + 演示列表），不依赖服务端进程，
 * 固件只在浏览器里执行。
 */
import PortedAppFrame from '@/components/PortedAppFrame.vue'
</script>

<template>
  <PortedAppFrame
    src="/esp32sim/run.html?wasm"
    title="ESP32 模拟器"
    icon="cpu"
    build-cmd="pnpm -F @wl/esp32sim build"
  />
</template>
