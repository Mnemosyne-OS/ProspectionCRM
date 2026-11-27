/**
 * The note and the outbox of a campaign (doc 198 §18).
 *
 * The note shows, for one company, the first message and what to say on the
 * phone, both written by the model from the registry's facts and both the
 * person's to change. The outbox lists the companies kept, where each one
 * stands, and counts what left and what came back.
 *
 * ⛔ This screen sends nothing and reads no inbox. « Send N messages » hands
 * them to the HOST, which shows every one in its own window and sends only
 * after the person's click there (doc 198 §18.2); « open in my mail » hands
 * one to the person's own mail app. « Check for answers » asks the host
 * whether an address it wrote to sent a message since: the host answers an
 * address and a time, shown as « message received ». « Answered » is always
 * what the person says.
 */
import { useEffect, useState } from 'react';
import { Copy, FileText, Mail, Phone } from 'lucide-react';
import type { CostTally } from '../../model/callCost';
import type { Prospect } from '../../model/types';
import {
  addressToFix, checkRefusalKey, daysSinceSent, dueForFollowUp, inboundPending, INBOUND_MAX_ADDRESSES, mailAddress, proposedEmail, proposedPhone, refusalKey,
  type OutreachStats, type SendBlocker,
} from '../../model/outreach';
import { mailtoLink } from '../../model/qualify';
import { openExternal } from '../../data/host';
import { useI18n } from '../../i18n';
import { formatDate } from '../labels';
import { CostNote } from './CostNote';
import { ProbableSite } from '../ProbableSite';
import { confirmSite, rejectSite } from '../../model/prospect';

type Change = (p: Prospect) => Prospect;

interface NoteProps {
  prospect: Prospect;
  /** What is being written for this company right now, if anything. */
  working?: 'site' | 'draft' | 'script' | null;
  update(id: string, change: Change): Promise<void>;
  onSent(id: string, sent: { channel: 'email' | 'call'; to?: string; subject?: string }): Promise<void>;
  onReplied(id: string): Promise<void>;
  onUnsend(id: string): Promise<void>;
  /** The person says the message that arrived is not an answer (an automatic reply). */
  onDismissInbound(id: string): Promise<void>;
  /** Why this company's message is held back from a batch handed to the host, when it is. */
  blocker?: SendBlocker;
  /** The person says nothing left to this company: its history no longer holds the message back. */
  onNothingLeft(id: string): Promise<void>;
  /** Writes what is missing for this one company; undefined when the model cannot be asked. */
  onWrite?: (id: string) => void;
  onOpenRecord(id: string): void;
}

