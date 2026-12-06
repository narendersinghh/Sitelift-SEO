import { api } from './api';
import type { Website } from '../types';
import type { ResearchTarget, ResearchTargetInput, ResearchTargetList } from '../types/targets';

/** /api/targets: research websites for the "Any website" scope of the research modules. */
export const targetsApi = {
  list: () => api<ResearchTargetList>('targets'),
  get: (id: string) => api<{ target: ResearchTarget }>(`targets/${encodeURIComponent(id)}`),
  /** Creates a research website, or returns the caller's existing one for the same host (created = false). */
  create: (input: ResearchTargetInput) => api<{ success: boolean; created: boolean; target: ResearchTarget }>('targets', { method: 'POST', body: input }),
  update: (id: string, patch: Partial<Omit<ResearchTargetInput, 'url'>>) =>
    api<{ success: boolean; target: ResearchTarget }>(`targets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  /** Deletes the research website and every module's data for it. */
  remove: (id: string) => api<{ success: boolean }>(`targets/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} })
};

export const isTargetId = (id: string | undefined | null): boolean => !!id && /^ext-[0-9a-f]{16}$/.test(id);

/**
 * The website object research module views receive for a research website: id = target id, external = target,
 * no Google fields (gaPropertyId / gscSiteUrl), no brand terms. Views check `website.external` for target-specific behaviour.
 */
export function targetAsWebsite(t: ResearchTarget): Website {
  return {
    id: t.id,
    name: t.name || t.domain,
    domain: t.domain,
    timezone: 'UTC',
    status: 'active',
    brandTerms: [],
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    defaultCountry: t.country,
    defaultLanguage: t.language,
    external: t
  };
}
