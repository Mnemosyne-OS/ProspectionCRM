/**
 * The first contact and what came back (doc 198 §18). The app itself sends
 * nothing and reads no inbox. A message leaves either from the person's own
 * mail app (« sent » is then what the person SAYS), or through the host, which
 * shows it and sends it after the person's click in its own window (§18.2:
 * « sent » is then what the host answered). « Answered » is always said by
 * the person. Pure functions, the book writes.
 */
import { addActivity, moveToStage, siteUsable } from './prospect';
import type { Outreach, Pipeline, Prospect } from './types';

/** Days after which a contact with no answer is due for a follow-up. */
export const FOLLOW_UP_DAYS = 5;

const DAY_MS = 86_400_000;
const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * The address a first message would go to, when one is known: the one the
 * person typed, else a FUNCTION mailbox (contact@, info@) read on a site whose
 * pages carry the company's registry id. A person's own address (first.last@)
 * is never proposed on its own: the person picks it in the record.
 */
export function proposedEmail(p: Prospect): string | undefined {
  if (p.email) return p.email;
  // A probable site (it names the company, without its registry id) proposes nothing before the person confirms it.
  if (!siteUsable(p)) return undefined;
  return p.siteRead!.emails.find((e) => e.kind === 'generic' && !e.otherDomain)?.value;
}

