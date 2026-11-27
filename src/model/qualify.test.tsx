import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FR_PACK } from '../countries/fr';
import type { CompanyHit } from '../countries/types';
import { QualifySection } from '../components/QualifySection';
import { useBook } from '../data/useBook';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, findPipeline, normalizeSettings, withText } from './pipeline';
import { fromHit, normalizeProspect, setLifecycle } from './prospect';
import { companyFacts, draftPrompt, mailtoLink, parseCallScript, parseDraft, parseQualification, parseRank, rankPrompt } from './qualify';

const HIT: CompanyHit = {
  country: 'FR', registryId: '849239587', name: 'SNAPDESK',
  sector: { scheme: 'NAF', code: '62.01Z', nace4: '62.01' }, size: { band: '10-49', raw: '11' }, city: 'PARIS',
  officers: [{ role: 'Président de SAS', name: 'Claire MARTIN', kind: 'person' }],
};

describe('what the model is sent', () => {
  it('public facts only: officer roles, never their names', () => {
    const f = companyFacts(HIT, FR_PACK);
    expect(f).toContain('Programmation informatique');
    expect(f).toContain('Président de SAS');
    expect(f).not.toContain('MARTIN');
  });

  it('a draft prompt carries the signature, the opt-out line and the language', () => {
    const p = draftPrompt('Mnemosyne OS', companyFacts(HIT, FR_PACK), 'French', 'Claire', 'Tony, XPACEGEMS');
    expect(p).toContain('Sign with exactly:\nTony, XPACEGEMS');
    expect(p).toContain('how to stop receiving messages');
    expect(p).toContain('in French');
  });
});

describe('what the model answers', () => {
  it('a score is 1 to 5 with a reason, or refused', () => {
    expect(parseQualification('ok {"score": 4.4, "reason": "Intégrateur PME"}')).toEqual({ score: 4, reason: 'Intégrateur PME' });
    expect(() => parseQualification('{"score": 9, "reason": "x"}')).toThrow('BAD_ANSWER');
    expect(() => parseQualification('{"score": 3}')).toThrow('BAD_ANSWER');
    expect(() => parseQualification('nothing')).toThrow('NOT_JSON');
  });

  it('a ranking keeps only the ids asked, once each', () => {
    const answer = '{"scores":[{"id":"111","score":5,"reason":"top"},{"id":"222","score":2},{"id":"999","score":4},{"id":"111","score":1}]}';
    const { scores, dropped } = parseRank(answer, ['111', '222']);
    expect([...scores]).toEqual([['111', { score: 5, reason: 'top' }], ['222', { score: 2 }]]);
    expect(dropped).toBe(2);
    expect(rankPrompt('x', [{ id: '111', facts: 'Name: A' }], 'English')).toContain('[id 111]');
  });

  it('a draft needs a subject and a body', () => {
    expect(parseDraft('{"subject":"Bonjour","body":"Ligne 1\\nLigne 2"}')).toEqual({ subject: 'Bonjour', body: 'Ligne 1\nLigne 2' });
    expect(() => parseDraft('{"subject":"x"}')).toThrow('BAD_ANSWER');
    expect(() => parseDraft('{"body":"a body with no subject"}')).toThrow('BAD_ANSWER');
  });

  it('the mail link only opens the person\'s mail app', () => {
    expect(mailtoLink('a@b.fr', 'Objet é', 'L1\nL2')).toBe('mailto:a%40b.fr?subject=Objet%20%C3%A9&body=L1%0AL2');
  });
});

