import { app } from './app'
import type { Env } from './env'
import { runScheduledJobs } from './jobs'
import { messageProvider } from './providers/registry'

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    // A run can start late. Leases count from the real time, so two runs never hold the same message.
    await runScheduledJobs(env, messageProvider(env), new Date(Math.max(controller.scheduledTime, Date.now())))
  },
} satisfies ExportedHandler<Env>
