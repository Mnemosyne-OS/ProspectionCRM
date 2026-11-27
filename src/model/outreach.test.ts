/**
 * What left and what came back (doc 198 §18), and the little geometry of the
 * map. Every outreach state is said by the person; these hold what follows.
 */
import { describe, expect, it } from 'vitest';
import type { CompanyHit } from '../countries/types';
import { boundsOfRings, distanceKm, fitView, pixelsPerKm, project } from './geo';
import {
  addressToFix, awaiting, checkRefusalKey, clearContacted, dismissInbound, dueForFollowUp, inboundPending, INBOUND_MAX_ADDRESSES, mailAddress, MAIL_SUBJECT_MAX, MAIL_TEXT_MAX,
  markReplied, markSent, markUnknown, noteInbound, outreachStats,
  proposedEmail, proposedPhone, refusalKey, runSend, sendable, sendBlocker, sendPlan, SEND_BATCH_MAX, unmarkSent, writtenAddresses,
  type OutgoingMessage, type SendDeps, type SendEvent, type SendNext,
} from './outreach';
import { STARTER_PIPELINES } from './pipeline';
import { addActivity, fromHit, moveToStage, normalizeProspect, setLifecycle } from './prospect';
import type { Prospect, SiteRead } from './types';

const sales = STARTER_PIPELINES[1];
const company: CompanyHit = { country: 'FR', registryId: '111111111', name: 'GOOD SAS', officers: [] };
const fresh = (over: Partial<Prospect> = {}): Prospect => ({ ...fromHit(company, sales, 'registry.FR', new Date('2026-11-20T09:00:00Z')), ...over });
const site = (over: Partial<SiteRead> = {}): SiteRead => ({
  at: '2026-11-20T09:00:00Z', url: 'https://good.fr/', verified: true, pages: [],
  emails: [
    { value: 'jean.dupont@good.fr', kind: 'personal', source: 'https://good.fr/contact' },
    { value: 'contact@scaleway.com', kind: 'generic', source: 'https://good.fr/mentions', otherDomain: true },
    { value: 'contact@good.fr', kind: 'generic', source: 'https://good.fr/contact' },
  ],
  phones: [{ value: '01 00 00 00 00', source: 'https://good.fr/mentions', legalPage: true }, { value: '04 72 00 00 00', source: 'https://good.fr/contact' }],
  ...over,
});
const sentOn = new Date('2026-11-24T10:00:00Z');

describe('where a first message would go', () => {
  it('proposes the function mailbox of the verified site, never a person\'s address nor the web host\'s', () => {
    expect(proposedEmail(fresh({ siteRead: site() }))).toBe('contact@good.fr');
    expect(proposedEmail(fresh({ siteRead: site({ emails: [{ value: 'jean.dupont@good.fr', kind: 'personal', source: 'x' }] }) }))).toBeUndefined();
  });

  it('proposes nothing from a site that does not carry the company\'s id', () => {
    expect(proposedEmail(fresh({ siteRead: site({ verified: false }) }))).toBeUndefined();
    expect(proposedPhone(fresh({ siteRead: site({ verified: false }) }))).toBeUndefined();
  });

  it('what the person typed wins, and the legal page\'s number is not the company\'s', () => {
    expect(proposedEmail(fresh({ email: 'moi@good.fr', siteRead: site() }))).toBe('moi@good.fr');
    expect(proposedPhone(fresh({ siteRead: site() }))).toBe('04 72 00 00 00');
  });
});