describe('records and settings', () => {
  it('offer and signature: an emptied text is removed, never stored empty', () => {
    const s = withText(defaultSettings(), 'offer', '  Mnemosyne OS pour intégrateurs ');
    expect(normalizeSettings(JSON.parse(JSON.stringify(s))).offer).toBe('Mnemosyne OS pour intégrateurs');
    expect('offer' in withText(s, 'offer', '   ')).toBe(false);
  });

  it('a qualification and a draft are read back; a score out of range is not', () => {
    const p = { ...fromHit(HIT, findPipeline(defaultSettings(), 'partners'), 'registry.FR'),
      qualification: { score: 4, reason: 'r', at: '2026-11-03T10:00:00Z', offer: 'o' }, draft: { subject: 's', body: 'b', at: '2026-11-03T10:00:00Z' } };
    expect(normalizeProspect(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(normalizeProspect({ ...p, qualification: { ...p.qualification, score: 7 } })?.qualification).toBeUndefined();
  });

  it('do-not-contact drops the draft and the Google Maps lookup', () => {
    const p = { ...fromHit(HIT, findPipeline(defaultSettings(), 'partners'), 'registry.FR'), draft: { subject: 's', body: 'b', at: 'x' },
      placesLookup: { at: 'x', query: 'SNAPDESK', location: 'Paris, France', found: { title: 'Snapdesk', phone: '01 02 03 04 05' } } };
    const next = setLifecycle(p, 'doNotContact');
    expect(next.draft).toBeUndefined();
    expect(next.placesLookup).toBeUndefined();
  });
});

describe('the sheet section', () => {
  function memoryIO(): FolderIO & { files: Record<string, string> } {
    const files: Record<string, string> = {};
    return {
      files,
      mkdir: async () => ({ success: true }),
      readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
      readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
      writeFile: async (p, c) => { files[p] = c; return { success: true }; },
    };
  }

  function setup(offer?: string) {
    const io = memoryIO();
    const base = fromHit(HIT, findPipeline(defaultSettings(), 'partners'), 'registry.FR');
    io.files['/book/prospects/fr-849239587.json'] = JSON.stringify(base);
    io.files['/book/settings.json'] = JSON.stringify(offer ? withText(defaultSettings(), 'offer', offer) : defaultSettings());
    localStorage.setItem('prospection_crm_folder', '/book');
    const infer = vi.fn(async (prompt: string) => (prompt.includes('first e-mail')
      ? '{"subject":"Partenariat","body":"Bonjour,\\nUne question."}'
      : '{"score":5,"reason":"Intégrateur PME en Île-de-France."}'));
    function Harness() {
      const book = useBook(io, true);
      const p = book.prospects.get('fr-849239587');
      return book.status.kind === 'ready' && p ? <QualifySection book={book} prospect={p} infer={infer} embedded /> : <p>wait</p>;
    }
    render(<Harness />);
    const saved = () => JSON.parse(io.files['/book/prospects/fr-849239587.json']);
    return { infer, saved };
  }

  it('without an offer nothing can be asked, and it says where to write one', async () => {
    setup();
    expect(await screen.findByText('Describe your offer in Settings first.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Score with the model' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Draft a message' })).toBeDisabled();
    localStorage.clear();
  });

  it('scores, drafts, and an edited subject is saved; nothing is sent', async () => {
    const { infer, saved } = setup('Mnemosyne OS, une mémoire locale pour les intégrateurs');
    fireEvent.click(await screen.findByRole('button', { name: 'Score with the model' }));
    expect(await screen.findByText(/Intégrateur PME en Île-de-France/)).toBeInTheDocument();
    expect(saved().qualification).toMatchObject({ score: 5, offer: 'Mnemosyne OS, une mémoire locale pour les intégrateurs' });

    fireEvent.click(screen.getByRole('button', { name: 'Draft a message' }));
    const subject = await screen.findByLabelText('Subject');
    expect(saved().draft).toMatchObject({ subject: 'Partenariat', body: 'Bonjour,\nUne question.' });
    fireEvent.change(subject, { target: { value: 'Une question rapide' } });
    await act(async () => { fireEvent.blur(subject); });
    await waitFor(() => expect(saved().draft.subject).toBe('Une question rapide'));
    expect(screen.getByRole('link', { name: /Open in my mail/ })).toHaveAttribute('href', expect.stringMatching(/^mailto:\?subject=Une%20question%20rapide/));
    expect(infer).toHaveBeenCalledTimes(2);
    localStorage.clear();
  });
});

describe('an answer the model was stopped in', () => {
  it('🚨 a sort cut in its third company keeps the two it scored whole, and says it was cut', () => {
    const r = parseRank('{"scores":[{"id":"111","score":5,"reason":"Bon."},{"id":"222","score":2,"reason":"Loin."},{"id":"333","sc', ['111', '222', '333']);
    expect([...r.scores.keys()]).toEqual(['111', '222']);
    expect(r.cut).toBe(true);
    // The company the cut landed in is not « an answer left out »: the model did not get to it.
    expect(r.dropped).toBe(0);
  });

  it('a score whose reason was cut keeps the score, as a score with no reason', () => {
    const r = parseRank('{"scores":[{"id":"111","score":5,"reason":"Bon."},{"id":"222","score":4,"reason":"Un cabinet de la bo', ['111', '222']);
    expect(r.scores.get('222')).toEqual({ score: 4 });
    expect(r.cut).toBe(true);
  });

  it('a whole sort is not said cut, and a wrong entry in it is still counted', () => {
    const r = parseRank('{"scores":[{"id":"111","score":5},{"id":"999","score":3}]}', ['111']);
    expect(r).toMatchObject({ cut: false, dropped: 1 });
  });

  it('🚨 a message cut in its text is a failure named CUT_ANSWER, never a message with its end missing', () => {
    expect(() => parseDraft('{"subject":"Vos pièces clients","body":"Bonjour,\\nUne ques')).toThrow('CUT_ANSWER');
  });

  it('a message whole but for its closing brace is the whole message', () => {
    expect(parseDraft('{"subject":"Vos pièces clients","body":"Bonjour,\\nUne question ?"')).toEqual({ subject: 'Vos pièces clients', body: 'Bonjour,\nUne question ?' });
  });

  it('call notes cut before their closing question are a failure, not notes that end nowhere', () => {
    expect(() => parseCallScript('{"opening":"Bonjour, ici Tony.","points":["Un argument","Un deux')).toThrow('CUT_ANSWER');
  });

  it('a score cut before its reason is CUT_ANSWER; a whole answer with no reason stays BAD_ANSWER', () => {
    expect(() => parseQualification('{"score":4,"reason":"Un cabinet de la bo')).toThrow('CUT_ANSWER');
    expect(() => parseQualification('{"score":4}')).toThrow('BAD_ANSWER');
  });
});
