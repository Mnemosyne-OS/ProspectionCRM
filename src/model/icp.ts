/**
 * The Ideal Customer Profile (doc 198 §17): the kind of company the person
 * wants, said in their words, turned by ONE model call into the search's
 * criteria. Every value the model returns is checked against the country
 * pack (codes, bands, regions, legal forms, labels); anything else is dropped
 * and counted, never used. The person reviews before it is saved or run.
 */
import { COMPANY_CATEGORIES, SIZE_BANDS, type CompanyCategory, type CountryPack, type SizeBand } from '../countries/types';
import { readModelJson } from './modelJson';

export const ICP_SCHEMA = 1 as const;

export interface IcpCriteria {
  sectorCodes: string[];
  sizeBands: SizeBand[];
  /** The pack's region codes (départements in France), areas already expanded. */
  regionCodes: string[];
  companyCategories: CompanyCategory[];
  legalFormIds: string[];
  labelIds: string[];
  turnoverMin?: number;
  turnoverMax?: number;
}

export interface Icp {
  id: string;
  name: string;
  /** The person's own description of the client they want. */
  description: string;
  country: string;
  criteria: IcpCriteria;
  /** Why the model chose each part, shown next to it. Absent when typed by hand. */
  why?: string;
  updatedAt: string;
}

export const EMPTY_CRITERIA: IcpCriteria = {
  sectorCodes: [], sizeBands: [], regionCodes: [], companyCategories: [], legalFormIds: [], labelIds: [],
};

/** What the model is told it may choose from: every list of the pack, each value checked on the way back. */
export function icpPrompt(description: string, offer: string | undefined, pack: CountryPack, language: string): string {
  // The whole nomenclature: a target said in trade words ("ESN", "intégrateurs") shares no word
  // with the registry's labels, so a local narrowing sent the model the wrong 150 codes (measured).
  // An ICP is built rarely; its size is shown before the click.
  return [
    `You help a person define their Ideal Customer Profile, to search a company registry.`,
    `The client they want, in their words:`,
    `"""${description.trim()}"""`,
    offer ? `What they sell:\n"""${offer.trim()}"""` : '',
    ``,
    `Choose ONLY from these lists. Leave a list empty when the description says nothing about it.`,
    `Staff bands: ${SIZE_BANDS.join(', ')}`,
    `Company categories: ${COMPANY_CATEGORIES.join(', ')} (sme = under 250 staff, mid = 250 to 4 999, large = 5 000+)`,
    `Legal forms: ${pack.legalForms.map((f) => f.id).join(', ')}`,
    `Labels: ${pack.labels.map((l) => l.id).join(', ')}`,
    // Prefixed: region and sub-region codes share one space in France (75 = Nouvelle-Aquitaine
    // AND Paris, 84 = Auvergne-Rhône-Alpes AND Vaucluse); a bare code is ambiguous.
    `Regions (code name): ${pack.areas.map((a) => `R${a.code} ${a.label}`).join('; ')}`,
    `Sub-regions (code name): ${pack.regions.map((r) => `D${r.code} ${r.label}`).join('; ')}`,
    `${pack.sectorScheme} sector codes:`,
    ...pack.sectors.map((s) => `${s.code} ${s.label}`),
    ``,
    `Answer with JSON only:`,
    `{"sectorCodes":[...],"sizeBands":[...],"companyCategories":[...],"legalForms":[...],"labels":[...],"areas":["R.."],"regions":["D.."],"turnoverMin":number|null,"turnoverMax":number|null,"why":"<three short sentences in ${language}>"}`,
    `At most 15 sector codes, best first. Turnover in ${pack.currency}, null when not said.`,
  ].filter((l) => l !== '').join('\n');
}

/** The sector codes an analysis may keep: the prompt asks for that many at most, best first. */
const MAX_SECTORS = 15;

