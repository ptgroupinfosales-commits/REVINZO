import { app } from './app'
import type { Env } from './env'
import { runScheduledJobs } from './jobs'
import { MockMessageProvider } from './providers/mock-message-provider'

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    // A run can start late. Leases count from the real time, so two runs never hold the same message.
    await runScheduledJobs(env, new MockMessageProvider(env.DB), new Date(Math.max(controller.scheduledTime, Date.now())))
  },
} satisfies ExportedHandler<Env>
