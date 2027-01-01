/**
 * /tv/ 独立入口：电视大屏听歌房。
 *
 * 不加载桌面外壳 / 移动壳 / 桌面应用：这个入口只干一件事 —— 在大屏上
 * 用遥控器听歌。所有接口、SSE、同步播放逻辑与桌面版完全共用（同一套
 * /api/music 与 music-clock/music-player），所以多端听到的永远是同一个厅。
 */
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import TvApp from './TvApp.vue'
import { setUnauthorizedHandler } from '@/api'
import { useAuth } from '@/stores/auth'
import '@/styles/tokens.css'
import '@/styles/base.css'
import './tv.css'

// 电视上固定深色：客厅光线暗，浅色大屏刺眼
document.documentElement.dataset.theme = 'dark'

const pinia = createPinia()
createApp(TvApp).use(pinia).mount('#app')

setUnauthorizedHandler(() => useAuth(pinia).handleUnauthorized())