describe('what the person says happened', () => {
  it('« sent » writes the state, a history line, the contacted stage and a follow-up day', () => {
    const p = markSent(fresh(), sales, { channel: 'email', to: 'contact@good.fr', subject: 'Bonjour' }, sentOn);
    expect(p.outreach).toEqual({ state: 'sent', channel: 'email', to: 'contact@good.fr', subject: 'Bonjour', sentAt: sentOn.toISOString(), fromStage: 'spotted', autoFollowUp: '2026-11-29' });
    expect(p.activities[0]).toMatchObject({ kind: 'email', text: 'Bonjour' });
    expect(p.stageId).toBe('contacted');
    expect(p.followUp?.date).toBe('2026-11-29');
  });

  it('never moves a company back, and never touches a follow-up the person set', () => {
    const p = markSent(fresh({ stageId: 'demo', followUp: { date: '2026-12-24' } }), sales, { channel: 'call' }, sentOn);
    expect(p.stageId).toBe('demo');
    expect(p.followUp).toEqual({ date: '2026-12-24' });
    expect(p.activities[0].kind).toBe('call');
  });

  it('refuses « sent » for a company that said no', () => {
    const no = setLifecycle(fresh(), 'doNotContact');
    expect(markSent(no, sales, { channel: 'email' }, sentOn)).toBe(no);
  });

  it('« answered » moves to replied and ends the follow-up; taking « sent » back removes the state', () => {
    const sent = markSent(fresh(), sales, { channel: 'email' }, sentOn);
    const back = markReplied(sent, sales, new Date('2026-11-26T08:00:00Z'));
    expect(back.outreach).toMatchObject({ state: 'replied', repliedAt: '2026-11-26T08:00:00.000Z' });
    expect(back.stageId).toBe('replied');
    expect(back.followUp).toBeUndefined();
    expect(markReplied(fresh(), sales)).toEqual(fresh());
  });

  it('taking « sent » back undoes what « sent » did by itself: the stage and the follow-up day, the history stays', () => {
    const sent = markSent(fresh(), sales, { channel: 'email', subject: 'Bonjour' }, sentOn);
    const undone = unmarkSent(sent, sales);
    expect(undone.outreach).toBeUndefined();
    expect(undone.stageId).toBe('spotted');
    expect(undone.followUp).toBeUndefined();
    expect(undone.activities).toHaveLength(1);
  });

  it('taking « sent » back leaves what the person did since: a stage further on, a follow-up they set', () => {
    const sent = markSent(fresh(), sales, { channel: 'email' }, sentOn);
    const moved = unmarkSent({ ...sent, stageId: 'demo', followUp: { date: '2026-12-24' } }, sales);
    expect(moved.stageId).toBe('demo');
    expect(moved.followUp).toEqual({ date: '2026-12-24' });
    // A follow-up that was theirs before « sent » is never removed either.
    const theirs = markSent(fresh({ followUp: { date: '2026-11-29' } }), sales, { channel: 'email' }, sentOn);
    expect(unmarkSent(theirs, sales).followUp).toEqual({ date: '2026-11-29' });
  });

  it('is due for a follow-up after five days without an answer, not before, not once answered', () => {
    const sent = markSent(fresh(), sales, { channel: 'email' }, sentOn);
    expect(dueForFollowUp(sent, new Date('2026-11-28T10:00:00Z'))).toBe(false);
    expect(dueForFollowUp(sent, new Date('2026-11-29T10:00:00Z'))).toBe(true);
    expect(dueForFollowUp(markReplied(sent, sales), new Date('2026-12-29T10:00:00Z'))).toBe(false);
  });

  it('counts what is ready, sent, answered and due', () => {
    const draft = { subject: 's', body: 'b', at: 'x' };
    const sent = markSent(fresh({ id: 'b', draft }), sales, { channel: 'email' }, sentOn);
    const list = [fresh({ id: 'a', draft }), sent, markReplied({ ...sent, id: 'c' }, sales), fresh({ id: 'd' }), setLifecycle(fresh({ id: 'e', draft }), 'doNotContact')];
    expect(outreachStats(list, new Date('2026-12-01T10:00:00Z'))).toEqual({ ready: 1, sent: 1, replied: 1, due: 1 });
  });

  it('call notes and the outreach survive a save and a reload; « do not contact » drops the notes', () => {
    const script = { opening: 'Bonjour', points: ['Un'], objections: [{ objection: 'Non', reply: 'Soit.' }], close: 'Jeudi ?', at: '2026-11-24T10:00:00Z' };
    const p = markSent(fresh({ callScript: script }), sales, { channel: 'call', to: '04 72 00 00 00' }, sentOn);
    const back = normalizeProspect(JSON.parse(JSON.stringify(p)))!;
    expect(back.callScript).toEqual(script);
    expect(back.outreach).toEqual(p.outreach);
    expect(setLifecycle(back, 'doNotContact').callScript).toBeUndefined();
  });
});