/** The host's own rule for an address that may travel (its `cleanAddress`), kept identical here. */
const MAIL_ADDRESS_RE = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[^\s@<>()[\],;:"\\]+$/;

/**
 * An address as the host will accept it: trimmed, lower-cased, ONE address.
 * Undefined when it is not one. An address typed by hand is free text in the
 * record; the host refuses a WHOLE batch, or a whole check, for one that does
 * not read. So what is not an address never goes there, and its row says so.
 */
export function mailAddress(raw: string | undefined): string | undefined {
  const s = raw?.trim().toLowerCase();
  return s && s.length <= 254 && MAIL_ADDRESS_RE.test(s) ? s : undefined;
}

/** A message is ready, an address is given, and it is not one: it must be fixed before anything can leave. */
export function addressToFix(p: Prospect): string | undefined {
  if (p.lifecycle !== 'prospect' || p.outreach || !p.draft) return undefined;
  const given = proposedEmail(p)?.trim();
  return given && !mailAddress(given) ? given : undefined;
}

/** A number to call, when one is known: typed, else read on the verified site (not its legal page, often the web host's). */
export function proposedPhone(p: Prospect): string | undefined {
  if (p.phone) return p.phone;
  const fromSite = siteUsable(p) ? p.siteRead!.phones.find((x) => !x.legalPage)?.value : undefined;
  return fromSite ?? p.placesLookup?.found?.phone;
}

/** Moves to a stage of the pipeline when it has one by that id and the record is not already past it. */
function advance(p: Prospect, pipeline: Pipeline | undefined, stageId: string, now: Date): Prospect {
  if (!pipeline || pipeline.id !== p.pipelineId) return p;
  const target = pipeline.stages.findIndex((s) => s.id === stageId);
  const current = pipeline.stages.findIndex((s) => s.id === p.stageId);
  return target > current ? moveToStage(p, pipeline, stageId, now) : p;
}

/**
 * The person says the first message left (or the call was made): the state,
 * a line in the history, the « contacted » stage when the pipeline has one,
 * and a follow-up day when none was set. Refused for « do not contact ».
 */
export function markSent(
  p: Prospect, pipeline: Pipeline | undefined,
  sent: { channel: Outreach['channel']; to?: string; subject?: string; /** The host answered « sent » (§18.2). */ byHost?: true },
  now: Date = new Date(),
): Prospect {
  if (p.lifecycle === 'doNotContact') return p;
  // « It did leave » after a doubt: what was noted then (the address, the subject) is kept when nothing newer is given.
  // That is the person's word about a send the host could not confirm: never `byHost`.
  if (p.outreach?.state === 'unknown') {
    const { outreach: doubt, ...rest } = p;
    return markSent(rest as Prospect, pipeline, { channel: sent.channel, to: sent.to ?? doubt.to, subject: sent.subject ?? doubt.subject }, now);
  }
  const outreach: Outreach = {
    state: 'sent', channel: sent.channel, sentAt: now.toISOString(),
    ...(sent.to?.trim() ? { to: sent.to.trim() } : {}),
    ...(sent.subject?.trim() ? { subject: sent.subject.trim() } : {}),
    ...(sent.byHost ? { byHost: true as const } : {}),
  };
  let next = addActivity({ ...p, outreach }, sent.channel === 'call' ? 'call' : 'email', sent.subject?.trim() || sent.to?.trim() || sent.channel, now);
  next = advance(next, pipeline, 'contacted', now);
  // What « sent » changed by itself is noted, so taking it back undoes exactly that.
  if (next.stageId !== p.stageId) next = { ...next, outreach: { ...next.outreach!, fromStage: p.stageId } };
  if (!next.followUp) {
    const date = localDay(new Date(now.getTime() + FOLLOW_UP_DAYS * DAY_MS));
    next = { ...next, followUp: { date }, outreach: { ...next.outreach!, autoFollowUp: date } };
  }
  return next;
}

/**
 * The host could not say whether the message left (no answer in time from the
 * mail server). Nothing else moves: no stage, no follow-up. The record is out
 * of every later batch until the person says which it was.
 */
export function markUnknown(p: Prospect, sent: { to?: string; subject?: string }, now: Date = new Date()): Prospect {
  if (p.lifecycle === 'doNotContact' || p.outreach) return p;
  return {
    ...p,
    outreach: { state: 'unknown', channel: 'email', sentAt: now.toISOString(), ...(sent.to?.trim() ? { to: sent.to.trim() } : {}), ...(sent.subject?.trim() ? { subject: sent.subject.trim() } : {}) },
    updatedAt: now.toISOString(),
  };
}

/** The person says an answer came: the state, the « replied » stage when there is one, and no more follow-up. */
export function markReplied(p: Prospect, pipeline: Pipeline | undefined, now: Date = new Date()): Prospect {
  if (!p.outreach) return p;
  const next: Prospect = { ...p, outreach: { ...p.outreach, state: 'replied', repliedAt: now.toISOString() }, updatedAt: now.toISOString() };
  delete next.followUp;
  return advance(next, pipeline, 'replied', now);
}

/**
 * Takes back a « sent » said by mistake. The state goes, and so does what
 * « sent » changed by itself: the stage it moved the record to (when the
 * record is still there) and the follow-up day it set (when the person did
 * not change it or put it in the agenda). The history line stays, as what was
 * said then; `contactCleared` says it no longer holds a first message back.
 *
 * ⛔ A send the HOST confirmed is a fact, not a word: it is never taken back
 * (the record would be offered to the next batch, and written to twice). Only
 * « answered », which the person said, goes back to « sent ».
 */
export function unmarkSent(p: Prospect, pipeline: Pipeline | undefined, now: Date = new Date()): Prospect {
  const out = p.outreach;
  if (!out) return p;
  if (out.byHost) {
    if (out.state !== 'replied') return p;
    const sentAgain: Outreach = { ...out, state: 'sent' };
    delete sentAgain.repliedAt;
    const back: Prospect = { ...p, outreach: sentAgain, updatedAt: now.toISOString() };
    const hasContacted = pipeline?.id === p.pipelineId && pipeline.stages.some((s) => s.id === 'contacted');
    return p.stageId === 'replied' && hasContacted ? { ...back, stageId: 'contacted' } : back;
  }
  let next: Prospect = { ...p, contactCleared: now.toISOString(), updatedAt: now.toISOString() };
  delete next.outreach;
  const movedTo = out.state === 'replied' ? 'replied' : 'contacted';
  if (out.fromStage && pipeline?.id === p.pipelineId && p.stageId === movedTo && pipeline.stages.some((s) => s.id === out.fromStage)) {
    next = { ...next, stageId: out.fromStage };
  }
  if (out.autoFollowUp && next.followUp?.date === out.autoFollowUp && !next.followUp.inAgenda && !next.followUp.note) delete next.followUp;
  return next;
}

/** Whole days since the contact left. */
export function daysSinceSent(p: Prospect, now: Date = new Date()): number | undefined {
  if (!p.outreach) return undefined;
  const t = Date.parse(p.outreach.sentAt);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / DAY_MS)) : undefined;
}