/** A field that keeps what is typed and writes it when the person leaves it. */
function Kept({ value, onKeep, label, rows }: { value: string; onKeep(v: string): void; label: string; rows?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const keep = () => { if (text !== value) onKeep(text); };
  return rows
    ? <textarea value={text} rows={rows} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={keep} />
    : <input value={text} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={keep} />;
}

/** One company's first message and call notes, as a note the person edits. */
export function NoteWidget({ prospect: p, working, update, onSent, onReplied, onUnsend, onDismissInbound, blocker, onNothingLeft, onWrite, onOpenRecord }: NoteProps) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<'mail' | 'phone'>('mail');
  const [said, setSaid] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const to = proposedEmail(p);
  const phone = proposedPhone(p);
  const fromSite = !p.email && !!to;

  useEffect(() => setSaid(null), [p.id, tab]);

  const guard = (work: Promise<void>) => work.catch((err) => {
    console.error('[prospection-crm] note change failed:', err);
    setSaid({ kind: 'error', text: t('note.saveFailed', { detail: err instanceof Error ? err.message : String(err) }) });
  });

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setSaid({ kind: 'ok', text: t('qualify.copied') });
    } catch (err) {
      console.warn('[prospection-crm] clipboard refused:', err);
      setSaid({ kind: 'error', text: t('qualify.copyRefused') });
    }
  }

  async function openMail() {
    if (!p.draft) return;
    try {
      await openExternal(mailtoLink(to, p.draft.subject, p.draft.body));
    } catch (err) {
      console.error('[prospection-crm] mail app not opened:', err);
      setSaid({ kind: 'error', text: t('link.refused') });
    }
  }

  const out = p.outreach;
  return (
    <div className="note">
      <div className="note-head">
        <strong>{p.company.name}</strong>
        <div className="segmented" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'mail'} className={tab === 'mail' ? 'chosen' : ''} title={t('note.mail')} aria-label={t('note.mail')} onClick={() => setTab('mail')}><Mail aria-hidden="true" /></button>
          <button type="button" role="tab" aria-selected={tab === 'phone'} className={tab === 'phone' ? 'chosen' : ''} title={t('note.phone')} aria-label={t('note.phone')} onClick={() => setTab('phone')}><Phone aria-hidden="true" /></button>
        </div>
        <button type="button" className="icon-btn" title={t('note.record')} aria-label={t('note.record')} onClick={() => onOpenRecord(p.id)}><FileText aria-hidden="true" /></button>
      </div>

      {/* A site that names the company without proving it: shown, and used only once the person says it is theirs. */}
      <ProbableSite prospect={p} onConfirm={() => void guard(update(p.id, (x) => confirmSite(x)))} onReject={() => void guard(update(p.id, (x) => rejectSite(x)))} />

      {out && (
        <p className={`state ${out.state === 'replied' ? 'ok' : out.state === 'unknown' ? 'warn' : ''}`} role="status">
          {out.state === 'replied'
            ? t('note.repliedOn', { date: formatDate(lang, out.repliedAt ?? out.sentAt) })
            : out.state === 'unknown'
              ? t('note.unknownOn', { date: formatDate(lang, out.sentAt), to: out.to ?? '' })
              : t(out.channel === 'call' ? 'note.calledOn' : 'note.sentOn', { date: formatDate(lang, out.sentAt), to: out.to ?? '' })}
        </p>
      )}

      {tab === 'mail' && (
        p.draft ? (
          <div className="note-paper">
            <label className="note-line"><span className="lab">{t('note.to')}</span>
              <Kept value={to ?? ''} label={t('note.to')} onKeep={(v) => void guard(update(p.id, (x) => { const next = { ...x }; if (v.trim()) next.email = v.trim(); else delete next.email; return next; }))} />
            </label>
            {fromSite && p.siteRead?.verified && <span className="lab">{t('note.fromSite')}</span>}
            {fromSite && !p.siteRead?.verified && <span className="lab">{t('note.fromConfirmedSite')}</span>}
            {!to && <span className="state warn">{t('note.noAddress')}</span>}
            {to && !mailAddress(to) && <span className="state warn" role="alert">{t('note.badAddress')}</span>}
            <label className="note-line"><span className="lab">{t('qualify.subject')}</span>
              <Kept value={p.draft.subject} label={t('qualify.subject')} onKeep={(v) => v.trim() && void guard(update(p.id, (x) => (x.draft ? { ...x, draft: { ...x.draft, subject: v.trim() } } : x)))} />
            </label>
            <Kept value={p.draft.body} rows={9} label={t('qualify.body')} onKeep={(v) => v.trim() && void guard(update(p.id, (x) => (x.draft ? { ...x, draft: { ...x.draft, body: v } } : x)))} />
            {/* Held back from a batch: the reason, and the person's way out when there is one here. */}
            {blocker && blocker !== 'badAddress' && <span className="state warn" role="status">{t(`note.blocked.${blocker}`)}</span>}
            {blocker === 'contactedHistory' && <div className="code-entry"><button type="button" onClick={() => void guard(onNothingLeft(p.id))}>{t('note.nothingLeft')}</button></div>}
            <div className="code-entry">
              <button type="button" className="icon-btn" title={t('qualify.copy')} aria-label={t('qualify.copy')} onClick={() => void copy(`${p.draft!.subject}\n\n${p.draft!.body}`)}><Copy aria-hidden="true" /></button>
              <button type="button" className={out ? '' : 'primary'} onClick={() => void openMail()}>{t('qualify.openMail')}</button>
              {!out && <button type="button" onClick={() => void guard(onSent(p.id, { channel: 'email', to, subject: p.draft!.subject }))}>{t('note.markSent')}</button>}
            </div>
          </div>
        ) : (
          <div className="note-empty">
            <span className="state" role="status">{working === 'draft' || working === 'site' ? t(`note.working.${working}`) : t('note.noDraft')}</span>
            {onWrite && !working && <button type="button" className="primary" onClick={() => onWrite(p.id)}>{t('note.write')}</button>}
          </div>
        )
      )}

      {tab === 'phone' && (
        <div className="note-paper">
          <div className="code-entry">
            {phone
              ? <><strong className="mono">{phone}</strong><button type="button" className="icon-btn" title={t('qualify.copy')} aria-label={t('qualify.copy')} onClick={() => void copy(phone)}><Copy aria-hidden="true" /></button></>
              : <span className="state warn">{t('note.noPhone')}</span>}
          </div>
          {p.callScript ? (
            <>
              <span className="lab">{t('note.opening')}</span>
              <Kept value={p.callScript.opening} rows={2} label={t('note.opening')} onKeep={(v) => v.trim() && void guard(update(p.id, (x) => (x.callScript ? { ...x, callScript: { ...x.callScript, opening: v.trim() } } : x)))} />
              <span className="lab">{t('note.points')}</span>
              <Kept value={p.callScript.points.join('\n')} rows={4} label={t('note.points')}
                onKeep={(v) => { const points = v.split('\n').map((l) => l.trim()).filter(Boolean); if (points.length) void guard(update(p.id, (x) => (x.callScript ? { ...x, callScript: { ...x.callScript, points } } : x))); }} />
              {p.callScript.objections.length > 0 && (
                <>
                  <span className="lab">{t('note.objections')}</span>
                  <dl className="objections">
                    {p.callScript.objections.map((o, i) => <div key={i}><dt>{o.objection}</dt><dd>{o.reply}</dd></div>)}
                  </dl>
                </>
              )}
              <span className="lab">{t('note.close')}</span>
              <Kept value={p.callScript.close} rows={2} label={t('note.close')} onKeep={(v) => v.trim() && void guard(update(p.id, (x) => (x.callScript ? { ...x, callScript: { ...x.callScript, close: v.trim() } } : x)))} />
              {!out && <div className="code-entry"><button type="button" onClick={() => void guard(onSent(p.id, { channel: 'call', to: phone }))}>{t('note.markCalled')}</button></div>}
            </>
          ) : (
            <div className="note-empty">
              <span className="state" role="status">{working === 'script' ? t('note.working.script') : t('note.noScript')}</span>
              {onWrite && !working && <button type="button" className="primary" onClick={() => onWrite(p.id)}>{t('note.write')}</button>}
            </div>
          )}
        </div>
      )}

      {/* A message came from the address. It may be an automatic reply: the person says which. */}
      {out?.inbound && inboundPending(p) && (
        <p className="state ok" role="status">{t('note.inboundOn', { date: formatDate(lang, out.inbound.at), to: out.to ?? '' })}</p>
      )}
      {out && (
        <div className="code-entry">
          {out.state === 'sent' && <button type="button" className="primary" onClick={() => void guard(onReplied(p.id))}>{t('note.markReplied')}</button>}
          {inboundPending(p) && <button type="button" onClick={() => void guard(onDismissInbound(p.id))}>{t('note.notAnAnswer')}</button>}
          {/* A doubt: only the person, after a look at their sent mail, says which it was. */}
          {out.state === 'unknown' && <button type="button" className="primary" onClick={() => void guard(onSent(p.id, { channel: 'email' }))}>{t('note.markSent')}</button>}
          {/* A send the host confirmed is a fact: only « answered », the person's word, is taken back. */}
          {out.byHost
            ? out.state === 'replied' && <button type="button" className="link" onClick={() => void guard(onUnsend(p.id))}>{t('note.unreply')}</button>
            : <button type="button" className="link" onClick={() => void guard(onUnsend(p.id))}>{t('note.unsend')}</button>}
        </div>
      )}
      {said && <p className={`state ${said.kind}`} role={said.kind === 'error' ? 'alert' : 'status'}>{said.text}</p>}
    </div>
  );
}