/** The answer's keys, in the order the model is asked to write them: a cut answer holds the first ones. */
const ICP_KEYS = ['sectorCodes', 'sizeBands', 'companyCategories', 'legalForms', 'labels', 'areas', 'regions', 'turnoverMin', 'turnoverMax', 'why'] as const;
export type IcpKey = typeof ICP_KEYS[number];

/** What a cut answer did not say: the list the cut landed in may be short, the keys after it were never written. */
export interface IcpCut {
  partial?: IcpKey;
  unread: IcpKey[];
}

/**
 * What the campaign must tell the person about a cut analysis. It shows three
 * criteria (sectors, sizes, categories): a scan run on a cut answer is WIDER
 * than what was described, and that is said. Null when only the rest was lost.
 */
export function cutNotice(cut: IcpCut | undefined): 'sectors' | 'sizes' | null {
  if (!cut) return null;
  if (cut.partial === 'sectorCodes' || cut.unread.includes('sectorCodes')) return 'sectors';
  const sizes: IcpKey[] = ['sizeBands', 'companyCategories'];
  return sizes.some((k) => cut.partial === k || cut.unread.includes(k)) ? 'sizes' : null;
}

/** Keeps the values that exist in `allowed`, in the model's order, once each; counts the rest. */
function pick<T extends string>(raw: unknown, allowed: readonly T[], norm: (s: string) => string = (s) => s): { kept: T[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : [];
  const kept: T[] = [];
  let dropped = 0;
  for (const v of list) {
    const s = typeof v === 'string' || typeof v === 'number' ? norm(String(v).trim()) : '';
    const hit = allowed.find((a) => a === s);
    if (!hit) { dropped++; continue; }
    if (!kept.includes(hit)) kept.push(hit);
  }
  return { kept, dropped };
}

const money = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);

/**
 * A turnover bound as the model wrote it. 0 means "not said" (models answer 0
 * for null: it made an empty profile runnable, measured), so it is absent, not
 * a filter. A numeric string is read; anything else present is a rejected value.
 */
function modelMoney(v: unknown): { value?: number; bad: boolean } {
  if (v === null || v === undefined || v === 0 || v === '0' || v === '') return { bad: false };
  const n = typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : v;
  const m = money(n);
  return m !== undefined && m > 0 ? { value: m, bad: false } : { bad: true };
}

/** "6202A" → "62.02A": the search accepts a code without its dot, the ICP does too. */
const withDot = (s: string): string => (/^\d{4}[A-Z]$/.test(s) ? `${s.slice(0, 2)}.${s.slice(2)}` : s);

