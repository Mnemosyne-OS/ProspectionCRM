import { describe, expect, it } from 'vitest';
import type { CompanyHit } from '../countries/types';
import { defaultSettings, effectiveStage, findPipeline, normalizeSettings } from './pipeline';
import { addActivity, addLicences, fromHit, moveToStage, normalizeProspect, ProspectRefused, prospectId, removeLicence, setContact, setFollowUp, setLifecycle } from './prospect';

const HIT: CompanyHit = {
  country: 'FR',
  registryId: '849239587',
  name: 'SNAPDESK',
  sector: { scheme: 'NAF', code: '62.01Z', nace4: '62.01' },
  size: { band: '10-49', raw: '11' },
  officers: [{ role: 'Directeur Général', name: 'Claire MARTIN', kind: 'person' }],
};
const NOW = new Date('2026-11-03T10:00:00.000Z');

describe('fromHit', () => {
  const pipeline = findPipeline(defaultSettings(), 'partners');

  it('one company = one id, so adding it twice lands on the same file', () => {
    expect(fromHit(HIT, pipeline, 'registry.FR', NOW).id).toBe('fr-849239587');
    expect(prospectId('FR', '849239587')).toBe('fr-849239587');
  });

  it('starts on the first stage, with provenance and legal basis', () => {
    const p = fromHit(HIT, pipeline, 'registry.FR', NOW);
    expect(p).toMatchObject({
      lifecycle: 'prospect', pipelineId: 'partners', stageId: 'spotted',
      provenance: { registry: 'registry.FR', at: NOW.toISOString() }, legalBasis: 'legitimateInterest',
    });
  });

  it('a company that opposed prospecting is refused, nothing is built', () => {
    expect(() => fromHit({ ...HIT, optedOut: true }, pipeline, 'registry.FR', NOW)).toThrow(ProspectRefused);
  });

  it('copies the hit: changing the record never changes the search result', () => {
    const p = fromHit(HIT, pipeline, 'registry.FR', NOW);
    p.company.officers.push({ role: 'X' });
    expect(HIT.officers).toHaveLength(1);
  });
});

describe('normalizeProspect', () => {
  const p = fromHit(HIT, findPipeline(defaultSettings(), 'sales'), 'registry.FR', NOW);

  it('reads back what was written', () => {
    expect(normalizeProspect(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it('refuses what is not a prospect, and never invents a lifecycle', () => {
    expect(normalizeProspect({ id: 'x' })).toBeNull();
    expect(normalizeProspect({ ...p, lifecycle: 'banana' })?.lifecycle).toBe('prospect');
  });
});

describe('changes', () => {
  const settings = defaultSettings();
  const partners = findPipeline(settings, 'partners');
  const base = fromHit(HIT, partners, 'registry.FR', NOW);

  it('moves only to a stage of the pipeline', () => {
    expect(moveToStage(base, partners, 'demo', NOW).stageId).toBe('demo');
    expect(moveToStage(base, partners, 'nope', NOW)).toBe(base);
  });

  it('do-not-contact drops the follow-up', () => {
    const planned = setFollowUp(base, { date: '2026-11-10' }, NOW);
    expect(setLifecycle(planned, 'doNotContact', NOW).followUp).toBeUndefined();
    expect(setLifecycle(planned, 'client', NOW).followUp?.date).toBe('2026-11-10');
  });

  it('an emptied contact field is removed, never stored empty', () => {
    const withMail = setContact(base, 'email', ' contact@snapdesk.fr ', NOW);
    expect(withMail.email).toBe('contact@snapdesk.fr');
    expect('email' in setContact(withMail, 'email', '  ', NOW)).toBe(false);
  });

  it('activities go newest first, blank text ignored', () => {
    const a = addActivity(addActivity(base, 'note', 'first', NOW), 'call', 'second', NOW);
    expect(a.activities.map((x) => x.text)).toEqual(['second', 'first']);
    expect(addActivity(base, 'note', '   ', NOW)).toBe(base);
  });
});

describe('licence codes given', () => {
  const base = fromHit(HIT, findPipeline(defaultSettings(), 'partners'), 'registry.FR', NOW);

  it('notes pasted codes once each, refuses what is not a code, reads them back', () => {
    const r = addLicences(base, 'MNEMO-AAAA-1111\nMNEMO-BBBB-2222, MNEMO-AAAA-1111 x', 'pack 10', NOW);
    expect(r.added).toBe(2);
    expect(r.refused).toEqual(['x']);
    expect(r.next.licences).toEqual([
      { code: 'MNEMO-AAAA-1111', at: NOW.toISOString(), note: 'pack 10' },
      { code: 'MNEMO-BBBB-2222', at: NOW.toISOString(), note: 'pack 10' },
    ]);
    expect(addLicences(r.next, 'MNEMO-AAAA-1111', '', NOW).added).toBe(0);
    expect(normalizeProspect(JSON.parse(JSON.stringify(r.next)))?.licences).toEqual(r.next.licences);
    expect(removeLicence(r.next, 'MNEMO-AAAA-1111', NOW).licences.map((l) => l.code)).toEqual(['MNEMO-BBBB-2222']);
  });

  it('an old file without licences reads as none, never fails', () => {
    const old = JSON.parse(JSON.stringify(base));
    delete old.licences;
    expect(normalizeProspect(old)?.licences).toEqual([]);
  });
});

describe('pipelines', () => {
  it('starter pipelines when the file holds none readable', () => {
    expect(normalizeSettings({ pipelines: [{ id: 'bad/id', stages: [] }] }).pipelines.map((p) => p.id)).toEqual(['partners', 'sales']);
  });

  it('keeps the person\'s own pipeline and its words', () => {
    const s = normalizeSettings({ country: 'FR', pipelines: [{ id: 'mine', label: 'Cabinets', stages: [{ id: 'a', label: 'Appelé' }] }] });
    expect(s.pipelines).toEqual([{ id: 'mine', label: 'Cabinets', stages: [{ id: 'a', label: 'Appelé' }] }]);
  });

  it('a record on a removed stage shows on the first stage, its file untouched', () => {
    const pipeline = findPipeline(defaultSettings(), 'sales');
    expect(effectiveStage(pipeline, 'gone').id).toBe('spotted');
  });
});
