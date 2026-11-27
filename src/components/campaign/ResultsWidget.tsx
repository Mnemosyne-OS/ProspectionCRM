/**
 * What the scan found (doc 198 §18): the live count, then the companies in
 * order. Sorting asks the model (its size is shown first); the rows slide to
 * their new place as the scores come back, 25 companies at a time. The person
 * ticks the ones to keep; a company opposed to prospecting can never be ticked.
 */
import { useLayoutEffect, useRef } from 'react';
import type { CountryPack } from '../../countries/types';
import type { CostTally } from '../../model/callCost';
import type { Candidate } from '../../model/campaign';
import type { Pipeline } from '../../model/types';
import { useI18n } from '../../i18n';
import { nameOf } from '../labels';
import { CostNote } from './CostNote';

export interface ScanState {
  running: boolean;
  pages: number;
  totalResults?: number;
  totalIsFloor?: boolean;
  /** Results the registry answered that were left out here (closed sites, staff bands around a point). */
  filteredHere: number;
  /** Seconds the scan is waiting after a rate limit. */
  waitSeconds?: number;
  error?: string;
  ended?: 'done' | 'stopped';
  /** The page cap ended the scan short of what was asked: the registry has more. */
  capped?: boolean;
}

export interface RankState {
  running: boolean;
  chunk: number;
  chunks: number;
  /** Companies the model returned no score for, or scored out of range. */
  dropped: number;
  error?: string;
  /** A batch the model was stopped in: its scored companies are kept, the others have no score. */
  cut?: boolean;
  done?: boolean;
}

interface Props {
  pack: CountryPack;
  /** Already in display order. */
  candidates: Candidate[];
  picked: ReadonlySet<string>;
  onPick(id: string, on: boolean): void;
  focusId: string | null;
  onFocus(id: string): void;
  scan: ScanState;
  onStopScan(): void;
  rank: RankState;
  rankCost: { calls: number; tokens: number };
  /** What the calls of the last sort really cost, as far as the host said (§18.8). */
  spent: CostTally;
  /** Why sorting cannot run (no offer, outside the shell); undefined when it can. */
  rankBlocker?: string;
  onRank(): void;
  onStopRank(): void;
  pipelines: Pipeline[];
  pipelineId: string;
  onPipeline(id: string): void;
  /** Why nothing can be kept (no book folder); undefined when it can. */
  keepBlocker?: string;
  keeping: boolean;
  onKeep(): void;
  keepError?: string;
}