export interface PrepareState {
  running: boolean;
  activeId: string | null;
  step: 'site' | 'draft' | 'script' | null;
  errors: { name: string; step: string; detail: string }[];
  done?: { drafts: number; scripts: number; sites: number };
  stopped?: boolean;
}

interface OutboxProps {
  rows: Prospect[];
  stats: OutreachStats;
  focusId: string | null;
  onFocus(id: string): void;
  prepare: PrepareState;
  /** Companies still missing a message or call notes. */
  toWrite: number;
  writeCost: { calls: number; tokens: number; siteReadsMax: number };
  /** What the calls of the last writing run really cost, as far as the host said (§18.8). */
  spent: CostTally;
  /** Why nothing can be written (no offer, outside the shell); undefined when it can. */
  writeBlocker?: string;
  onPrepare(): void;
  onStopPrepare(): void;
  /** The next message ready to leave, opened in the person's mail app. */
  onOpenNext?: () => void;
  /** The host refused to open the mail app on the last « open the next one ». */
  openRefused?: boolean;
  /** Messages that can leave now: a draft, an address, nothing sent yet. */
  toSend: number;
  /** Records with a message and an address that are held back from a batch, with the reason. */
  blocked?: ReadonlyMap<string, SendBlocker>;
  send: SendState;
  /** Hands the batch to the host; undefined outside the shell. */
  onSend?: () => void;
  /** Addresses a message left to by e-mail and that nobody answered yet. */
  toCheck: number;
  /** With more addresses than one check names: those this round has not asked about yet. */
  checkLeft?: number;
  check: CheckState;
  /** Asks the host whether one of them wrote since; undefined outside the shell. */
  onCheck?: () => void;
}