/** Sent, no answer said, and the follow-up delay is over. */
export function dueForFollowUp(p: Prospect, now: Date = new Date()): boolean {
  if (p.lifecycle === 'doNotContact' || p.outreach?.state !== 'sent') return false;
  const days = daysSinceSent(p, now);
  return days !== undefined && days >= FOLLOW_UP_DAYS;
}

// ── Sending through the host (doc 198 §18.2) ──────────────────────────────
// The app never sends. It hands the host a batch; the host shows every message
// in its own dialog and the person approves there. Then one message per round
// trip: each result is WRITTEN in the book before the next one is asked for,
// so a window closed halfway leaves at most one message without a trace here.

/** One message of a batch: one recipient, the draft as the person left it. */
export interface OutgoingMessage {
  /** The record's id. */
  id: string;
  to: string;
  subject: string;
  text: string;
  /** The company's name: shown in the host's dialog, never sent. */
  label: string;
}

/** Messages one batch may carry, the host's own ceiling. */
export const SEND_BATCH_MAX = 25;
/** The host's own ceilings for one message (its `normalizeBatch`), kept identical here. */
export const MAIL_SUBJECT_MAX = 300;
export const MAIL_TEXT_MAX = 20_000;

/**
 * Why a record with a message ready and an address is held back from a batch:
 *  - `badAddress`: what is given as an address is not one;
 *  - `tooLong`: the subject or the text passes the host's ceiling (the host
 *    would refuse the WHOLE batch for it);
 *  - `contactedStage`: the board already has it at « contacted » or further;
 *  - `contactedHistory`: its history has an e-mail line the person wrote;
 *  - `sameAddress`: a message already left to that address (or may have) for
 *    another record, or an earlier record of this batch carries it.
 */
export const SEND_BLOCKERS = ['badAddress', 'tooLong', 'contactedStage', 'contactedHistory', 'sameAddress'] as const;
export type SendBlocker = typeof SEND_BLOCKERS[number];

/** What a batch is checked against, read on the WHOLE book. */
export interface SendContext {
  /** The book's pipelines: where « contacted » sits on each. */
  pipelines?: readonly Pipeline[];
  /** Addresses nothing more may leave to (`writtenAddresses`). */
  written?: ReadonlySet<string>;
}

/**
 * Addresses nothing more may leave to on its own: one a message left to, or
 * may have (sent, answered, in doubt), one of a « do not contact » record, and
 * one of a record whose result could not be written down this session.
 */
export function writtenAddresses(all: Iterable<Prospect>, unwritten: ReadonlySet<string> = new Set()): Set<string> {
  const out = new Set<string>();
  const add = (raw: string | undefined) => { const a = mailAddress(raw); if (a) out.add(a); };
  for (const p of all) {
    if (p.outreach?.channel === 'email') add(p.outreach.to);
    if (p.lifecycle === 'doNotContact' || unwritten.has(p.id)) add(proposedEmail(p));
  }
  return out;
}

/**
 * Why this record is held back, when it is. Undefined for a record that can
 * leave, and for one that is not a candidate at all (no message, no address,
 * something already said about it).
 *
 * 🪤 Before the campaign, the only way to write was the record's « open in my
 * mail », then the card moved on the board or a line added to the history:
 * nothing of that sets `outreach`. Reading `outreach` alone would write a
 * second first message to those companies.
 */
export function sendBlocker(p: Prospect, ctx: SendContext = {}): SendBlocker | undefined {
  if (p.lifecycle !== 'prospect' || p.outreach || !p.draft) return undefined;
  const given = proposedEmail(p)?.trim();
  if (!given) return undefined;
  const to = mailAddress(given);
  if (!to) return 'badAddress';
  if (p.draft.subject.length > MAIL_SUBJECT_MAX || p.draft.body.length > MAIL_TEXT_MAX) return 'tooLong';
  const pipeline = ctx.pipelines?.find((x) => x.id === p.pipelineId);
  const contacted = pipeline ? pipeline.stages.findIndex((s) => s.id === 'contacted') : -1;
  if (pipeline && contacted >= 0 && pipeline.stages.findIndex((s) => s.id === p.stageId) >= contacted) return 'contactedStage';
  const cleared = p.contactCleared ?? '';
  if (p.activities.some((a) => a.kind === 'email' && a.at > cleared)) return 'contactedHistory';
  if (ctx.written?.has(to)) return 'sameAddress';
  return undefined;
}

