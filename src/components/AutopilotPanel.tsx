/**
 * The autopilot's controls and journal (doc 198 §17): what it will do, what
 * it may cost at most, a launch, a stop, and every step said as it happens.
 * Nothing is sent: the drafts wait in the book for the person.
 */
import { useEffect, useRef, useState } from 'react';
import type { CountryPack } from '../countries/types';
import { ADD_CAP, autopilotEstimate, PAGE_CAP, runAutopilot, type AutopilotDeps, type AutopilotEvent, type AutopilotOptions } from '../model/autopilot';
import { isRunnable, type IcpCriteria } from '../model/icp';
import { findPipeline } from '../model/pipeline';
import { languageName } from '../model/qualify';
import { findSite } from '../site/guess';
import type { Book } from '../data/useBook';
import { fetchSitePage, infer as hostInfer, inShell } from '../data/host';
import { useI18n } from '../i18n';
import { modelFailureText, nameOf } from './labels';

interface Props {
  book: Book;
  pack: CountryPack;
  criteria: IcpCriteria;
  onShowBoard(): void;
  /** Injected by tests; the host's model otherwise. */
  infer?: (prompt: string, maxTokens: number) => Promise<string>;
  embedded?: boolean;
}

/** The autopilot card under an ICP: settings, maximum cost, launch, stop and journal. */
export function AutopilotPanel({ book, pack, criteria, onShowBoard, infer = hostInfer, embedded = inShell() }: Props) {
  const { t, lang } = useI18n();
  const offer = book.settings.offer;
  const [pipelineId, setPipelineId] = useState(book.settings.pipelines[0]?.id);
  const [maxPages, setMaxPages] = useState(2);
  const [minScore, setMinScore] = useState(4);
  const [maxAdd, setMaxAdd] = useState(10);
  const [steps, setSteps] = useState({ score: true, findSites: true, draft: true });
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<AutopilotEvent[]>([]);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const canModel = !!offer && embedded;
  const opts: AutopilotOptions = {
    criteria, offer: offer ?? '', signature: book.settings.signature, language: languageName(lang),
    pipeline: findPipeline(book.settings, pipelineId), maxPages, minScore, maxAdd,
    score: steps.score && canModel, findSites: steps.findSites && embedded, draft: steps.draft && canModel,
  };
  const est = autopilotEstimate(opts, pack);
  const ready = book.status.kind === 'ready' && isRunnable(criteria);

  async function launch() {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setEvents([]);
    setRunning(true);
    const deps: AutopilotDeps = {
      pack,
      search: (crit, signal) => pack.search(crit, signal),
      infer,
      inBook: (id) => !!book.get(id),
      add: async (hits, pipeline) => (await book.addHits(hits, pipeline, pack.registryKey)).addedIds,
      update: book.update,
      get: book.get,
      findSite: (hit, signal) => findSite(hit.name, hit.registryId, pack.site, fetchSitePage, { signal }).then((g) => g.found),
    };
    try {
      await runAutopilot(opts, deps, c.signal, (e) => setEvents((list) => [...list, e]));
    } catch (err) {
      console.error('[prospection-crm] autopilot failed:', err);
      setEvents((list) => [...list, { kind: 'error', step: 'run', detail: err instanceof Error ? err.message : String(err) }]);
    } finally {
      // A launch replaced by a newer one must not mark the newer one as finished.
      if (ctrl.current === c) setRunning(false);
    }
  }

  const line = (e: AutopilotEvent): string => {
    switch (e.kind) {
      case 'page': return t('auto.ev.page', { page: e.page, hits: e.hits, contactable: e.contactable });
      case 'scored': return t('auto.ev.scored', { page: e.page, scored: e.scored, dropped: e.dropped });
      case 'added': return t('auto.ev.added', { count: e.count });
      case 'site': return e.verified ? t('auto.ev.siteOk', { name: e.name }) : t('auto.ev.siteNo', { name: e.name });
      case 'draft': return t('auto.ev.draft', { name: e.name });
      case 'error': return t('auto.ev.error', { step: t(`auto.step.${e.step}`), detail: modelFailureText(t, e.detail) ?? e.detail });
      case 'stopped': return t('auto.ev.stopped');
      case 'done': return t('auto.ev.done', { added: e.added, sites: e.sites, drafts: e.drafts });
    }
  };
  const done = events.find((e) => e.kind === 'done');

  return (
    <section className="card panel autopilot" aria-label={t('auto.title')}>
      <span className="lab">{t('auto.title')}</span>
      {!offer && <p className="state warn">{t('qualify.noOffer')}</p>}
      {!embedded && <p className="state">{t('suggest.noHost')}</p>}

      <div className="options-grid">
        <label className="money"><span className="lab">{t('auto.pages')}</span>
          <input type="number" min={1} max={PAGE_CAP} value={maxPages} onChange={(e) => setMaxPages(Math.min(PAGE_CAP, Math.max(1, Number(e.target.value) || 1)))} aria-label={t('auto.pages')} />
        </label>
        <label className="money"><span className="lab">{t('auto.maxAdd')}</span>
          <input type="number" min={1} max={ADD_CAP} value={maxAdd} onChange={(e) => setMaxAdd(Math.min(ADD_CAP, Math.max(1, Number(e.target.value) || 1)))} aria-label={t('auto.maxAdd')} />
        </label>
        <div className="field-row">
          <span className="lab">{t('auto.minScore')}</span>
          <div className="segmented">
            {[3, 4, 5].map((n) => (
              <button key={n} type="button" className={minScore === n ? 'chosen' : ''} onClick={() => setMinScore(n)} aria-label={t('qualify.scoreOf', { score: n })}>
                {'★'.repeat(n)}
              </button>
            ))}
          </div>
        </div>
        <label className="money"><span className="lab">{t('search.pipeline')}</span>
          <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)} aria-label={t('search.pipeline')}>
            {book.settings.pipelines.map((p) => <option key={p.id} value={p.id}>{nameOf(t, p)}</option>)}
          </select>
        </label>
      </div>

      <div className="tiles">
        {(['score', 'findSites', 'draft'] as const).map((k) => (
          <button key={k} type="button" className={`chip-tile ${steps[k] && (k === 'findSites' || canModel) ? 'chosen' : ''}`} disabled={k !== 'findSites' && !canModel}
            onClick={() => setSteps((s) => ({ ...s, [k]: !s[k] }))}>{t(`auto.do.${k}`)}</button>
        ))}
      </div>

      <p className="lab">{t('auto.estimate', { calls: est.modelCalls, tokens: est.tokens, pages: est.registryCalls, reads: est.siteReadsMax })}</p>
      {!opts.score && <p className="state warn">{t('auto.noScore')}</p>}

      <div className="code-entry">
        <button type="button" className="primary" disabled={!ready || running} onClick={() => void launch()}>{t('auto.launch')}</button>
        {running && <button type="button" onClick={() => ctrl.current?.abort()}>{t('site.stop')}</button>}
        {!isRunnable(criteria) && <span className="state warn">{t('search.needFilter')}</span>}
        <span className="lab">{t('qualify.youSend')}</span>
      </div>

      {events.length > 0 && (
        <ol className="history journal" aria-live="polite">
          {events.map((e, i) => <li key={i} className={e.kind === 'error' ? 'state error' : e.kind === 'done' ? 'state ok' : ''}>{line(e)}</li>)}
        </ol>
      )}
      {done && <button type="button" onClick={onShowBoard}>{t('auto.showBoard')}</button>}
    </section>
  );
}