/** Where the last question to the host about answers stands (doc 198 §18.2). */
export interface CheckState {
  phase: 'idle' | 'checking' | 'done';
  /** Companies a message arrived from, newly noted by this check. */
  found: number;
  /** Addresses the host looked at. */
  checked: number;
  /** Addresses it did not look at: it never sent to them for this app (a message sent from the person's own mail app). */
  unknown: number;
  /** The host's refusal, as it worded it. */
  refused?: string;
  /** The mailbox was read, and the book could not note a message that arrived. */
  unwritten?: string;
}

/** Where a batch handed to the host stands (doc 198 §18.2). */
export interface SendState {
  /** `asking`: the host's dialog is open and the person has not answered yet. */
  phase: 'idle' | 'asking' | 'sending' | 'ended';
  count: number;
  done: number;
  /** The host's or the person's refusal of the whole batch. */
  refused?: string;
  ended?: 'done' | 'stopped' | 'unknown' | 'cancelled' | 'lost' | 'closed' | 'unwritten';
  /** Messages that did not leave, with the mail server's reason. */
  failures: { name: string; detail: string }[];
  /** Messages that left (or may have) and that the book could not write down. */
  unwritten: { name: string; detail: string }[];
}

type RowState = 'toWrite' | 'ready' | 'held' | 'sent' | 'due' | 'replied' | 'unknown' | 'inbound' | 'closed';

