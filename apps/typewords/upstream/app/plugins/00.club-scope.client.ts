import { installClubScope } from '@/core/utils/club-sync'

export default defineNuxtPlugin(async () => {
  await installClubScope()
})
