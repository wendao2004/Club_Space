/**
 * 正在被拖动的文件。
 *
 * HTML5 拖拽的 `dataTransfer` 在 `dragover` 阶段**读不到内容**（出于安全，只
 * 暴露类型），所以"这个窗口认不认得手里这个文件"没法在悬停时问 dataTransfer。
 * 拖拽又总是从本页的文件管理器开始，于是把那份元数据放在一个共享 store 里：
 * 文件管理器在 `dragstart` 写入，各个窗口据此决定要不要亮出"放到这里打开"。
 *
 * 只存选择需要的几个字段：id 用来拼 `@node/<id>/<name>`，name 用来判扩展名，
 * size 用来判断能不能真的搬动（应用那边还有单文件 32MB 的上限）。
 */
import { defineStore } from 'pinia'

export interface DraggedFile {
  id: string
  name: string
  mime: string | null
  size: number
}

export const useFileDrag = defineStore('fileDrag', {
  state: () => ({
    /** 正在拖的**文件**（文件夹不参与：把目录扔给文档应用没有意义）。 */
    files: [] as DraggedFile[],
  }),
  getters: {
    active: (state) => state.files.length > 0,
    /** 拖的第一个文件。应用一次只开一份，多个时后面那些会被忽略。 */
    first: (state) => state.files[0] ?? null,
  },
  actions: {
    start(files: DraggedFile[]): void {
      this.files = files
    },
    clear(): void {
      this.files = []
    },
  },
})