function rowState(p: Prospect, now: Date, held: boolean): RowState {
  if (p.lifecycle === 'doNotContact') return 'closed';
  // A message is ready and will not leave in a batch: never shown as « ready ».
  if (held) return 'held';
  if (p.outreach?.state === 'replied') return 'replied';
  if (p.outreach?.state === 'unknown') return 'unknown';
  // A message arrived from the address: said as such, never as an answer.
  if (inboundPending(p)) return 'inbound';
  if (p.outreach) return dueForFollowUp(p, now) ? 'due' : 'sent';
  return p.draft || p.callScript ? 'ready' : 'toWrite';
}

/** The companies kept, where each one stands, and the four counts of the campaign. */
export function OutboxWidget({
  rows, stats, focusId, onFocus, prepare, toWrite, writeCost, spent, writeBlocker, onPrepare, onStopPrepare, onOpenNext, openRefused, toSend, blocked, send, onSend,
  toCheck, checkLeft, check, onCheck,
}: OutboxProps) {
  const { t, tc } = useI18n();
  const now = new Date();
  const sending = send.phase === 'asking' || send.phase === 'sending';
  // The three action rows. Only the one the person is at stays in view with the counts (§18.6):
  // writing while companies wait for their message, sending once they are written. All three
  // kept in view took 264 px of a 453 px panel, and three rows were left to read (measured).
  const writing = prepare.running || toWrite > 0;
  const writeRow = writing && (
    <div className="code-entry">
      {prepare.running
        ? <><span className="state" role="status">{prepare.step ? t(`note.working.${prepare.step}`) : t('outbox.preparing')}</span><button type="button" onClick={onStopPrepare}>{t('site.stop')}</button></>
        : toWrite > 0 && <button type="button" className="primary" disabled={!!writeBlocker} onClick={onPrepare}>{tc('outbox.write', toWrite)}</button>}
      {!prepare.running && toWrite > 0 && !writeBlocker && <span className="lab">{t('outbox.writeCost', { calls: writeCost.calls, tokens: writeCost.tokens, reads: writeCost.siteReadsMax })}</span>}
      {!prepare.running && toWrite > 0 && writeBlocker && <span className="state warn">{writeBlocker}</span>}
    </div>
  );
  // Sending: the host shows every message and the person approves THERE; nothing leaves from this screen.
  const sendRow = !prepare.running && (toSend > 0 || sending) && (
    <div className="code-entry">
      {send.phase === 'asking' && <span className="state" role="status">{t('outbox.sendAsking')}</span>}
      {send.phase === 'sending' && <span className="state" role="status">{t('outbox.sendProgress', { done: send.done, count: send.count })}</span>}
      {!sending && onSend && <button type="button" className={toWrite > 0 ? '' : 'primary'} onClick={onSend}>{tc('outbox.send', toSend)}</button>}
      {!sending && onOpenNext && <button type="button" className="link" onClick={onOpenNext}>{t('outbox.openNext')}</button>}
      {!sending && <span className="lab">{t('outbox.youApprove')}</span>}
    </div>
  );
  // Answers: the host says an address and a time, for addresses it wrote to. « Answered » stays the person's word.
  const checkRow = onCheck && toCheck > 0 && (
    <div className="code-entry">
      {check.phase === 'checking'
        ? <span className="state" role="status">{t('outbox.checking')}</span>
        : <button type="button" onClick={onCheck}>{t('outbox.check')}</button>}
      {check.phase !== 'checking' && <span className="lab">{tc('outbox.checkScope', toCheck)}</span>}
      {/* More than one check names: the next click asks about the following ones. */}
      {check.phase !== 'checking' && !!checkLeft && <span className="lab">{t('outbox.checkRound', { max: INBOUND_MAX_ADDRESSES, left: checkLeft })}</span>}
    </div>
  );
  return (
    <div className="outbox">
      <div className="panel-top">
        <div className="stat-row">
          {(['ready', 'sent', 'replied', 'due'] as const).map((k) => (
            <div key={k} className={`stat ${k}`}><strong>{stats[k]}</strong><span className="lab">{t(`outbox.stat.${k}`)}</span></div>
          ))}
        </div>
        {writing ? writeRow : sendRow}
      </div>
      {writing && sendRow}
      {checkRow}
      <CostNote tally={spent} />

      {send.refused && <p className={`state ${send.refused === 'CANCELLED' ? '' : 'warn'}`} role="status">{t(`outbox.sendRefused.${refusalKey(send.refused)}`, { detail: send.refused })}</p>}
      {send.unwritten.map((u, i) => <p key={i} className="state error" role="alert">{t('outbox.sendUnwritten', { name: u.name, detail: u.detail })}</p>)}
      {send.phase === 'ended' && send.ended && <p className={`state ${send.ended === 'done' ? 'ok' : 'warn'}`} role="status">{t(`outbox.sendEnded.${send.ended}`, { done: send.done, count: send.count })}</p>}
      {send.failures.length > 0 && (
        <ul className="history" aria-label={t('outbox.sendFailures')}>
          {send.failures.map((f, i) => <li key={i} className="state error">{t('outbox.sendFailed', { name: f.name, detail: f.detail })}</li>)}
        </ul>
      )}
      {openRefused && <p className="state error" role="alert">{t('link.refused')}</p>}

      {check.refused && <p className="state warn" role="status">{t(`outbox.checkRefused.${checkRefusalKey(check.refused)}`, { detail: check.refused })}</p>}
      {check.unwritten && <p className="state error" role="alert">{t('outbox.checkUnwritten', { detail: check.unwritten })}</p>}
      {check.phase === 'done' && !check.refused && !check.unwritten && (
        <p className={`state ${check.found > 0 ? 'ok' : ''}`} role="status">
          {check.found > 0 ? tc('outbox.checkFound', check.found) : tc('outbox.checkNone', check.checked)}
          {check.unknown > 0 ? ` ${tc('outbox.checkUnknown', check.unknown)}` : ''}
        </p>
      )}
      {prepare.done && !prepare.running && <p className="state ok" role="status">{t('outbox.done', { drafts: prepare.done.drafts, scripts: prepare.done.scripts, sites: prepare.done.sites })}</p>}
      {prepare.stopped && !prepare.running && <p className="state warn">{t('results.stopped')}</p>}
      {prepare.errors.length > 0 && (
        <ul className="history" aria-label={t('outbox.errors')}>
          {prepare.errors.map((e, i) => <li key={i} className="state error">{t('outbox.error', { name: e.name, step: t(`outbox.step.${e.step}`), detail: e.detail })}</li>)}
        </ul>
      )}

      <ul className="cand-list">
        {rows.map((p) => {
          const blocker = blocked?.get(p.id);
          const state = rowState(p, now, !!blocker);
          const days = daysSinceSent(p, now);
          const address = proposedEmail(p);
          const toFix = addressToFix(p);
          return (
            <li key={p.id} className={`cand open${focusId === p.id ? ' focus' : ''}${prepare.activeId === p.id ? ' working' : ''}`}>
              <button type="button" className="cand-main" onClick={() => onFocus(p.id)}>
                <strong>{p.company.name}</strong>
                {toFix
                  ? <span className="meta state warn">{t('outbox.badAddress', { address: toFix })}</span>
                  : blocker
                    ? <span className="meta state warn">{t(`outbox.blocked.${blocker}`, { address: address ?? '' })}</span>
                    : <span className="meta">{address ?? proposedPhone(p) ?? t('outbox.noContact')}</span>}
              </button>
              <span className="cand-side">
                <span className={`badge state-${state}`}>
                  {state === 'sent' || state === 'due' ? t(`outbox.state.${state}`, { days: days ?? 0 }) : t(`outbox.state.${state}`)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