/** The model's answer → criteria the pack knows, plus how many values were left out. */
export function parseIcp(answer: string, pack: CountryPack): { criteria: IcpCriteria; why?: string; dropped: number; cut?: IcpCut } {
  const { value: j, cut: wasCut } = readModelJson(answer);
  // The last key the MODEL wrote, in its own order: a small model does not always follow the one asked.
  const written = Object.keys(j).filter((k): k is IcpKey => (ICP_KEYS as readonly string[]).includes(k));
  const last = written[written.length - 1];
  const cut: IcpCut | undefined = wasCut
    ? { ...(last && Array.isArray(j[last]) ? { partial: last } : {}), unread: ICP_KEYS.filter((k) => !(k in j)) }
    : undefined;
  const sectors = pick(j.sectorCodes, pack.sectors.map((s) => s.code), (s) => withDot(s.toUpperCase()));
  // Asked for fifteen codes, best first, the model was still listing when it was stopped: the
  // first fifteen of a list that never ended are where it started, not its best. No criteria
  // come out of that; the person tries again or picks the sectors by hand.
  if (cut?.partial === 'sectorCodes' && sectors.kept.length + sectors.dropped > MAX_SECTORS) throw new Error('RUNAWAY_LIST');
  const bands = pick(j.sizeBands, SIZE_BANDS);
  const cats = pick(j.companyCategories, COMPANY_CATEGORIES);
  const forms = pick(j.legalForms, pack.legalForms.map((f) => f.id));
  const labels = pick(j.labels, pack.labels.map((l) => l.id));
  // Only a prefixed region code is a region: a bare one may be a sub-region, so it is dropped.
  const areas = pick(j.areas, pack.areas.map((a) => a.code), (s) => (/^R/i.test(s) ? s.slice(1) : ''));
  const regions = pick(j.regions, pack.regions.map((r) => r.code), (s) => s.replace(/^D/i, '').toUpperCase());
  const regionCodes = [...new Set([...areas.kept.flatMap((code) => pack.areas.find((a) => a.code === code)!.regionCodes), ...regions.kept])];
  const criteria: IcpCriteria = {
    sectorCodes: sectors.kept.slice(0, MAX_SECTORS),
    sizeBands: bands.kept,
    regionCodes,
    companyCategories: cats.kept,
    legalFormIds: forms.kept,
    labelIds: labels.kept,
  };
  const min = modelMoney(j.turnoverMin);
  const max = modelMoney(j.turnoverMax);
  const tMin = min.value;
  const tMax = max.value;
  if (tMin !== undefined) criteria.turnoverMin = tMin;
  if (tMax !== undefined && (tMin === undefined || tMax >= tMin)) criteria.turnoverMax = tMax;
  const why = typeof j.why === 'string' && j.why.trim() ? j.why.trim().slice(0, 600) : undefined;
  const badRange = tMax !== undefined && tMin !== undefined && tMax < tMin ? 1 : 0;
  const dropped = badRange + Number(min.bad) + Number(max.bad) + sectors.dropped + Math.max(0, sectors.kept.length - MAX_SECTORS) + bands.dropped + cats.dropped + forms.dropped + labels.dropped + areas.dropped + regions.dropped;
  return { criteria, ...(why ? { why } : {}), dropped, ...(cut ? { cut } : {}) };
}

/** A saved ICP file entry → an ICP, or null. Values the pack no longer knows are dropped on read. */
export function normalizeIcp(raw: unknown, packs: CountryPack[]): Icp | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : null;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 120) : '';
  const description = typeof r.description === 'string' ? r.description.trim().slice(0, 4000) : '';
  const pack = packs.find((p) => p.code === r.country);
  const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : '';
  if (!id || !name || !pack || !updatedAt) return null;
  const c = (r.criteria && typeof r.criteria === 'object' ? r.criteria : {}) as Record<string, unknown>;
  const criteria: IcpCriteria = {
    sectorCodes: pick(c.sectorCodes, pack.sectors.map((s) => s.code)).kept,
    sizeBands: pick(c.sizeBands, SIZE_BANDS).kept,
    regionCodes: pick(c.regionCodes, pack.regions.map((x) => x.code)).kept,
    companyCategories: pick(c.companyCategories, COMPANY_CATEGORIES).kept,
    legalFormIds: pick(c.legalFormIds, pack.legalForms.map((f) => f.id)).kept,
    labelIds: pick(c.labelIds, pack.labels.map((l) => l.id)).kept,
  };
  const tMin = money(c.turnoverMin);
  const tMax = money(c.turnoverMax);
  if (tMin !== undefined) criteria.turnoverMin = tMin;
  if (tMax !== undefined) criteria.turnoverMax = tMax;
  const why = typeof r.why === 'string' && r.why.trim() ? r.why.trim() : undefined;
  return { id, name, description, country: pack.code, criteria, ...(why ? { why } : {}), updatedAt };
}

/** True when the criteria can run a search at all (the registry needs some filter). */
export function isRunnable(c: IcpCriteria): boolean {
  return c.sectorCodes.length > 0 || c.regionCodes.length > 0 || c.labelIds.length > 0
    || c.legalFormIds.length > 0 || c.companyCategories.length > 0 || c.turnoverMin !== undefined || c.turnoverMax !== undefined;
}