/** The person says nothing left to this company: its history no longer holds a first message back. */
export function clearContacted(p: Prospect, now: Date = new Date()): Prospect {
  return { ...p, contactCleared: now.toISOString(), updatedAt: now.toISOString() };
}

/**
 * What can leave now, and what is held back with its reason. Prospects with a
 * message, an address, and nothing said or done yet. A record in doubt, sent,
 * answered or « do not contact » is never in a batch; two records sharing one
 * address give ONE message (the host would refuse the batch, and nobody is
 * written to twice by one click).
 */
export function sendPlan(
  prospects: Iterable<Prospect>, except: ReadonlySet<string> = new Set(), ctx: SendContext = {},
): { messages: OutgoingMessage[]; blocked: Map<string, SendBlocker> } {
  const messages: OutgoingMessage[] = [];
  const blocked = new Map<string, SendBlocker>();
  const seen = new Set<string>();
  for (const p of prospects) {
    // `except`: records whose message left but could not be written down this session.
    if (p.lifecycle !== 'prospect' || p.outreach || !p.draft || except.has(p.id)) continue;
    const blocker = sendBlocker(p, ctx);
    if (blocker) { blocked.set(p.id, blocker); continue; }
    // What is not an address stays out: one of them would have the host refuse the whole batch.
    const to = mailAddress(proposedEmail(p));
    if (!to) continue;
    if (seen.has(to)) { blocked.set(p.id, 'sameAddress'); continue; }
    seen.add(to);
    if (messages.length < SEND_BATCH_MAX) messages.push({ id: p.id, to, subject: p.draft.subject, text: p.draft.body, label: p.company.name });
  }
  return { messages, blocked };
}

/** The messages of the next batch (`sendPlan`), 25 at most. */
export function sendable(prospects: Iterable<Prospect>, except: ReadonlySet<string> = new Set(), ctx: SendContext = {}): OutgoingMessage[] {
  return sendPlan(prospects, except, ctx).messages;
}

/** What the host answers to « the next one ». */
export type SendNext =
  | { done: false; id: string; status: 'sent' | 'refused' | 'failed' | 'unknown'; error?: string; remaining: number }
  | { done: true; reason: 'done' | 'stopped' | 'unknown' | 'cancelled' };

export interface SendDeps {
  /** Hands the batch to the host; resolves once the person approved it, rejects with a code otherwise. */
  open(messages: OutgoingMessage[]): Promise<{ batchId: string }>;
  next(batchId: string): Promise<SendNext>;
  /** Writes a result in the book. Awaited before the next message is asked for. */
  record(message: OutgoingMessage, status: 'sent' | 'unknown'): Promise<void>;
}

export type SendEvent =
  /** The host refused the batch, or the person did: nothing left. `code` is the host's word. */
  | { kind: 'refused'; code: string }
  | { kind: 'approved'; count: number }
  | { kind: 'result'; id: string; status: 'sent' | 'refused' | 'failed' | 'unknown'; error?: string }
  /** The host answered, but the book could not be written: the message left (or may have) and has no trace here. */
  | { kind: 'unwritten'; id: string; status: 'sent' | 'unknown'; detail: string }
  /**
   * `lost`: the host stopped answering while a message was in flight; that one is recorded as a doubt.
   * `closed`: the host's window was closed between two messages; nothing was in flight.
   * `unwritten`: a result could not be written in the book; nothing more is asked for.
   */
  | { kind: 'ended'; reason: 'done' | 'stopped' | 'unknown' | 'cancelled' | 'lost' | 'closed' | 'unwritten' };

/**
 * The host's refusals of « the next one » that say NOTHING was in flight: the
 * batch is gone (its window was closed), not approved, or the call is not
 * allowed. Anything else (a deadline, an error with no name) may hide a
 * message that left, and is a doubt.
 */
