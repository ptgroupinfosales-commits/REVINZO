import type { MessageContent } from '../../shared/domain/templates'
import { usesVariable, type TemplateVariable } from '../../shared/domain/templates'
import type { ModuleKey } from '../../shared/modules'
import type { Env, Tenant } from '../env'
import { ApiError } from '../lib/errors'
import { loadProgram } from './loyalty'

/** Refuses a text whose link would lead nowhere, before anyone approves it. */
export async function assertLinksWork(env: Env, tenant: Tenant, modules: Record<ModuleKey, boolean>, content: MessageContent): Promise<void> {
  const uses = (name: TemplateVariable) => Object.values(content).some((l) => usesVariable(l.body, name))
  if (uses('card_link') && !(modules.loyalty && (await loadProgram(env, tenant.id)).active)) throw new ApiError(409, 'loyalty_off')
  if (uses('review_link') && !(modules.reviews && tenant.settings.contact.reviewUrl)) throw new ApiError(409, 'review_link_missing')
}
