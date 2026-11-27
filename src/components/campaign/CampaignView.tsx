/**
 * The campaign stage (doc 198 §18): a map behind, and widgets that open and
 * close as the work moves on.
 *
 *   chat → scan on the map → sorted list → note (message + call) → outbox
 *
 * Each widget opens when its step starts and closes into one line when the
 * next one takes over; the person can reopen any of them. The engines are the
 * ones the other tabs use (icp.ts, qualify.ts, the site reader): this screen
 * only strings them together and shows them working.
 *
 * ⛔ This screen sends nothing: messages are handed to the host, which shows
 * them and sends after the person's click in ITS window (§18.2). Opposed
 * companies are shown, never kept.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { COUNTRY_PACKS } from '../../countries';
import type { CompanyHit } from '../../countries/types';
import {
  defaultPicks, orderCandidates, PREPARE_CAP, prepareEstimate, rankable, rankEstimate, runPrepare, runRank, runScan, scanEnd, shownCriteria, zoneCriteria, zoneReady,
  type Candidate, type PrepareOptions,
} from '../../model/campaign';
import { icpPrompt, isRunnable, parseIcp, type Icp, type IcpCriteria } from '../../model/icp';
import {
  awaiting, clearContacted, dismissInbound, INBOUND_MAX_ADDRESSES, markReplied, markSent, markUnknown, noteInbound, outreachStats, proposedEmail, runSend,
  sendPlan, unmarkSent, writtenAddresses, type MailDoor,
} from '../../model/outreach';
import { addCall, NO_CALLS, type CostLine, type CostTally } from '../../model/callCost';
import { findPipeline } from '../../model/pipeline';
import { FIRST_PANELS, isOpen, showPanels, togglePanel, type PanelId } from '../../model/stagePanels';
import { languageName, mailtoLink } from '../../model/qualify';
import { estimateTokens } from '../../model/sectorSearch';
import type { Prospect } from '../../model/types';
import { findSite } from '../../site/guess';
import type { Book } from '../../data/useBook';
import { fetchSitePage, inferCosted as hostInferCosted, InferFailure, inShell, openExternal, outboxInbound, outboxNext, outboxOpen, type Inferred } from '../../data/host';
import { useI18n } from '../../i18n';
import { modelFailureText, zoneLabel } from '../labels';
import { ChatWidget, type Analysis, type Brief } from './ChatWidget';
import { MapCanvas } from './MapCanvas';
import { NoteWidget, OutboxWidget, type CheckState, type PrepareState, type SendState } from './MessagesWidgets';
import { ResultsWidget, type RankState, type ScanState } from './ResultsWidget';
import { Widget } from './Widget';

interface Props {
  book: Book;
  /** Opens the full record of a company (the side sheet of the other tabs); null closes it. */
  onOpenRecord(id: string | null): void;
  /** The company whose record is open over the stage, if one is. */
  recordId?: string | null;
  /** Injected by tests and by the dev preview: a model that says nothing of its cost. The host's model otherwise. */
  infer?: (prompt: string, maxTokens: number) => Promise<string>;
  /** Injected by tests: a model that answers with what its call cost, as the host does (§18.8). */
  inferCosted?: (prompt: string, maxTokens: number) => Promise<Inferred>;
  embedded?: boolean;
  /** Injected by tests and by the dev preview; the host's mail door otherwise (§18.2). */
  mail?: MailDoor;
}

/** The host's door: the batch is approved in the host's own dialog, never here; the mailbox is read by the host, never here. */
const hostMail: MailDoor = { open: outboxOpen, next: outboxNext, inbound: outboxInbound };