const NOTHING_IN_FLIGHT = /^(NO_BATCH|NOT_APPROVED|BUSY)$|^Unauthorized\b|is not supported or not permitted|^No Mnemosyne host/;

/**
 * The host's refusal of a whole batch, as the key of its sentence. The bridge
 * passes a handler's code as is; its own refusals are sentences (a permission
 * not granted, an action an older Mnemosyne does not have).
 */
export function refusalKey(code: string): 'NOT_CONFIGURED' | 'CANCELLED' | 'BUSY' | 'NO_HOST' | 'NOT_FROM_A_GESTURE' | 'UNAUTHORIZED' | 'UNSUPPORTED' | 'other' {
  const c = code.trim();
  if (c === 'NOT_CONFIGURED' || c === 'CANCELLED' || c === 'BUSY' || c === 'NO_HOST' || c === 'NOT_FROM_A_GESTURE') return c;
  if (/^Unauthorized\b/.test(c)) return 'UNAUTHORIZED';
  if (/is not supported or not permitted/.test(c)) return 'UNSUPPORTED';
  if (/^No Mnemosyne host/.test(c)) return 'NO_HOST';
  return 'other';
}

/**
 * Runs one batch. A message the host says it sent is recorded as sent; one
 * with no answer in time, or in flight when the host stopped answering, is
 * recorded as a doubt. A refused or failed message did not leave: nothing is
 * written, it stays ready, and the reason is said.
 */
export async function runSend(messages: OutgoingMessage[], d: SendDeps, emit: (e: SendEvent) => void): Promise<void> {
  if (!messages.length) return;
  let batchId: string;
  try {
    batchId = (await d.open(messages)).batchId;
  } catch (err) {
    emit({ kind: 'refused', code: err instanceof Error ? err.message : String(err) });
    return;
  }
  emit({ kind: 'approved', count: messages.length });
  const byId = new Map(messages.map((m) => [m.id, m]));
  const settled = new Set<string>();
  for (;;) {
    let r: SendNext;
    try {
      r = await d.next(batchId);
    } catch (err) {
      const said = err instanceof Error ? err.message : String(err);
      // A named refusal: the host says nothing was leaving (its window was closed between two
      // messages). Writing a doubt here would put a false « may have gone » in the book.
      if (NOTHING_IN_FLIGHT.test(said.trim())) { emit({ kind: 'ended', reason: 'closed' }); return; }
      console.error('[prospection-crm] the host stopped answering during a send:', err);
      // The messages leave in order: the first one with no result is the one that was in flight.
      const inFlight = messages.find((m) => !settled.has(m.id));
      if (inFlight && !(await written(inFlight, 'unknown'))) return;
      if (inFlight) emit({ kind: 'result', id: inFlight.id, status: 'unknown' });
      emit({ kind: 'ended', reason: 'lost' });
      return;
    }
    if (r.done) { emit({ kind: 'ended', reason: r.reason }); return; }
    settled.add(r.id);
    const message = byId.get(r.id);
    if (message && (r.status === 'sent' || r.status === 'unknown') && !(await written(message, r.status))) return;
    emit({ kind: 'result', id: r.id, status: r.status, ...(r.error ? { error: r.error } : {}) });
  }

  /** Writes a result; when the book refuses it, says so and ends the batch: nothing more is asked of the host. */
  async function written(message: OutgoingMessage, status: 'sent' | 'unknown'): Promise<boolean> {
    try {
      await d.record(message, status);
      return true;
    } catch (err) {
      console.error(`[prospection-crm] ${message.id} ${status}, but not written in the book:`, err);
      emit({ kind: 'unwritten', id: message.id, status, detail: err instanceof Error ? err.message : String(err) });
      emit({ kind: 'ended', reason: 'unwritten' });
      return false;
    }
  }
}

// ── What came back, read by the host (doc 198 §18.2) ──────────────────────
// The app asks the host ONE thing: « did one of these addresses write since
// you wrote to it for me? ». The host answers an address and a time, only for
// addresses the person approved in its sending window. Nothing here turns
// that into « answered »: an automatic reply looks the same. The person says.

/** Addresses one check may name, the host's own ceiling. */
export const INBOUND_MAX_ADDRESSES = 25;