const MAX_SLIDE_PX = 120;
const prefersStill = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Rows slide from their old place to their new one when the order changes (a one-shot move, no layout animation). */
function useSlide(order: string) {
  const list = useRef<HTMLUListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const next = new Map<string, number>();
    for (const row of Array.from(el.children) as HTMLElement[]) {
      const id = row.dataset.id;
      if (!id) continue;
      const top = row.offsetTop;
      next.set(id, top);
      const before = tops.current.get(id);
      if (before !== undefined && before !== top && !prefersStill() && typeof row.animate === 'function') {
        // A row coming from far away slides in from a short distance: eighty rows crossing the whole list is noise.
        const from = Math.max(-MAX_SLIDE_PX, Math.min(MAX_SLIDE_PX, before - top));
        row.animate([{ transform: `translateY(${from}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    tops.current = next;
  }, [order]);
  return list;
}

/** The scan's count and the list of companies, with sorting and keeping. */
export function ResultsWidget({
  pack, candidates, picked, onPick, focusId, onFocus, scan, onStopScan, rank, rankCost, spent, rankBlocker, onRank, onStopRank,
  pipelines, pipelineId, onPipeline, keepBlocker, keeping, onKeep, keepError,
}: Props) {
  const { t, tc } = useI18n();
  const list = useSlide(candidates.map((c) => c.id).join(' '));
  const open = candidates.filter((c) => c.status === 'open').length;
  const optedOut = candidates.filter((c) => c.status === 'optedOut').length;
  const inBook = candidates.filter((c) => c.status === 'inBook').length;
  const offMap = candidates.filter((c) => !c.point).length;

  return (
    <div className="results">
      {/* The count and the sort button stay in view while the list scrolls under them (§18.6). */}
      <div className="panel-top">
        <div className="readout" role="status">
          <strong className="big-count">{candidates.length}</strong>
          <span className="readout-lines">
            <span>{t('results.foundLabel')}</span>
            {scan.totalResults !== undefined && (
              <span className="meta">{t(scan.totalIsFloor ? 'results.registryFloor' : 'results.registry', { count: scan.totalResults.toLocaleString() })}</span>
            )}
          </span>
          {scan.running && <button type="button" onClick={onStopScan}>{t('site.stop')}</button>}
        </div>
        {scan.running && <p className="state">{scan.waitSeconds ? t('results.waiting', { seconds: scan.waitSeconds }) : t('results.reading', { page: scan.pages + 1 })}</p>}
        {scan.error && <p className="state error" role="alert">{t('results.scanError', { detail: scan.error })}</p>}
        {scan.ended === 'stopped' && <p className="state warn">{t('results.stopped')}</p>}
        {scan.capped && <p className="state warn" role="status">{t('results.capped', { pages: scan.pages })}</p>}

        <div className="legend">
          <span className="key open">{t('results.open', { count: open })}</span>
          {optedOut > 0 && <span className="key opted" title={t('search.optedOutHint')}>{t('results.optedOut', { count: optedOut })}</span>}
          {inBook > 0 && <span className="key book">{t('results.inBook', { count: inBook })}</span>}
          {scan.filteredHere > 0 && <span className="meta">{t('results.filtered', { count: scan.filteredHere })}</span>}
          {offMap > 0 && <span className="meta">{t('results.offMap', { count: offMap })}</span>}
        </div>

        {!scan.running && open > 0 && (
          <div className="code-entry">
            {rank.running
              ? <><span className="state" role="status">{t('results.ranking', { chunk: rank.chunk, chunks: rank.chunks })}</span><button type="button" onClick={onStopRank}>{t('site.stop')}</button></>
              : <button type="button" className={rank.done ? '' : 'primary'} disabled={!!rankBlocker} onClick={onRank}>{t(rank.done ? 'results.rankAgain' : 'qualify.rank')}</button>}
            {!rank.running && !rankBlocker && <span className="lab">{t('results.rankCost', { calls: rankCost.calls, tokens: rankCost.tokens })}</span>}
            {rankBlocker && <span className="state warn">{rankBlocker}</span>}
          </div>
        )}
      </div>
      <CostNote tally={spent} />
      {rank.error && <p className="state error" role="alert">{t('results.rankError', { detail: rank.error })}</p>}
      {rank.cut && <p className="state warn" role="status">{t('results.rankCut')}</p>}
      {rank.done && rank.dropped > 0 && <p className="state warn">{t('results.rankDropped', { count: rank.dropped })}</p>}

      <ul className="cand-list" ref={list}>
        {candidates.map((c) => {
          const label = c.hit.sector ? pack.sectorLabel(c.hit.sector.code) : undefined;
          const city = c.hit.site?.city ?? c.hit.city;
          const meta = [label ?? c.hit.sector?.code, city, c.hit.size ? t(`size.${c.hit.size.band}`) : undefined].filter(Boolean).join(' · ');
          return (
            <li key={c.id} data-id={c.id} className={`cand ${c.status}${focusId === c.id ? ' focus' : ''}`}>
              <input type="checkbox" checked={picked.has(c.id)} disabled={c.status !== 'open'} aria-label={t('results.pick', { name: c.hit.name })}
                onChange={(e) => onPick(c.id, e.target.checked)} />
              <button type="button" className="cand-main" onClick={() => onFocus(c.id)}>
                <strong>{c.hit.name}</strong>
                {meta && <span className="meta">{meta}</span>}
                {focusId === c.id && c.reason && <span className="reason">{c.reason}</span>}
              </button>
              <span className="cand-side">
                {c.status === 'optedOut' && <span className="badge rec" title={t('search.optedOutHint')}>{t('search.optedOut')}</span>}
                {c.status === 'inBook' && <span className="badge ok">{t('results.inBookBadge')}</span>}
                {c.status === 'open' && c.score !== undefined && <span className="score" aria-label={t('qualify.scoreOf', { score: c.score })}>{'★'.repeat(c.score)}</span>}
              </span>
            </li>
          );
        })}
      </ul>

      {open > 0 && !scan.running && (
        <div className="code-entry keep">
          {pipelines.length > 1 && (
            <select value={pipelineId} onChange={(e) => onPipeline(e.target.value)} aria-label={t('search.pipeline')}>
              {pipelines.map((p) => <option key={p.id} value={p.id}>{nameOf(t, p)}</option>)}
            </select>
          )}
          <button type="button" className="primary" disabled={!picked.size || keeping || !!keepBlocker} onClick={onKeep}>{tc('results.keep', picked.size)}</button>
          {keepBlocker && <span className="state warn">{keepBlocker}</span>}
          {keepError && <span className="state error" role="alert">{t('search.addError', { detail: keepError })}</span>}
        </div>
      )}
    </div>
  );
}