describe('sending through the host (§18.2)', () => {
  const draft = { subject: 'Bonjour', body: 'Un message.', at: '2026-11-24T09:00:00Z' };
  const ready = (id: string, email: string, over: Partial<Prospect> = {}): Prospect => fresh({ id, email, draft, company: { ...company, name: `CO ${id}` }, ...over });

  it('only what can leave is in a batch: a message, an address, a prospect nothing was said about', () => {
    const list = [
      ready('a', 'contact@a.fr'),
      ready('b', 'contact@b.fr', { draft: undefined }),
      fresh({ id: 'c', draft }),
      markSent(ready('d', 'contact@d.fr'), sales, { channel: 'email' }, sentOn),
      markUnknown(ready('e', 'contact@e.fr'), {}, sentOn),
      setLifecycle(ready('f', 'contact@f.fr'), 'doNotContact'),
      ready('g', 'contact@g.fr', { lifecycle: 'client' }),
      // The same address on two records: ONE message, the first.
      ready('h', 'Contact@A.fr'),
    ];
    expect(sendable(list)).toEqual([{ id: 'a', to: 'contact@a.fr', subject: 'Bonjour', text: 'Un message.', label: 'CO a' }]);
  });

  it('⛔ what was typed in the address field and is not an address never reaches the host: it would refuse the whole batch', () => {
    const list = [
      ready('a', 'contact@a.fr'),
      ready('b', 'M. Dupont, 04 72 00 00 00'),
      ready('c', 'a@b.fr, c@d.fr'),
      ready('d', 'contact(at)d.fr'),
      ready('e', '  Contact@E.FR  '),
    ];
    expect(sendable(list).map((m) => [m.id, m.to])).toEqual([['a', 'contact@a.fr'], ['e', 'contact@e.fr']]);
    // …and each of those rows is told apart, with what was typed, so the person can fix it.
    expect(list.map((p) => addressToFix(p))).toEqual([undefined, 'M. Dupont, 04 72 00 00 00', 'a@b.fr, c@d.fr', 'contact(at)d.fr', undefined]);
    // Nothing to fix where nothing can leave anyway: no message yet, already sent, no address at all.
    expect(addressToFix(ready('f', 'not an address', { draft: undefined }))).toBeUndefined();
    expect(addressToFix(fresh({ draft }))).toBeUndefined();
  });

  it('reads an address the way the host does: one address, no list, no display name, 254 characters at most', () => {
    expect(mailAddress(' Contact@Good.FR ')).toBe('contact@good.fr');
    for (const bad of ['', 'contact', 'contact@good', 'a@b.fr;c@d.fr', 'Jean <jean@good.fr>', 'jean dupont@good.fr', '(jean)@good.fr', `${'a'.repeat(250)}@b.fr`, undefined]) {
      expect(mailAddress(bad), String(bad)).toBeUndefined();
    }
  });

  it('a batch never carries more than the host takes', () => {
    const many = Array.from({ length: SEND_BATCH_MAX + 5 }, (_, i) => ready(`p${i}`, `contact@co${i}.fr`));
    expect(sendable(many)).toHaveLength(SEND_BATCH_MAX);
  });

  const batch = (): OutgoingMessage[] => [1, 2, 3].map((n) => ({ id: `fr-${n}`, to: `contact@co${n}.fr`, subject: `S${n}`, text: `T${n}`, label: `CO ${n}` }));

  /** A host that answers `results` in order, and a book that notes what was written and WHEN against the host's calls. */
  function harness(results: (SendNext | Error)[], open: () => Promise<{ batchId: string }> = async () => ({ batchId: 'b1' })) {
    const log: string[] = [];
    const events: SendEvent[] = [];
    let i = 0;
    const deps: SendDeps = {
      open: async () => { log.push('open'); return open(); },
      next: async () => { log.push('next'); const r = results[i++] ?? { done: true, reason: 'done' as const }; if (r instanceof Error) throw r; return r; },
      // A real write takes a turn of the event loop (a file, a bridge), not a microtask: a runner that
      // does not WAIT for it asks for the next message first, and this log shows it.
      record: async (m, status) => { await new Promise((r) => setTimeout(r, 0)); log.push(`record ${m.id} ${status}`); },
    };
    return { log, events, run: () => runSend(batch(), deps, (e) => events.push(e)) };
  }

  it('writes each result in the book BEFORE asking for the next message', async () => {
    const h = harness([
      { done: false, id: 'fr-1', status: 'sent', remaining: 2 },
      { done: false, id: 'fr-2', status: 'sent', remaining: 1 },
      { done: false, id: 'fr-3', status: 'sent', remaining: 0 },
    ]);
    await h.run();
    expect(h.log).toEqual(['open', 'next', 'record fr-1 sent', 'next', 'record fr-2 sent', 'next', 'record fr-3 sent', 'next']);
    expect(h.events.at(-1)).toEqual({ kind: 'ended', reason: 'done' });
  });

  it('nothing is asked of the host once the person refused the batch, and nothing is written', async () => {
    const h = harness([], async () => { throw new Error('CANCELLED'); });
    await h.run();
    expect(h.log).toEqual(['open']);
    expect(h.events).toEqual([{ kind: 'refused', code: 'CANCELLED' }]);
  });

  it('a message the server refused or that failed did not leave: nothing is written for it, the next still goes', async () => {
    const h = harness([
      { done: false, id: 'fr-1', status: 'failed', error: 'AUTH_FAILED', remaining: 2 },
      { done: false, id: 'fr-2', status: 'refused', remaining: 1 },
      { done: false, id: 'fr-3', status: 'sent', remaining: 0 },
    ]);
    await h.run();
    expect(h.log.filter((l) => l.startsWith('record'))).toEqual(['record fr-3 sent']);
    expect(h.events.filter((e) => e.kind === 'result')).toHaveLength(3);
  });

  it('a doubt is written as a doubt, and the host\'s word that the batch ended on it is passed on', async () => {
    const h = harness([{ done: false, id: 'fr-1', status: 'unknown', remaining: 0 }, { done: true, reason: 'unknown' }]);
    await h.run();
    expect(h.log).toEqual(['open', 'next', 'record fr-1 unknown', 'next']);
    expect(h.events.at(-1)).toEqual({ kind: 'ended', reason: 'unknown' });
  });

  it('a host that stops answering leaves ONE message in doubt, the one that was leaving, and nothing after it', async () => {
    const h = harness([{ done: false, id: 'fr-1', status: 'sent', remaining: 2 }, new Error('TIMEOUT')]);
    await h.run();
    expect(h.log).toEqual(['open', 'next', 'record fr-1 sent', 'next', 'record fr-2 unknown']);
    expect(h.events.at(-1)).toEqual({ kind: 'ended', reason: 'lost' });
  });

  it('the SDK\'s own deadline is a doubt too: the host may have sent before the answer was lost', async () => {
    const h = harness([new Error('Host did not reply to "mail.outboxNext" within 60s')]);
    await h.run();
    expect(h.log).toEqual(['open', 'next', 'record fr-1 unknown']);
    expect(h.events.at(-1)).toEqual({ kind: 'ended', reason: 'lost' });
  });

  it.each([
    ['NO_BATCH'],
    ['NOT_APPROVED'],
    ['BUSY'],
    ['Unauthorized: This cartridge does not have the "mail:send" permission.'],
    ['Action mail.outboxNext is not supported or not permitted.'],
  ])('⛔ a named refusal of « the next one » (%s) writes NO doubt: nothing was leaving', async (said) => {
    const h = harness([{ done: false, id: 'fr-1', status: 'sent', remaining: 2 }, new Error(said)]);
    await h.run();
    // The window was closed between two messages: only what really left is in the book.
    expect(h.log).toEqual(['open', 'next', 'record fr-1 sent', 'next']);
    expect(h.events.at(-1)).toEqual({ kind: 'ended', reason: 'closed' });
  });

  it('a result the book cannot write is said as it is, and nothing more is asked of the host', async () => {
    const log: string[] = [];
    const events: SendEvent[] = [];
    await runSend(batch(), {
      open: async () => ({ batchId: 'b1' }),
      // Ends by itself after three calls: a runner that went on would show three « next », not hang the file.
      next: async () => { log.push('next'); return log.length > 3 ? { done: true, reason: 'done' } : { done: false, id: 'fr-1', status: 'sent', remaining: 2 }; },
      record: async () => { throw new Error('WRITE_FAILED'); },
    }, (e) => events.push(e));
    expect(log).toEqual(['next']);
    expect(events.slice(1)).toEqual([{ kind: 'unwritten', id: 'fr-1', status: 'sent', detail: 'WRITE_FAILED' }, { kind: 'ended', reason: 'unwritten' }]);
    // …and that record is kept out of the next batch for the session.
    expect(sendable([ready('a', 'contact@a.fr'), ready('b', 'contact@b.fr')], new Set(['a'])).map((m) => m.id)).toEqual(['b']);
  });

  it('names the host\'s refusals of a whole batch, the bridge\'s own sentences included', () => {
    expect(refusalKey('NOT_CONFIGURED')).toBe('NOT_CONFIGURED');
    expect(refusalKey('CANCELLED')).toBe('CANCELLED');
    expect(refusalKey('Unauthorized: This cartridge does not have the "mail:send" permission.')).toBe('UNAUTHORIZED');
    expect(refusalKey('Action mail.outboxOpen is not supported or not permitted.')).toBe('UNSUPPORTED');
    expect(refusalKey('No Mnemosyne host: "mail.outboxOpen" was invoked outside the shell (this page is not embedded in a host iframe).')).toBe('NO_HOST');
    expect(refusalKey('DUPLICATE_RECIPIENT')).toBe('other');
    // The host wants a click in the app's window before it opens its own, or reads the mailbox.
    expect(refusalKey('NOT_FROM_A_GESTURE')).toBe('NOT_FROM_A_GESTURE');
    expect(checkRefusalKey('NOT_FROM_A_GESTURE')).toBe('NOT_FROM_A_GESTURE');
  });

  describe('what holds a ready message back', () => {
    const ctx = { pipelines: STARTER_PIPELINES };
    const later = new Date(sentOn.getTime() + 60_000);

    it('⛔ a company already contacted another way is never in a batch: its stage on the board, an e-mail line in its history', () => {
      // The only path that existed before the campaign: « open in my mail », then the card moved or a line added by hand.
      const movedByHand = moveToStage(ready('old-1', 'contact@written.fr'), sales, 'contacted', sentOn);
      const answeredByHand = moveToStage(ready('old-2', 'contact@answered.fr'), sales, 'replied', sentOn);
      const noted = addActivity(ready('old-3', 'contact@noted.fr'), 'email', 'Premier message envoyé le 12/11', sentOn);
      // A call noted is not a first message written: that one still leaves.
      const called = addActivity(ready('new-1', 'contact@called.fr'), 'call', 'Standard, rappeler jeudi', sentOn);
      const list = [movedByHand, answeredByHand, noted, called];
      const plan = sendPlan(list, new Set(), ctx);
      expect(plan.messages.map((m) => m.to)).toEqual(['contact@called.fr']);
      expect([...plan.blocked]).toEqual([['old-1', 'contactedStage'], ['old-2', 'contactedStage'], ['old-3', 'contactedHistory']]);
      // Held back is not « ready »: the count does not promise what will not leave.
      expect(outreachStats(list, sentOn, plan.blocked)).toMatchObject({ ready: 1, sent: 0 });

      // The person's ways out: the card moved back, or « nothing was sent » on the history line.
      expect(sendBlocker(moveToStage(movedByHand, sales, 'spotted', later), ctx)).toBeUndefined();
      const cleared = clearContacted(noted, later);
      expect(sendBlocker(cleared, ctx)).toBeUndefined();
      expect(cleared.activities).toHaveLength(1);
      // …and a line written AFTER that holds it back again.
      expect(sendBlocker(addActivity(cleared, 'email', 'Envoyé depuis ma messagerie', new Date(later.getTime() + 1000)), ctx)).toBe('contactedHistory');
      expect(normalizeProspect(JSON.parse(JSON.stringify(cleared)))!.contactCleared).toBe(later.toISOString());
    });

    it('a « sent » the person takes back frees the record; a send the HOST confirmed is never taken back', () => {
      const said = markSent(ready('a', 'contact@a.fr'), sales, { channel: 'email', to: 'contact@a.fr' }, sentOn);
      expect(said.outreach!.byHost).toBeUndefined();
      const back = unmarkSent(said, sales, later);
      // Its history line stays, and no longer holds the message back.
      expect(back.activities).toHaveLength(1);
      expect(sendable([back], new Set(), ctx).map((m) => m.id)).toEqual(['a']);

      const byHost = markSent(ready('b', 'contact@b.fr'), sales, { channel: 'email', to: 'contact@b.fr', byHost: true }, sentOn);
      expect(byHost.outreach!.byHost).toBe(true);
      expect(normalizeProspect(JSON.parse(JSON.stringify(byHost)))!.outreach!.byHost).toBe(true);
      // ⛔ It left: taking it back would offer it to the next batch, and write to the company twice.
      expect(unmarkSent(byHost, sales, later)).toBe(byHost);
      // « Answered » is the person's word: that one goes back to « sent », and the send stays.
      const answered = markReplied(byHost, sales, later);
      expect(answered.stageId).toBe('replied');
      const again = unmarkSent(answered, sales, later);
      expect(again.outreach).toMatchObject({ state: 'sent', byHost: true, to: 'contact@b.fr' });
      expect(again.outreach!.repliedAt).toBeUndefined();
      expect(again.stageId).toBe('contacted');
      expect(sendable([again], new Set(), ctx)).toEqual([]);
      // « It did leave » after a doubt is the person's word about a send the host could not confirm.
      const doubt = markUnknown(ready('c', 'contact@c.fr'), { to: 'contact@c.fr' }, sentOn);
      expect(markSent(doubt, sales, { channel: 'email', byHost: true }, later).outreach!.byHost).toBeUndefined();
    });

    it('nobody is written to twice: an address a message left to (or may have) holds every other record that carries it', () => {
      const a = ready('a', 'contact@groupe.fr');
      const b = ready('b', 'Contact@Groupe.fr');
      // One click: ONE message, and the second record says why it waits.
      const first = sendPlan([a, b]);
      expect(first.messages.map((m) => m.id)).toEqual(['a']);
      expect([...first.blocked]).toEqual([['b', 'sameAddress']]);
      // The next click: the first one left, the second must not follow to the same address.
      const afterFirst = [markSent(a, sales, { channel: 'email', to: 'contact@groupe.fr', byHost: true }, sentOn), b];
      const second = sendPlan(afterFirst, new Set(), { written: writtenAddresses(afterFirst) });
      expect(second.messages).toEqual([]);
      expect([...second.blocked]).toEqual([['b', 'sameAddress']]);

      // The same holds for a doubt, a company that said no, and a result that could not be written down.
      const book = [
        markUnknown(ready('c', 'contact@c.fr'), { to: 'contact@c.fr' }, sentOn),
        setLifecycle(ready('d', 'Contact@D.fr'), 'doNotContact'),
        ready('e', 'contact@e.fr'),
        markSent(ready('f', 'contact@f.fr'), sales, { channel: 'call', to: '04 72 00 00 00' }, sentOn),
        ready('g', 'contact@g.fr'),
      ];
      expect([...writtenAddresses(book, new Set(['e']))].sort()).toEqual(['contact@c.fr', 'contact@d.fr', 'contact@e.fr']);
      const twins = ['c', 'd', 'e', 'g'].map((x) => ready(`${x}-twin`, `contact@${x}.fr`));
      expect(sendable(twins, new Set(), { written: writtenAddresses(book, new Set(['e'])) }).map((m) => m.id)).toEqual(['g-twin']);
    });

    it('a subject or a text past the host\'s ceiling is held back: the host would refuse the WHOLE batch for it', () => {
      const list = [
        ready('ok', 'contact@ok.fr'),
        ready('long-subject', 'contact@subject.fr', { draft: { ...draft, subject: 'x'.repeat(MAIL_SUBJECT_MAX + 1) } }),
        ready('long-body', 'contact@body.fr', { draft: { ...draft, body: 'y'.repeat(MAIL_TEXT_MAX + 1) } }),
        ready('edge', 'contact@edge.fr', { draft: { ...draft, subject: 'x'.repeat(MAIL_SUBJECT_MAX), body: 'y'.repeat(MAIL_TEXT_MAX) } }),
      ];
      const plan = sendPlan(list);
      expect(plan.messages.map((m) => m.id)).toEqual(['ok', 'edge']);
      expect([...plan.blocked]).toEqual([['long-subject', 'tooLong'], ['long-body', 'tooLong']]);
      expect([MAIL_SUBJECT_MAX, MAIL_TEXT_MAX]).toEqual([300, 20_000]);
    });

    it('a reason is given only where a message could leave: none for no message, no address, or something already said', () => {
      expect(sendBlocker(ready('a', 'not an address'), ctx)).toBe('badAddress');
      expect(sendBlocker(ready('b', 'not an address', { draft: undefined }), ctx)).toBeUndefined();
      expect(sendBlocker(fresh({ draft }), ctx)).toBeUndefined();
      expect(sendBlocker(markSent(ready('c', 'contact@c.fr'), sales, { channel: 'email' }, sentOn), ctx)).toBeUndefined();
      expect(sendBlocker(setLifecycle(moveToStage(ready('d', 'contact@d.fr'), sales, 'contacted'), 'doNotContact'), ctx)).toBeUndefined();
    });
  });

  it('a doubt keeps the record out of the next batch; « it left » makes it a sent one, « it did not » frees it', () => {
    const doubt = markUnknown(ready('a', 'contact@a.fr'), { to: 'contact@a.fr', subject: 'Bonjour' }, sentOn);
    expect(doubt.outreach).toEqual({ state: 'unknown', channel: 'email', to: 'contact@a.fr', subject: 'Bonjour', sentAt: sentOn.toISOString() });
    expect(doubt.stageId).toBe('spotted');
    expect(doubt.followUp).toBeUndefined();
    expect(sendable([doubt])).toEqual([]);
    expect(outreachStats([doubt])).toEqual({ ready: 0, sent: 0, replied: 0, due: 0 });
    const left = markSent(doubt, sales, { channel: 'email' }, sentOn);
    expect(left.outreach).toMatchObject({ state: 'sent', to: 'contact@a.fr', subject: 'Bonjour' });
    expect(left.stageId).toBe('contacted');
    expect(sendable([unmarkSent(doubt, sales)])).toHaveLength(1);
    // A second doubt never overwrites what is already said about a record.
    expect(markUnknown(left, {}, sentOn)).toBe(left);
  });
});

