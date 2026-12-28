import { app } from './app'
import type { Env } from './env'
import { runScheduledJobs } from './jobs'
import { MockMessageProvider } from './providers/mock-message-provider'

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    await runScheduledJobs(env, new MockMessageProvider(env.DB), new Date(controller.scheduledTime))
  },
} satisfies ExportedHandler<Env>
