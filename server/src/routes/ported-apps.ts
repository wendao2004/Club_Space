/**
 * 移植应用共用的存储路由登记。
 *
 * 七个移植应用（数据表、文档、笔记、演示、PDF、表格、白板）都是「一个人的
 * 一棵目录树 + 一堆小文件」，实现全在 `app-storage.ts`，这里只是按名字各挂一套：
 *
 *   /api/records/*        data/records/<userId>/...
 *   /api/documents/*      data/documents/<userId>/...
 *   /api/notes/*          data/notes/<userId>/...
 *   …（名单见 config.ts 的 PORTED_APPS）
 *
 * 名字清单只维护一份（PORTED_APPS），静态托管也读同一份 —— 加一个应用时
 * 不可能出现"挂载了页面但没挂存储"这种半拉子状态。
 */
import type { FastifyInstance } from 'fastify'
import { PORTED_APPS } from '../config.ts'
import { registerAppStorage } from './app-storage.ts'

export function registerPortedAppStorage(app: FastifyInstance): void {
  for (const { name } of PORTED_APPS) registerAppStorage(app, name)
}
