/**
 * Every key the code asks for exists in the three languages, and the three
 * files carry the same keys. A missing key renders its raw name on screen.
 *
 * The scan sees `t('literal')`. Keys built at runtime are listed below FROM
 * THE DATA that builds them (packs, pipelines, enums), so a new country or
 * stage without its words fails here.
 */
import en from './en.json';
import fr from './fr.json';
import es from './es.json';
import { COUNTRY_PACKS } from '../countries';
import { COMPANY_CATEGORIES, SIZE_BANDS } from '../countries/types';
import { SEND_BLOCKERS } from '../model/outreach';
import { STARTER_PIPELINES } from '../model/pipeline';
import { ACTIVITY_KINDS, LIFECYCLES } from '../model/types';
import { REGISTRY_ERRORS } from '../components/labels';

// Vite reads the sources as text: no Node types needed in the cartridge.
const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const COUNTED = ['book.unreadable', 'search.total', 'search.addN', 'search.added', 'search.alreadyIn', 'search.refused', 'search.failed', 'board.total',
  'search.hidden', 'sectors.more', 'sectors.selected', 'suggest.dropped', 'suggest.add', 'licence.added', 'licence.count', 'qualify.rankPartial', 'icp.dropped',
  'campaign.sectors', 'results.found', 'results.keep', 'outbox.write', 'outbox.send', 'outbox.checkFound', 'outbox.checkScope', 'outbox.checkNone',
  'outbox.checkUnknown', 'cost.calls', 'cost.local', 'cost.unknown'];

function dynamicKeys(): string[] {
  const keys: string[] = [];
  for (const pack of COUNTRY_PACKS) {
    keys.push(pack.labelKey, pack.registryKey, pack.registryIdKey, pack.legalKey);
    if (pack.outlinesCreditKey) keys.push(pack.outlinesCreditKey);
    for (const g of pack.sectorGroups) keys.push(g.labelKey);
    for (const o of [...pack.sectorSections, ...pack.legalForms, ...pack.labels]) keys.push(o.labelKey);
  }
  COMPANY_CATEGORIES.forEach((c) => keys.push(`category.${c}`, `category.${c}.hint`));
  for (const p of STARTER_PIPELINES) {
    if (p.labelKey) keys.push(p.labelKey);
    for (const s of p.stages) if (s.labelKey) keys.push(s.labelKey);
  }
  SIZE_BANDS.forEach((b) => keys.push(`size.${b}`));
  LIFECYCLES.forEach((l) => keys.push(`lifecycle.${l}`));
  ACTIVITY_KINDS.forEach((a) => keys.push(`activity.${a}`));
  REGISTRY_ERRORS.forEach((c) => keys.push(`registryError.${c}`));
  ['contactName', 'email', 'phone', 'website'].forEach((f) => keys.push(`contact.${f}`));
  ['campaign', 'search', 'icp', 'board', 'settings'].forEach((x) => keys.push(`tab.${x}`));
  // The campaign stage (doc 198 §18): its steps, the chat's questions, the zone kinds, the note and the outbox.
  ['brief', 'scan', 'rank', 'messages', 'follow'].forEach((s) => keys.push(`campaign.step.${s}`));
  ['offer', 'target', 'zone'].forEach((q) => keys.push(`chat.q.${q}`));
  ['offer', 'target'].forEach((q) => keys.push(`chat.hint.${q}`));
  ['regions', 'near'].forEach((z) => keys.push(`zone.${z}`));
  ['site', 'draft', 'script'].forEach((s) => keys.push(`note.working.${s}`, `outbox.step.${s}`));
  ['ready', 'sent', 'replied', 'due'].forEach((s) => keys.push(`outbox.stat.${s}`));
  ['toWrite', 'ready', 'held', 'sent', 'due', 'replied', 'unknown', 'inbound', 'closed'].forEach((s) => keys.push(`outbox.state.${s}`));
  // Why a message ready is held back from a batch: on its row and in its note (a bad address has its own two sentences).
  SEND_BLOCKERS.filter((b) => b !== 'badAddress').forEach((b) => keys.push(`outbox.blocked.${b}`, `note.blocked.${b}`));
  // Asking the host whether an address wrote back (§18.2): its refusals.
  ['NOT_CONFIGURED', 'BUSY', 'TOO_SOON', 'NO_HOST', 'NOT_FROM_A_GESTURE', 'UNAUTHORIZED', 'UNSUPPORTED', 'other'].forEach((c) => keys.push(`outbox.checkRefused.${c}`));
  // Sending through the host (§18.2): the host's refusals and the ways a batch ends.
  ['NOT_CONFIGURED', 'CANCELLED', 'BUSY', 'NO_HOST', 'NOT_FROM_A_GESTURE', 'UNAUTHORIZED', 'UNSUPPORTED', 'other'].forEach((c) => keys.push(`outbox.sendRefused.${c}`));
  ['done', 'stopped', 'unknown', 'cancelled', 'lost', 'closed', 'unwritten'].forEach((r) => keys.push(`outbox.sendEnded.${r}`));
  ['results.registry', 'results.registryFloor', 'results.rankAgain', 'note.sentOn', 'note.calledOn'].forEach((k) => keys.push(k));
  ['search', 'score', 'site', 'draft', 'run'].forEach((s) => keys.push(`auto.step.${s}`));
  ['score', 'findSites', 'draft'].forEach((s) => keys.push(`auto.do.${s}`));
  ['auto', 'fr', 'en', 'es'].forEach((m) => keys.push(`settings.lang.${m}`));
  // The model picker's three choices (§18.10).
  ['app', 'online', 'local'].forEach((k) => keys.push(`model.kind.${k}`));
  // SiteSection.statusText and the mailbox kinds.
  ['ok', 'verified', 'unverified', 'probable', 'TIMEOUT', 'NETWORK', 'NOT_HTML', 'NO_HOST'].forEach((s) => keys.push(`site.status.${s}`));
  ['generic', 'personal'].forEach((k) => keys.push(`site.kind.${k}`));
  // SiteSection's mapsErrorKey.
  ['NO_KEY', 'KEY_REFUSED', 'NO_CREDIT', 'RATE_LIMITED', 'TIMEOUT', 'BUSY', 'other'].forEach((c) => keys.push(`maps.error.${c}`));
  return keys;
}

function wanted(): Set<string> {
  const keys = new Set<string>();
  for (const code of Object.values(SOURCES)) {
    for (const m of code.matchAll(/\bt\(\s*'([^'`]+)'/g)) keys.add(m[1]);
  }
  dynamicKeys().forEach((k) => keys.add(k));
  for (const base of COUNTED) ['one', 'many'].forEach((n) => keys.add(`${base}.${n}`));
  return keys;
}

describe('locales', () => {
  const dicts = { en, fr, es } as Record<string, Record<string, string>>;

  it('finds the keys at all (the scan is not silently empty)', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(10);
    expect(wanted().size).toBeGreaterThan(120);
  });

  it.each(['en', 'fr', 'es'])('%s has every key the code uses', (lang) => {
    const missing = [...wanted()].filter((k) => !(k in dicts[lang]));
    expect(missing).toEqual([]);
  });

  it('the three files carry the same keys', () => {
    const base = Object.keys(en).sort();
    expect(Object.keys(fr).sort()).toEqual(base);
    expect(Object.keys(es).sort()).toEqual(base);
  });

  it('no key is left over from another app', () => {
    const used = wanted();
    expect(Object.keys(en).filter((k) => !used.has(k))).toEqual([]);
  });
});