describe('what came back, read by the host (§18.2)', () => {
  const sentTo = (id: string, to: string, at = sentOn) => markSent(fresh({ id }), sales, { channel: 'email', to, subject: 'Bonjour' }, at);

  it('asks only about addresses a message left to by e-mail and nobody answered, the latest sends first', () => {
    const list = [
      sentTo('a', 'Contact@A.fr', new Date('2026-11-20T10:00:00Z')),
      sentTo('b', 'contact@b.fr', new Date('2026-11-24T10:00:00Z')),
      markReplied(sentTo('c', 'contact@c.fr'), sales),
      markSent(fresh({ id: 'd' }), sales, { channel: 'call', to: '04 72 00 00 00' }, sentOn),
      markUnknown(fresh({ id: 'e', email: 'contact@e.fr' }), { to: 'contact@e.fr' }, sentOn),
      setLifecycle(sentTo('f', 'contact@f.fr'), 'doNotContact'),
      sentTo('g', 'contact@a.fr', new Date('2026-11-21T10:00:00Z')),
    ];
    expect(awaiting(list)).toEqual(['contact@b.fr', 'contact@a.fr']);
    // A « sent » the person said about something typed by hand that is not an address: never asked,
    // or the host would refuse the whole check for it, every time.
    expect(awaiting([...list, sentTo('h', 'M. Dupont (standard)')])).toEqual(['contact@b.fr', 'contact@a.fr']);
    expect(awaiting(Array.from({ length: 40 }, (_, i) => sentTo(`p${i}`, `c${i}@x.fr`)))).toHaveLength(INBOUND_MAX_ADDRESSES);
  });

  it('with more addresses than one check names, each check asks about the FOLLOWING ones: the oldest get their turn', () => {
    const sent = Array.from({ length: 60 }, (_, i) => sentTo(`p${i}`, `contact@co${i}.fr`, new Date(Date.UTC(2026, 10, 1 + Math.floor(i / 3), 9, i % 60))));
    const first = awaiting(sent);
    expect(first).toHaveLength(25);
    expect(first).not.toContain('contact@co0.fr');
    // A message noted on the first 25 leaves them « sent »: without a round, the same 25 would be asked for ever.
    const noted = sent.map((p) => (first.includes(p.outreach!.to!) ? noteInbound(p, '2026-12-01T09:00:00.000Z') : p));
    expect(awaiting(noted)).toEqual(first);
    const second = awaiting(noted, new Set(first));
    expect(second).toHaveLength(25);
    expect(second.filter((a) => first.includes(a))).toEqual([]);
    const third = awaiting(noted, new Set([...first, ...second]));
    expect(third).toHaveLength(10);
    expect(third).toContain('contact@co0.fr');
    expect(awaiting(noted, new Set(), Infinity)).toHaveLength(60);
  });

  it('⛔ a message that arrived is NOTED, never turned into « answered »: no stage, no follow-up moves', () => {
    const sent = sentTo('a', 'contact@a.fr');
    const noted = noteInbound(sent, '2026-11-25T09:00:00.000Z');
    expect(noted.outreach).toMatchObject({ state: 'sent', inbound: { at: '2026-11-25T09:00:00.000Z' } });
    expect(noted.stageId).toBe('contacted');
    expect(noted.followUp).toEqual(sent.followUp);
    expect(inboundPending(noted)).toBe(true);
    expect(outreachStats([noted])).toEqual({ ready: 0, sent: 1, replied: 0, due: 0 });
  });

  it('« not an answer » quiets that message only: a later one asks again, an older one never comes back', () => {
    const noted = noteInbound(sentTo('a', 'contact@a.fr'), '2026-11-25T09:00:00.000Z');
    const quiet = dismissInbound(noted);
    expect(inboundPending(quiet)).toBe(false);
    // The same message seen again by the next check, or an older one: still quiet.
    expect(noteInbound(quiet, '2026-11-25T09:00:00.000Z')).toBe(quiet);
    expect(noteInbound(quiet, '2026-11-24T12:00:00.000Z')).toBe(quiet);
    const again = noteInbound(quiet, '2026-11-27T08:00:00.000Z');
    expect(inboundPending(again)).toBe(true);
    expect(again.outreach!.inbound).toEqual({ at: '2026-11-27T08:00:00.000Z', dismissedAt: '2026-11-25T09:00:00.000Z' });
  });

  it('nothing is noted on a record nothing was sent for, on a doubt, or with a time that is not one', () => {
    expect(noteInbound(fresh(), '2026-11-25T09:00:00.000Z')).toEqual(fresh());
    const doubt = markUnknown(fresh({ email: 'contact@a.fr' }), {}, sentOn);
    expect(noteInbound(doubt, '2026-11-25T09:00:00.000Z')).toBe(doubt);
    const sent = sentTo('a', 'contact@a.fr');
    expect(noteInbound(sent, 'yesterday')).toBe(sent);
  });

  it('the person says « answered »: the question goes with the state, and what arrived survives a reload', () => {
    const noted = noteInbound(sentTo('a', 'contact@a.fr'), '2026-11-25T09:00:00.000Z');
    const answered = markReplied(noted, sales, new Date('2026-11-25T10:00:00Z'));
    expect(inboundPending(answered)).toBe(false);
    expect(answered.stageId).toBe('replied');
    expect(normalizeProspect(JSON.parse(JSON.stringify(dismissInbound(noted))))!.outreach!.inbound).toEqual({ at: '2026-11-25T09:00:00.000Z', dismissedAt: '2026-11-25T09:00:00.000Z' });
  });

  it('names the host\'s refusals of a check', () => {
    expect(checkRefusalKey('TOO_SOON')).toBe('TOO_SOON');
    expect(checkRefusalKey('NOT_CONFIGURED')).toBe('NOT_CONFIGURED');
    expect(checkRefusalKey('Unauthorized: This cartridge does not have the "mail:inbound" permission.')).toBe('UNAUTHORIZED');
    expect(checkRefusalKey('AUTH_FAILED')).toBe('other');
  });
});

