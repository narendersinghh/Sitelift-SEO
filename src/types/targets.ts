/**
 * Research websites: any public website analysed by the research modules (Site audit, Competitors, Market)
 * without making it a project. Server: public/api/lib/targets.php. Contract: docs/RESEARCH_TARGETS.md.
 */
export interface ResearchTarget {
  /** "ext-" + 16 lower-case hex characters (project ids are "site-..."). */
  id: string;
  /** Normalised address: scheme://domain/ or the entered path. */
  url: string;
  /** Host as entered, lower case, www kept, plus a non-default port. Shown in the UI and crawled by the audit. */
  domain: string;
  /** Bare host (no www., no port), used to find duplicates. */
  host: string;
  name: string;
  /** ISO 3166-1 alpha-2, upper case (default from workspace settings, else US). */
  country: string;
  /** ISO 639-1, lower case (default en). */
  language: string;
  /** Optional seed keywords (max 200). */
  keywords: string[];
  /** Optional competitor domains (max 20). */
  competitors: string[];
  /** User id of the creator. */
  createdBy: string;
  /** Creator's name (list and detail answers only). */
  createdByName?: string;
  /** May the signed-in user edit or delete it (list and detail answers only). */
  canEdit?: boolean;
  /** Audits of this website (list answers only); null when it was never audited. */
  audit?: { count: number; score: number | null; at: string | null; running: boolean } | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
}

export interface ResearchTargetInput {
  url: string;
  name?: string;
  country?: string;
  language?: string;
  keywords?: string[];
  competitors?: string[];
}

export interface ResearchTargetList {
  targets: ResearchTarget[];
  /** The signed-in user has the "sync" permission. */
  canCreate: boolean;
  maxPerUser: number;
}

/** Which website a research module page analyses: the active project or a research website. */
export type ResearchScopeKind = 'project' | 'any';
