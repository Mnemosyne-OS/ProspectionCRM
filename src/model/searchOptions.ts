/**
 * The search screen's options and how they become registry criteria
 * (doc 198 §13). Kept out of the component files: a module exporting both
 * components and functions breaks Fast Refresh.
 */
import type { CompanyCategory, SearchCriteria, SizeBand } from '../countries/types';

export interface SearchOptions {
  legalFormIds: string[];
  companyCategories: CompanyCategory[];
  labelIds: string[];
  postalCodes: string[];
  turnoverMin?: number;
  turnoverMax?: number;
  netIncomeMin?: number;
  sortBySize: boolean;
  /** Display only: not sent to the registry. */
  hideOptedOut: boolean;
  hideInBook: boolean;
}

export const EMPTY_OPTIONS: SearchOptions = {
  legalFormIds: [], companyCategories: [], labelIds: [], postalCodes: [], sortBySize: false, hideOptedOut: false, hideInBook: false,
};

/** How many registry filters are on, for the folded button. */
export function activeCount(o: SearchOptions): number {
  return o.legalFormIds.length + o.companyCategories.length + o.labelIds.length + o.postalCodes.length
    + [o.turnoverMin, o.turnoverMax, o.netIncomeMin].filter((v) => v !== undefined).length + (o.sortBySize ? 1 : 0);
}

/** "69003, 69007 75001" → the 5-digit codes; anything else is reported, never sent. */
export function parsePostalCodes(text: string): { codes: string[]; bad: string[] } {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  return { codes: [...new Set(parts.filter((p) => /^\d{5}$/.test(p)))], bad: parts.filter((p) => !/^\d{5}$/.test(p)) };
}

/** An amount typed in thousands ("500" = 500 000); empty = no bound, never 0. */
export function parseThousands(text: string): number | undefined {
  const t = text.replace(/\s/g, '').replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 1000) : undefined;
}

/** The criteria the registry receives; display-only options stay out. */
export function toCriteria(sectorCodes: string[], bands: SizeBand[], regions: string[], text: string, o: SearchOptions, page: number): SearchCriteria {
  return {
    sectorCodes, sizeBands: bands, regionCodes: regions, page,
    ...(text.trim() ? { text: text.trim() } : {}),
    ...(o.legalFormIds.length ? { legalFormIds: o.legalFormIds } : {}),
    ...(o.companyCategories.length ? { companyCategories: o.companyCategories } : {}),
    ...(o.postalCodes.length ? { postalCodes: o.postalCodes } : {}),
    ...(o.labelIds.length ? { labelIds: o.labelIds } : {}),
    ...(o.turnoverMin !== undefined ? { turnoverMin: o.turnoverMin } : {}),
    ...(o.turnoverMax !== undefined ? { turnoverMax: o.turnoverMax } : {}),
    ...(o.netIncomeMin !== undefined ? { netIncomeMin: o.netIncomeMin } : {}),
    ...(o.sortBySize ? { sortBySize: true } : {}),
  };
}
