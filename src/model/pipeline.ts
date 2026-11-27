/**
 * Pipelines and their stages (doc 198 §10). A book holds several pipelines;
 * stages are data the person names. The two starter pipelines carry i18n keys
 * until the person renames a stage, so they speak the person's language.
 */
import { COUNTRY_PACKS } from '../countries';
import { normalizeIcp, type Icp } from './icp';
import { SETTINGS_SCHEMA, type BookSettings, type Pipeline, type SavedSectorGroup, type Stage } from './types';

export const PARTNERS_PIPELINE_ID = 'partners';
const SALES_PIPELINE_ID = 'sales';

const starter = (pipelineId: string, ids: string[]): Stage[] =>
  ids.map((id) => ({ id, labelKey: `stage.${pipelineId}.${id}` }));

/** Recruiting integrators (doc 198 header) and a plain sale. */
export const STARTER_PIPELINES: Pipeline[] = [
  {
    id: PARTNERS_PIPELINE_ID,
    labelKey: 'pipeline.partners',
    stages: starter(PARTNERS_PIPELINE_ID, ['spotted', 'contacted', 'replied', 'demo', 'licencesSent', 'firstClient', 'paying']),
  },
  {
    id: SALES_PIPELINE_ID,
    labelKey: 'pipeline.sales',
    stages: starter(SALES_PIPELINE_ID, ['spotted', 'contacted', 'replied', 'demo', 'proposal', 'won']),
  },
];

export function defaultSettings(): BookSettings {
  return { schema: SETTINGS_SCHEMA, pipelines: structuredClone(STARTER_PIPELINES), country: COUNTRY_PACKS[0].code, sectorGroups: [], icps: [] };
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function normStage(raw: unknown): Stage | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.id !== 'string' || !ID_RE.test(s.id)) return null;
  const label = typeof s.label === 'string' && s.label.trim() ? s.label.trim() : undefined;
  const labelKey = typeof s.labelKey === 'string' && s.labelKey ? s.labelKey : undefined;
  if (!label && !labelKey) return null;
  return { id: s.id, ...(label ? { label } : {}), ...(labelKey && !label ? { labelKey } : {}) };
}

function normPipeline(raw: unknown): Pipeline | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) return null;
  const stages = (Array.isArray(p.stages) ? p.stages : []).map(normStage).filter((s): s is Stage => s !== null);
  if (!stages.length) return null;
  const label = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : undefined;
  const labelKey = typeof p.labelKey === 'string' && p.labelKey ? p.labelKey : undefined;
  if (!label && !labelKey) return null;
  return { id: p.id, ...(label ? { label } : {}), ...(labelKey && !label ? { labelKey } : {}), stages };
}

/** A settings file → settings. Unreadable pipelines are dropped; none left = the starters. */
export function normalizeSettings(raw: unknown): BookSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const pipelines = (Array.isArray(r.pipelines) ? r.pipelines : []).map(normPipeline).filter((p): p is Pipeline => p !== null);
  const country = typeof r.country === 'string' && /^[A-Z]{2}$/.test(r.country) ? r.country : base.country;
  const sectorGroups = (Array.isArray(r.sectorGroups) ? r.sectorGroups : []).map(normSavedGroup).filter((g): g is SavedSectorGroup => g !== null);
  const icps = (Array.isArray(r.icps) ? r.icps : []).map((x) => normalizeIcp(x, COUNTRY_PACKS)).filter((x): x is Icp => x !== null);
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 4000) : undefined);
  const offer = text(r.offer);
  const signature = text(r.signature);
  return {
    schema: SETTINGS_SCHEMA, pipelines: pipelines.length ? pipelines : base.pipelines, country, sectorGroups, icps,
    ...(offer ? { offer } : {}), ...(signature ? { signature } : {}),
  };
}

function normSavedGroup(raw: unknown): SavedSectorGroup | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  if (typeof g.id !== 'string' || !ID_RE.test(g.id)) return null;
  const label = typeof g.label === 'string' ? g.label.trim() : '';
  const country = typeof g.country === 'string' && /^[A-Z]{2}$/.test(g.country) ? g.country : '';
  const codes = Array.isArray(g.codes) ? [...new Set(g.codes.filter((c): c is string => typeof c === 'string' && !!c.trim()))] : [];
  return label && country && codes.length ? { id: g.id, label, country, codes } : null;
}

/** An emptied text REMOVES the field: never stored as ''. */
export function withText(s: BookSettings, key: 'offer' | 'signature', value: string): BookSettings {
  const next = { ...s };
  const v = value.trim();
  if (v) next[key] = v;
  else delete next[key];
  return next;
}

export function findPipeline(settings: BookSettings, id: string | undefined): Pipeline {
  return settings.pipelines.find((p) => p.id === id) ?? settings.pipelines[0];
}

/** The stage a record really sits on: its own if it still exists, else the pipeline's first. */
export function effectiveStage(pipeline: Pipeline, stageId: string | undefined): Stage {
  return pipeline.stages.find((s) => s.id === stageId) ?? pipeline.stages[0];
}