describe('the map\'s geometry', () => {
  const paris = { lat: 48.8566, lon: 2.3522 };
  const lyon = { lat: 45.764, lon: 4.8357 };

  it('measures Paris to Lyon at about 392 km', () => {
    expect(distanceKm(paris, lyon)).toBeGreaterThan(388);
    expect(distanceKm(paris, lyon)).toBeLessThan(396);
  });

  it('fits a frame in the canvas: its middle in the middle, north up, inside the padding', () => {
    const bounds = boundsOfRings([[2000, 45000, 5000, 45000, 5000, 49000, 2000, 49000]])!;
    expect(bounds).toEqual({ west: 2, east: 5, south: 45, north: 49 });
    const view = fitView(bounds, 800, 600, 20);
    expect(project(view, 3.5, 47)).toEqual({ x: 400, y: 300 });
    expect(project(view, 3.5, 49).y).toBeCloseTo(20, 5);
    expect(project(view, 2, 47).x).toBeGreaterThanOrEqual(20);
    expect(project(view, 5, 47).x).toBeLessThanOrEqual(780);
  });

  it('a km on the view is the same length north-south and east-west', () => {
    const view = fitView({ west: 4, east: 6, south: 45, north: 46 }, 800, 600);
    const a = project(view, 4.8357, 45.764);
    const north = project(view, 4.8357, 45.764 + 10 / 111.19);
    const east = project(view, 4.8357 + 10 / (111.19 * Math.cos((45.5 * Math.PI) / 180)), 45.764);
    expect(a.y - north.y).toBeCloseTo(10 * pixelsPerKm(view), 0);
    expect(east.x - a.x).toBeCloseTo(10 * pixelsPerKm(view), 0);
  });

  it('no outline, no frame', () => {
    expect(boundsOfRings([])).toBeNull();
  });
});