/** What the host answers to the question. `unknown`: addresses it never sent to for this app, so it did not look. */
export interface InboundAnswer {
  checked: number;
  unknown: number;
  received: { address: string; at: string }[];
}

/** The mail door of the host, as the campaign uses it. */
export interface MailDoor extends Pick<SendDeps, 'open' | 'next'> {
  inbound(addresses: string[]): Promise<InboundAnswer>;
}

/**
 * The addresses still waited on: a message left by e-mail, no answer said. The
 * most recent sends first, `max` at most (one check's ceiling by default).
 * `skip`: the addresses a round of checks already looked at, so the next click
 * asks about the FOLLOWING ones: with more than 25 waited on, the oldest get
 * their turn instead of the same 25 being asked again.
 */
export function awaiting(prospects: Iterable<Prospect>, skip: ReadonlySet<string> = new Set(), max: number = INBOUND_MAX_ADDRESSES): string[] {
  const list = [...prospects]
    // An address that does not read (typed by hand, sent from the person's own mail) is left out:
    // the host would refuse the whole check for it.
    .filter((p) => p.lifecycle !== 'doNotContact' && p.outreach?.state === 'sent' && p.outreach.channel === 'email' && !!mailAddress(p.outreach.to))
    .sort((a, b) => b.outreach!.sentAt.localeCompare(a.outreach!.sentAt));
  return [...new Set(list.map((p) => mailAddress(p.outreach!.to)!))].filter((a) => !skip.has(a)).slice(0, max);
}

/** Notes that a message from the address arrived at `at`. Never moves a stage, never touches the follow-up. */
export function noteInbound(p: Prospect, at: string, now: Date = new Date()): Prospect {
  if (p.outreach?.state !== 'sent' || !Number.isFinite(Date.parse(at))) return p;
  const known = p.outreach.inbound;
  if (known && known.at >= at) return p;
  return { ...p, outreach: { ...p.outreach, inbound: { at, ...(known?.dismissedAt ? { dismissedAt: known.dismissedAt } : {}) } }, updatedAt: now.toISOString() };
}

/** A message arrived and the person has not said what it is. */
export function inboundPending(p: Prospect): boolean {
  const inbound = p.outreach?.state === 'sent' ? p.outreach.inbound : undefined;
  return !!inbound && (!inbound.dismissedAt || inbound.at > inbound.dismissedAt);
}

/** The person says that message is not an answer (an automatic reply). A later one asks again. */
export function dismissInbound(p: Prospect, now: Date = new Date()): Prospect {
  const inbound = p.outreach?.inbound;
  if (!p.outreach || !inbound) return p;
  return { ...p, outreach: { ...p.outreach, inbound: { at: inbound.at, dismissedAt: inbound.at } }, updatedAt: now.toISOString() };
}

/** The host's refusal of a check, as the key of its sentence. */
export function checkRefusalKey(code: string): 'NOT_CONFIGURED' | 'BUSY' | 'TOO_SOON' | 'NO_HOST' | 'NOT_FROM_A_GESTURE' | 'UNAUTHORIZED' | 'UNSUPPORTED' | 'other' {
  if (code.trim() === 'TOO_SOON') return 'TOO_SOON';
  const key = refusalKey(code);
  return key === 'CANCELLED' ? 'other' : key;
}

export interface OutreachStats {
  /** A message is ready and nothing left yet. */
  ready: number;
  sent: number;
  replied: number;
  due: number;
}

export function outreachStats(prospects: Iterable<Prospect>, now: Date = new Date(), held?: { has(id: string): boolean }): OutreachStats {
  const s: OutreachStats = { ready: 0, sent: 0, replied: 0, due: 0 };
  for (const p of prospects) {
    if (p.lifecycle === 'doNotContact') continue;
    // A message held back from a batch (`sendPlan`) is not counted as ready: its row says why.
    if (!p.outreach) { if ((p.draft || p.callScript) && !held?.has(p.id)) s.ready++; continue; }
    if (p.outreach.state === 'replied') s.replied++;
    // A doubt is neither ready nor sent: its row says it, no count claims it.
    else if (p.outreach.state === 'sent') { s.sent++; if (dueForFollowUp(p, now)) s.due++; }
  }
  return s;
}