const IDLE_SCAN: ScanState = { running: false, pages: 0, filteredHere: 0 };
const IDLE_RANK: RankState = { running: false, chunk: 0, chunks: 0, dropped: 0 };
const IDLE_PREPARE: PrepareState = { running: false, activeId: null, step: null, errors: [] };
const IDLE_SEND: SendState = { phase: 'idle', count: 0, done: 0, failures: [], unwritten: [] };
const IDLE_CHECK: CheckState = { phase: 'idle', found: 0, checked: 0, unknown: 0 };
const NO_ADDRESSES: ReadonlySet<string> = new Set();
const STEPS = ['brief', 'scan', 'rank', 'messages', 'follow'] as const;
/** The gap between a dock and the map, as in styles.css (.stage). */
const STAGE_GAP_PX = 12;
/** Below this free width between the docks, the map stops avoiding the right one. */
const MIN_FREE_PX = 280;
/** The three steps that call the model: each shows what its last run really cost (§18.8). */
type CostStep = 'chat' | 'rank' | 'write';
const NO_COSTS: Record<CostStep, CostTally> = { chat: NO_CALLS, rank: NO_CALLS, write: NO_CALLS };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The map and its widgets: the whole campaign on one screen. */
export function CampaignView({ book, onOpenRecord, recordId, infer: uncosted, inferCosted = hostInferCosted, embedded = inShell(), mail = hostMail }: Props) {
  const { t, tc, lang } = useI18n();
  const pack = COUNTRY_PACKS.find((p) => p.code === book.settings.country) ?? COUNTRY_PACKS[0];
  const language = languageName(lang);

  const [brief, setBrief] = useState<Brief>({ offer: '', target: '' });
  const [analysis, setAnalysis] = useState<Analysis>({ state: 'idle' });
  const [scanSize, setScanSize] = useState(50);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [scan, setScan] = useState<ScanState>(IDLE_SCAN);
  const [rank, setRank] = useState<RankState>(IDLE_RANK);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [keptIds, setKeptIds] = useState<string[]>([]);
  const [keeping, setKeeping] = useState(false);
  const [keepError, setKeepError] = useState<string | undefined>();
  const [pipelineId, setPipelineId] = useState<string | undefined>();
  const [prepare, setPrepare] = useState<PrepareState>(IDLE_PREPARE);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [openRefused, setOpenRefused] = useState(false);
  const [send, setSend] = useState<SendState>(IDLE_SEND);
  const [unwrittenIds, setUnwrittenIds] = useState<ReadonlySet<string>>(new Set());
  const [check, setCheck] = useState<CheckState>(IDLE_CHECK);
  /** The addresses this round of checks already asked the host about (25 per check). */
  const [lookedAt, setLookedAt] = useState<ReadonlySet<string>>(NO_ADDRESSES);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** One list open on the left, the note on the right: two long panels never share a column (§18.6). */
  const [panels, setPanels] = useState(FIRST_PANELS);

  const scanCtrl = useRef<AbortController | null>(null);
  const rankCtrl = useRef<AbortController | null>(null);
  const prepareCtrl = useRef<AbortController | null>(null);
  const analysisRun = useRef(0);
  const icpId = useRef(`campaign-${Date.now().toString(36)}`);
  const offerSeeded = useRef(false);

  // Every run of this screen ends with it.
  useEffect(() => () => {
    scanCtrl.current?.abort();
    rankCtrl.current?.abort();
    prepareCtrl.current?.abort();
    analysisRun.current++;
  }, []);

  // The offer the person already wrote in Settings answers the first question; a click on it changes it.
  useEffect(() => {
    if (offerSeeded.current || !book.settings.offer) return;
    offerSeeded.current = true;
    setBrief((b) => (b.offer ? b : { ...b, offer: book.settings.offer! }));
  }, [book.settings.offer]);

  const pipeline = findPipeline(book.settings, pipelineId);
  /** What the model scores and writes against: what is sold, and to whom. */
  const offerText = useMemo(() => {
    const offer = brief.offer.trim() || book.settings.offer?.trim() || '';
    return offer && brief.target.trim() ? `${offer}\n\nThe client they look for: ${brief.target.trim()}` : offer;
  }, [brief.offer, brief.target, book.settings.offer]);

  const criteria = analysis.state === 'done' ? analysis.criteria : undefined;
  const canScan = !!criteria && zoneReady(brief.zone, pack) && isRunnable(zoneCriteria(criteria, brief.zone));
  const analysisTokens = useMemo(
    () => (brief.offer && brief.target ? estimateTokens(icpPrompt(brief.target, brief.offer, pack, language)) : 0),
    [brief.offer, brief.target, pack, language],
  );

  const [costs, setCosts] = useState(NO_COSTS);
  /**
   * The model for one step, each call counted in that step when it ENDS,
   * answered or failed: a failed call may have been billed, and a call the
   * person stopped waiting for still ran. A call with no word of its cost is
   * counted as such, never as free.
   */
  const metered = (step: CostStep) => async (prompt: string, maxTokens: number): Promise<string> => {
    const count = (lines: CostLine[] | null) => {
      if (alive.current) setCosts((c) => ({ ...c, [step]: addCall(c[step], lines) }));
    };
    try {
      const answer = uncosted ? { text: await uncosted(prompt, maxTokens), cost: null } : await inferCosted(prompt, maxTokens);
      count(answer.cost);
      return answer.text;
    } catch (err) {
      count(err instanceof InferFailure ? err.cost : null);
      throw err;
    }
  };
  /** A new run of a step starts its line again. */
  const restartCost = (step: CostStep) => setCosts((c) => ({ ...c, [step]: NO_CALLS }));

  const toggle = (id: PanelId) => setPanels((p) => togglePanel(p, id));
  const show = (change: Partial<Record<PanelId, boolean>>) => setPanels((p) => showPanels(p, change));
  const open = (id: PanelId) => isOpen(panels, id);

  // ── 1. The brief ────────────────────────────────────────────────────────

  function changeBrief(next: Brief) {
    // A changed answer makes the analysis stale: it is asked again, never reused silently.
    const sameWords = next.offer === brief.offer && next.target === brief.target;
    setBrief(next);
    if (!sameWords && analysis.state !== 'idle' && !(analysis.state === 'done' && analysis.byHand)) {
      analysisRun.current++;
      setAnalysis({ state: 'idle' });
    }
  }

  async function analyse() {
    const run = ++analysisRun.current;
    setAnalysis({ state: 'running' });
    restartCost('chat');
    try {
      const parsed = parseIcp(await metered('chat')(icpPrompt(brief.target, brief.offer, pack, language), 900), pack);
      if (analysisRun.current !== run) return;
      setAnalysis({ state: 'done', criteria: shownCriteria(parsed.criteria), ...(parsed.why ? { why: parsed.why } : {}), dropped: parsed.dropped, ...(parsed.cut ? { cut: parsed.cut } : {}) });
    } catch (err) {
      if (analysisRun.current !== run) return;
      console.error('[prospection-crm] campaign analysis failed:', err);
      setAnalysis({ state: 'failed', error: modelFailureText(t, errText(err)) ?? errText(err) });
    }
  }

  function setCriteria(next: IcpCriteria, byHand?: boolean) {
    analysisRun.current++;
    setAnalysis((a) => ({ state: 'done', criteria: next, dropped: 0, ...(a.state === 'done' && a.why && !byHand ? { why: a.why } : {}), ...(a.state === 'done' && a.cut && !byHand ? { cut: a.cut } : {}), ...(byHand ? { byHand: true } : {}) }));
  }

  /** The offer (when Settings has none) and this campaign's profile go into the book, so the other tabs see them. */
  async function rememberBrief(c: IcpCriteria) {
    if (book.status.kind !== 'ready' || book.settingsUnreadable || !brief.zone) return;
    const icp: Icp = {
      id: icpId.current,
      name: brief.target.trim().slice(0, 80) || t('campaign.chat'),
      description: brief.target.trim(),
      country: pack.code,
      criteria: zoneCriteria(c, brief.zone),
      ...(analysis.state === 'done' && analysis.why ? { why: analysis.why } : {}),
      updatedAt: new Date().toISOString(),
    };
    try {
      await book.saveBookSettings({
        ...book.settings,
        ...(book.settings.offer ? {} : { offer: brief.offer.trim() }),
        icps: [...book.settings.icps.filter((x) => x.id !== icp.id), icp],
      });
    } catch (err) {
      // The scan does not need it: the campaign goes on, the profile is simply not saved.
      console.warn('[prospection-crm] campaign profile not saved:', err);
    }
  }

  // ── 2. The scan ─────────────────────────────────────────────────────────

  async function startScan() {
    if (!criteria || !zoneReady(brief.zone, pack)) return;
    scanCtrl.current?.abort();
    rankCtrl.current?.abort();
    const c = new AbortController();
    scanCtrl.current = c;
    setCandidates([]);
    setPicked(new Set());
    setRank(IDLE_RANK);
    setKeepError(undefined);
    setScan({ ...IDLE_SCAN, running: true });
    show({ chat: false, results: true });
    void rememberBrief(criteria);
    try {
      await runScan({ criteria, zone: brief.zone, maxCompanies: scanSize }, { pack, inBook: (id) => !!book.get(id) }, c.signal, (e) => {
        if (scanCtrl.current !== c) return;
        if (e.kind === 'page') {
          setCandidates((list) => [...list, ...e.found]);
          setScan((s) => ({ ...s, pages: e.page, totalResults: e.totalResults, totalIsFloor: e.totalIsFloor, filteredHere: s.filteredHere + e.filteredHere, waitSeconds: undefined }));
        } else if (e.kind === 'wait') setScan((s) => ({ ...s, waitSeconds: e.seconds }));
        else if (e.kind === 'error') setScan((s) => ({ ...s, error: e.detail }));
        else setScan((s) => ({ ...s, running: false, waitSeconds: undefined, ...scanEnd(e) }));
      });
    } catch (err) {
      console.error('[prospection-crm] scan failed:', err);
      if (scanCtrl.current === c) setScan((s) => ({ ...s, running: false, error: errText(err), ended: 'done' }));
    }
  }

  // ── 3. The sort ─────────────────────────────────────────────────────────

  async function startRank() {
    rankCtrl.current?.abort();
    const c = new AbortController();
    rankCtrl.current = c;
    const snapshot = candidates;
    // The scores as they come back, kept here too: the last ones are not rendered yet when « done » arrives.
    const scores = new Map<string, { score: number; reason?: string }>();
    setRank({ ...IDLE_RANK, running: true, chunks: Math.ceil(rankable(snapshot).length / 25), chunk: 1 });
    restartCost('rank');
    try {
      await runRank(snapshot, offerText, language, { pack, infer: metered('rank') }, c.signal, (e) => {
        if (rankCtrl.current !== c) return;
        if (e.kind === 'scored') {
          e.scores.forEach((r, id) => scores.set(id, r));
          setCandidates((list) => list.map((x) => {
            const r = e.scores.get(x.id);
            return r ? { ...x, score: r.score, ...(r.reason ? { reason: r.reason } : {}) } : x;
          }));
          setRank((s) => ({ ...s, chunk: Math.min(e.chunks, e.chunk + 1), chunks: e.chunks, dropped: s.dropped + e.dropped }));
        } else if (e.kind === 'error') {
          // A cut batch DID sort the companies it reached: not « a batch was not sorted ».
          setRank((s) => (e.detail === 'CUT_ANSWER' ? { ...s, cut: true } : { ...s, error: modelFailureText(t, e.detail) ?? e.detail }));
        }
        else {
          setRank((s) => ({ ...s, running: false, done: e.kind === 'done' }));
          // The best ones are ticked for the person, who unticks what they do not want.
          if (e.kind === 'done') {
            const ranked = snapshot.map((x) => ({ ...x, ...(scores.get(x.id) ?? {}) }));
            setPicked((p) => (p.size ? p : new Set(defaultPicks(ranked))));
          }
        }
      });
    } catch (err) {
      console.error('[prospection-crm] ranking failed:', err);
      if (rankCtrl.current === c) setRank((s) => ({ ...s, running: false, error: errText(err) }));
    }
  }

  // ── 4. Keep, then write ─────────────────────────────────────────────────

  async function keep() {
    const chosen = candidates.filter((c) => picked.has(c.id) && c.status === 'open');
    if (!chosen.length) return;
    setKeeping(true);
    setKeepError(undefined);
    try {
      const out = await book.addHits(chosen.map((c) => c.hit), pipeline, pack.registryKey);
      const at = new Date().toISOString();
      for (const c of chosen) {
        // A score enters the book only with the model's own reason, never an invented one.
        if (!out.addedIds.includes(c.id) || c.score === undefined || !c.reason) continue;
        const qualification = { score: c.score, reason: c.reason, at, offer: offerText };
        await book.update(c.id, (x) => (x.qualification ? x : { ...x, qualification }));
      }
      const kept = chosen.map((c) => c.id).filter((id) => !!book.get(id));
      setCandidates((list) => list.map((x) => (kept.includes(x.id) ? { ...x, status: 'inBook' as const } : x)));
      setKeptIds((ids) => [...new Set([...ids, ...kept])]);
      setPicked(new Set());
      if (kept.length) {
        setFocusId(kept[0]);
        show({ results: false, outbox: true, note: true });
      }
      if (out.failed) setKeepError(tc('search.failed', out.failed));
    } catch (err) {
      console.error('[prospection-crm] keeping companies failed:', err);
      setKeepError(errText(err));
    } finally {
      setKeeping(false);
    }
  }

  // Every prospect of the book is followed here, not only this session's: a company kept
  // yesterday and not written yet must not vanish from the campaign (seen in a browser).
  // This session's come first, then the newest; the order never moves while a record is edited.
  const followed = useMemo(() => {
    const rank = new Map(keptIds.map((id, i) => [id, i]));
    return [...book.prospects.values()]
      .filter((p) => p.lifecycle === 'prospect' || rank.has(p.id))
      .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }, [keptIds, book.prospects]);
  /** One click writes for this many companies at most; the rest waits for the next click. */
  const toWrite = followed.filter((p) => p.lifecycle !== 'doNotContact' && !p.outreach && (!p.draft || !p.callScript)).slice(0, PREPARE_CAP);
  const prepareOptions: PrepareOptions = { offer: offerText, signature: book.settings.signature, language, findSites: embedded };

  async function startPrepare(ids: string[]) {
    if (!ids.length || !offerText) return;
    prepareCtrl.current?.abort();
    const c = new AbortController();
    prepareCtrl.current = c;
    setPrepare({ ...IDLE_PREPARE, running: true });
    restartCost('write');
    const nameOfId = (id: string) => book.get(id)?.company.name ?? id;
    try {
      await runPrepare(ids, prepareOptions, {
        pack, infer: metered('write'), get: book.get, update: book.update,
        findSite: (hit: CompanyHit, signal) => findSite(hit.name, hit.registryId, pack.site, fetchSitePage, { signal, city: hit.site?.city ?? hit.city }).then((g) => g.found ?? g.probable),
      }, c.signal, (e) => {
        if (prepareCtrl.current !== c) return;
        if (e.kind === 'start') setPrepare((s) => ({ ...s, activeId: e.id, step: e.step }));
        else if (e.kind === 'error') setPrepare((s) => ({ ...s, errors: [...s.errors, { name: nameOfId(e.id), step: e.step, detail: modelFailureText(t, e.detail) ?? e.detail }] }));
        else if (e.kind === 'done') setPrepare((s) => ({ ...s, running: false, activeId: null, step: null, done: { drafts: e.drafts, scripts: e.scripts, sites: e.sites } }));
        else if (e.kind === 'stopped') setPrepare((s) => ({ ...s, running: false, activeId: null, step: null, stopped: true }));
      });
    } catch (err) {
      console.error('[prospection-crm] preparing messages failed:', err);
      if (prepareCtrl.current === c) setPrepare((s) => ({ ...s, running: false, activeId: null, step: null, errors: [...s.errors, { name: '', step: 'draft', detail: errText(err) }] }));
    }
  }

  // ── 5. What left, what came back (said by the person) ───────────────────

  const pipelineOf = (p: Prospect) => book.settings.pipelines.find((x) => x.id === p.pipelineId);
  const sent = (id: string, s: { channel: 'email' | 'call'; to?: string; subject?: string }) => book.update(id, (p) => markSent(p, pipelineOf(p), s));
  const replied = (id: string) => book.update(id, (p) => markReplied(p, pipelineOf(p)));
  const unsend = (id: string) => book.update(id, (p) => unmarkSent(p, pipelineOf(p)));
  const notAnAnswer = (id: string) => book.update(id, (p) => dismissInbound(p));
  const nothingLeft = (id: string) => book.update(id, (p) => clearContacted(p));

  // The batch handed to the host (§18.2): approved in ITS dialog, then one message per round trip,
  // each result written in the book before the next one is asked for. What is held back (already
  // contacted another way, an address already written to, a text the host would refuse) is read on
  // the WHOLE book, not only on what this screen follows.
  const plan = useMemo(
    () => sendPlan(followed, unwrittenIds, { pipelines: book.settings.pipelines, written: writtenAddresses(book.prospects.values(), unwrittenIds) }),
    [followed, unwrittenIds, book.settings.pipelines, book.prospects],
  );
  const outgoing = plan.messages;
  const stats = useMemo(() => outreachStats(followed, new Date(), plan.blocked), [followed, plan]);
  async function startSend() {
    if (!outgoing.length || send.phase === 'asking' || send.phase === 'sending') return;
    const batch = outgoing;
    const names = new Map(batch.map((m) => [m.id, m.label]));
    setSend({ ...IDLE_SEND, phase: 'asking', count: batch.length });
    try {
      await runSend(batch, {
        open: mail.open,
        next: mail.next,
        record: (m, status) => book.update(m.id, (p) => (status === 'sent'
          ? markSent(p, pipelineOf(p), { channel: 'email', to: m.to, subject: m.subject, byHost: true })
          : markUnknown(p, { to: m.to, subject: m.subject }))),
      }, (e) => {
        if (!alive.current) return;
        if (e.kind === 'refused') setSend({ ...IDLE_SEND, refused: e.code });
        else if (e.kind === 'approved') setSend((s) => ({ ...s, phase: 'sending' }));
        else if (e.kind === 'unwritten') {
          // It left (or may have) and the book has no trace: never offered again in this session.
          setUnwrittenIds((ids) => new Set(ids).add(e.id));
          setSend((s) => ({ ...s, unwritten: [...s.unwritten, { name: names.get(e.id) ?? e.id, detail: e.detail }] }));
        }
        else if (e.kind === 'result') {
          setSend((s) => ({
            ...s, done: s.done + 1,
            failures: e.status === 'refused' || e.status === 'failed' ? [...s.failures, { name: names.get(e.id) ?? e.id, detail: e.error ?? e.status }] : s.failures,
          }));
        } else setSend((s) => ({ ...s, phase: 'ended', ended: e.reason }));
      });
    } catch (err) {
      // runSend reports what it meets as events; anything thrown past it is said as it is, never as a doubt.
      console.error('[prospection-crm] sending stopped on an unexpected error:', err);
      if (alive.current) setSend((s) => ({ ...s, phase: 'idle', refused: errText(err) }));
    }
  }

  // What came back: the host says « a message from this address arrived at that time », for
  // addresses it wrote to. That is noted on the record; « answered » stays the person's word.
  // One check names 25 addresses at most. With more waited on, each click asks about the
  // FOLLOWING ones (newest sends first) until all were looked at, then the round starts over.
  const waitedAll = useMemo(() => awaiting(followed, NO_ADDRESSES, Infinity), [followed]);
  const notLooked = useMemo(() => waitedAll.filter((a) => !lookedAt.has(a)), [waitedAll, lookedAt]);
  async function startCheck() {
    if (!waitedAll.length || check.phase === 'checking') return;
    const round = notLooked.length ? lookedAt : NO_ADDRESSES;
    const asked = awaiting(followed, round);
    setCheck({ ...IDLE_CHECK, phase: 'checking' });
    let answer;
    try {
      answer = await mail.inbound(asked);
    } catch (err) {
      console.error('[prospection-crm] the check for answers failed:', err);
      if (alive.current) setCheck({ ...IDLE_CHECK, phase: 'done', refused: errText(err) });
      return;
    }
    let found = 0;
    try {
      for (const seen of answer.received) {
        const address = seen.address.trim().toLowerCase();
        for (const p of followed) {
          if (p.outreach?.state !== 'sent' || p.outreach.to?.trim().toLowerCase() !== address) continue;
          const before = p.outreach.inbound?.at;
          await book.update(p.id, (x) => noteInbound(x, seen.at));
          if (book.get(p.id)?.outreach?.inbound?.at !== before) found++;
        }
      }
    } catch (err) {
      // The mailbox WAS read: what failed is the book. Said as such, never as « not read ».
      console.error('[prospection-crm] a message that arrived could not be noted in the book:', err);
      if (alive.current) setCheck({ phase: 'done', found, checked: answer.checked, unknown: answer.unknown, unwritten: errText(err) });
      return;
    }
    if (!alive.current) return;
    // Only a check that was answered AND noted moves the round on: a refused one, or one whose
    // message could not be written, asks about the same addresses again.
    setLookedAt(new Set([...round, ...asked]));
    setCheck({ phase: 'done', found, checked: answer.checked, unknown: answer.unknown });
  }

  // A record held back from a batch is not « the next one » either: its note says why, and opens it by hand.
  const nextReady = followed.find((p) => p.lifecycle !== 'doNotContact' && !p.outreach && p.draft && proposedEmail(p) && !plan.blocked.has(p.id));
  async function openNext() {
    if (!nextReady?.draft) return;
    setFocusId(nextReady.id);
    show({ note: true });
    setOpenRefused(false);
    try {
      await openExternal(mailtoLink(proposedEmail(nextReady), nextReady.draft.subject, nextReady.draft.body));
    } catch (err) {
      console.error('[prospection-crm] mail app not opened:', err);
      setOpenRefused(true);
    }
  }

  // ── The stage ───────────────────────────────────────────────────────────

  const ordered = useMemo(() => orderCandidates(candidates), [candidates]);
  const rankCost = useMemo(() => rankEstimate(candidates, offerText, pack, language), [candidates, offerText, pack, language]);
  // Companies followed from another day are on the map too, as companies of the book.
  const onMap = useMemo(() => {
    const ids = new Set(candidates.map((c) => c.id));
    const extra: Candidate[] = followed.filter((p) => !ids.has(p.id)).map((p) => {
      const point = p.company.site?.geo ?? p.company.geo;
      return { id: p.id, hit: p.company, status: 'inBook' as const, ...(point ? { point } : {}) };
    });
    return extra.length ? [...candidates, ...extra] : candidates;
  }, [candidates, followed]);

  const focused = focusId ? book.prospects.get(focusId) : undefined;
  function focus(id: string | null) {
    setFocusId(id);
    if (id && book.prospects.get(id)) show({ note: true });
    // The record is a drawer over the note: left on another company, a click on a row would change
    // nothing the person can see. It follows the company in focus, or closes when that one has no record.
    if (id && recordId && recordId !== id) onOpenRecord(book.prospects.get(id) ? id : null);
  }

  const done: Record<typeof STEPS[number], boolean> = {
    brief: analysis.state === 'done',
    scan: !!scan.ended && candidates.length > 0,
    rank: !!rank.done,
    messages: followed.some((p) => p.draft || p.callScript),
    follow: stats.sent + stats.replied > 0,
  };
  const current = scan.running ? 'scan' : rank.running ? 'rank' : prepare.running ? 'messages' : STEPS.find((s) => !done[s]) ?? 'follow';
  const stepWidget: Record<typeof STEPS[number], PanelId> = { brief: 'chat', scan: 'results', rank: 'results', messages: 'note', follow: 'outbox' };
  const scanStarted = scan.running || !!scan.ended || candidates.length > 0;

  // The zone is framed in what the widgets leave free, so a chat on the left never hides half the country.
  const stageRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState({ left: 0, right: 0 });
  const hasRight = !!focused;
  useEffect(() => {
    const stage = stageRef.current;
    const leftEl = leftRef.current;
    const rightEl = rightRef.current;
    if (!stage || !leftEl || !rightEl) return;
    const measure = () => {
      // Stacked (narrow) layout: the map has its own box and nothing covers it.
      const overlaid = getComputedStyle(stage).display === 'grid';
      let left = overlaid && leftEl.childElementCount ? leftEl.offsetWidth + STAGE_GAP_PX : 0;
      let right = overlaid && rightEl.childElementCount ? rightEl.offsetWidth + STAGE_GAP_PX : 0;
      // Too little left between the two: the map keeps the left clear and runs under the right widgets.
      if (stage.clientWidth - left - right < MIN_FREE_PX) right = 0;
      if (stage.clientWidth - left < MIN_FREE_PX) left = 0;
      setCover((c) => (c.left === left && c.right === right ? c : { left, right }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    [stage, leftEl, rightEl].forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [hasRight]);

  const chatSummary = analysis.state === 'done' && brief.zone
    ? [tc('campaign.sectors', analysis.criteria.sectorCodes.length), zoneLabel(t, brief.zone, pack)].join(' · ')
    : undefined;
  const modelBlocker = !embedded ? t('suggest.noHost') : !offerText ? t('qualify.noOffer') : undefined;

  return (
    <div className="campaign">
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={`${done[s] ? 'done' : ''}${current === s ? ' current' : ''}`}>
            <button type="button" aria-current={current === s ? 'step' : undefined} onClick={() => show({ [stepWidget[s]]: true })}>
              <span className="step-n">{i + 1}</span>{t(`campaign.step.${s}`)}
            </button>
          </li>
        ))}
      </ol>

      <div className="stage" ref={stageRef}>
        <MapCanvas pack={pack} zone={brief.zone} candidates={onMap} picked={picked} focusId={focusId} activeId={prepare.activeId} scanning={scan.running}
          onFocus={focus} label={t('campaign.map')} kmLabel={(km) => t('zone.km', { km })} cover={cover} />

        <div className="dock left" ref={leftRef}>
          <Widget title={t('campaign.chat')} summary={chatSummary} open={open('chat')} onToggle={() => toggle('chat')} busy={analysis.state === 'running'}>
            <ChatWidget pack={pack} brief={brief} onBrief={changeBrief} analysis={analysis} analysisTokens={analysisTokens} spent={costs.chat} canInfer={embedded}
              onAnalyse={() => void analyse()} onCriteria={setCriteria} savedGroups={book.settings.sectorGroups.filter((g) => g.country === pack.code)}
              scanSize={scanSize} onScanSize={setScanSize} onScan={() => void startScan()} scanning={scan.running} canScan={canScan} />
          </Widget>
          {scanStarted && (
            <Widget title={t('campaign.results')} summary={tc('results.found', candidates.length)} open={open('results')} onToggle={() => toggle('results')} busy={scan.running || rank.running}>
              <ResultsWidget pack={pack} candidates={ordered} picked={picked}
                onPick={(id, on) => setPicked((p) => { const next = new Set(p); if (on) next.add(id); else next.delete(id); return next; })}
                focusId={focusId} onFocus={focus} scan={scan} onStopScan={() => scanCtrl.current?.abort()}
                rank={rank} rankCost={rankCost} spent={costs.rank} rankBlocker={modelBlocker}
                onRank={() => void startRank()} onStopRank={() => rankCtrl.current?.abort()}
                pipelines={book.settings.pipelines} pipelineId={pipeline.id} onPipeline={setPipelineId}
                keepBlocker={book.status.kind === 'ready' ? undefined : t('campaign.needBook')} keeping={keeping} onKeep={() => void keep()} keepError={keepError} />
            </Widget>
          )}
          {followed.length > 0 && (
            <Widget title={t('campaign.outbox')} summary={t('outbox.summary', { ready: stats.ready, sent: stats.sent, replied: stats.replied })} open={open('outbox')} onToggle={() => toggle('outbox')} busy={prepare.running}>
              <OutboxWidget rows={followed} stats={stats} focusId={focusId} onFocus={focus} prepare={prepare}
                toWrite={toWrite.length} writeCost={prepareEstimate(toWrite.length, prepareOptions, pack)} spent={costs.write} writeBlocker={modelBlocker}
                onPrepare={() => void startPrepare(toWrite.map((p) => p.id))} onStopPrepare={() => prepareCtrl.current?.abort()}
                onOpenNext={nextReady ? () => void openNext() : undefined} openRefused={openRefused}
                toSend={outgoing.length} blocked={plan.blocked} send={send} onSend={embedded ? () => void startSend() : undefined}
                toCheck={waitedAll.length} checkLeft={waitedAll.length > INBOUND_MAX_ADDRESSES ? notLooked.length : undefined}
                check={check} onCheck={embedded ? () => void startCheck() : undefined} />
            </Widget>
          )}
        </div>

        {/* The company in focus has this column to itself: a click on a row opens its note and the list stays where it is. */}
        <div className="dock right" ref={rightRef}>
          {focused && (
            <Widget title={t('campaign.note')} summary={focused.company.name} open={open('note')} onToggle={() => toggle('note')} busy={prepare.activeId === focused.id} className="note-widget">
              <NoteWidget prospect={focused} working={prepare.activeId === focused.id ? prepare.step : null} update={book.update}
                onSent={sent} onReplied={replied} onUnsend={unsend} onDismissInbound={notAnAnswer} onOpenRecord={onOpenRecord}
                blocker={plan.blocked.get(focused.id)} onNothingLeft={nothingLeft}
                onWrite={modelBlocker || prepare.running ? undefined : (id) => void startPrepare([id])} />
            </Widget>
          )}
        </div>

        {pack.outlinesCreditKey && <p className="map-credit">{t(pack.outlinesCreditKey)}</p>}
      </div>
    </div>
  );
}
