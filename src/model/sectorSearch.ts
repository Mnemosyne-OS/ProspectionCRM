/**
 * Finding sector codes by a few letters, and asking the model which codes fit
 * a target described in words (doc 198 §13). Country-neutral: the catalogue
 * comes from the pack.
 */
import type { SectorEntry } from '../countries/types';
import { fold } from '../text';
import { readModelJson } from './modelJson';

/**
 * Codes matching `query`: a code typed in part ("62.0", "6201") first, then
 * labels holding every word typed (accents and case ignored), in catalogue order.
 */
export function searchSectors(sectors: SectorEntry[], query: string, section?: string): SectorEntry[] {
  const pool = section ? sectors.filter((s) => s.section === section) : sectors;
  const q = fold(query).trim();
  if (!q) return pool;
  const compact = q.replace(/[\s.]/g, '');
  const byCode = /^\d/.test(compact) ? pool.filter((s) => s.code.replace('.', '').toLowerCase().startsWith(compact)) : [];
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  const byLabel = words.length
    ? pool.filter((s) => !byCode.includes(s) && words.every((w) => fold(s.label).includes(w)))
    : [];
  return [...byCode, ...byLabel];
}

export function countBySection(sectors: SectorEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sectors) out.set(s.section, (out.get(s.section) ?? 0) + 1);
  return out;
}

// ── The model's suggestion ────────────────────────────────────────────────

/** Lines sent to the model at most: the catalogue is narrowed locally first. */
const MAX_CANDIDATES = 150;

/**
 * The part of the catalogue worth showing the model for this description:
 * labels sharing a word of 4+ letters with it, completed by their whole
 * sections, capped. Nothing matched = the whole catalogue, capped (the model
 * then sees the start of it only: said by `truncated`).
 */
export function candidatesFor(sectors: SectorEntry[], description: string): { lines: SectorEntry[]; truncated: boolean } {
  const words = fold(description).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const hits = sectors.filter((s) => words.some((w) => fold(s.label).includes(w.slice(0, Math.max(4, w.length - 2)))));
  const sections = new Set(hits.map((s) => s.section));
  const pool = hits.length ? [...hits, ...sectors.filter((s) => sections.has(s.section) && !hits.includes(s))] : sectors;
  return { lines: pool.slice(0, MAX_CANDIDATES), truncated: pool.length > MAX_CANDIDATES };
}

export function suggestionPrompt(description: string, lines: SectorEntry[], scheme: string): string {
  return [
    `A person is looking for companies to contact. Their target, in their words:`,
    `"""${description.trim()}"""`,
    ``,
    `Pick the ${scheme} sector codes from the list below whose companies fit that target. Pick only from the list.`,
    `Answer with JSON only, no prose: {"codes":[{"code":"<code>","why":"<one short sentence in the language of the target>"}]}, at most 12 codes, best first.`,
    ``,
    ...lines.map((s) => `${s.code} ${s.label}`),
  ].join('\n');
}

/** Rough token count of a prompt (4 characters a token), shown before the click. */
export const estimateTokens = (prompt: string): number => Math.ceil(prompt.length / 4);

export interface Suggestion {
  code: string;
  why?: string;
}

/**
 * The model's answer → codes that exist in the catalogue. Anything else is
 * dropped and counted, never shown as a code.
 */
export function parseSuggestion(answer: string, sectors: SectorEntry[]): { codes: Suggestion[]; dropped: number; cut: boolean } {
  const known = new Set(sectors.map((s) => s.code));
  const { value: raw, cut } = readModelJson(answer);
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { codes?: unknown }).codes) ? (raw as { codes: unknown[] }).codes : [];
  const codes: Suggestion[] = [];
  let dropped = 0;
  for (const item of list) {
    const code = typeof item === 'string' ? item : item && typeof item === 'object' ? (item as { code?: unknown }).code : undefined;
    const why = item && typeof item === 'object' ? (item as { why?: unknown }).why : undefined;
    if (typeof code !== 'string' || !known.has(code.trim().toUpperCase())) { dropped++; continue; }
    const c = code.trim().toUpperCase();
    if (codes.some((x) => x.code === c)) continue;
    codes.push({ code: c, ...(typeof why === 'string' && why.trim() ? { why: why.trim().slice(0, 200) } : {}) });
  }
  return { codes, dropped, cut };
}
