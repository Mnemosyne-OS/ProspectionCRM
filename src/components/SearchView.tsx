/**
 * Find companies in a country's registry and add them to a pipeline (doc 198 §11, §13).
 *
 * One page per click, never a loop (7 calls/s in France). Every hit stays on
 * screen with what stops it: already in the book, opposed to prospecting, or
 * out of the chosen area. The two display filters hide rows and say how many.
 */
import { useEffect, useRef, useState } from 'react';
import { COUNTRY_PACKS, packFor } from '../countries';
import { SIZE_BANDS, type CompanyHit, type SearchPage, type SizeBand } from '../countries/types';
import { findPipeline, effectiveStage } from '../model/pipeline';
import { newId, prospectId } from '../model/prospect';
import type { Book } from '../data/useBook';
import { useI18n } from '../i18n';
import { modelFailureText, nameOf, registryErrorText } from './labels';
import { OptionsPanel } from './OptionsPanel';
import { EMPTY_OPTIONS, toCriteria, type SearchOptions } from '../model/searchOptions';
import { SectorPicker } from './SectorPicker';
import type { IcpCriteria } from '../model/icp';
import { companyFacts, languageName, parseRank, rankPrompt, type Ranked } from '../model/qualify';
import { estimateTokens } from '../model/sectorSearch';
import { infer, inShell } from '../data/host';

type Phase = { kind: 'idle' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done'; page: SearchPage };

interface Props {
  book: Book;
  onOpen(id: string): void;
  /** Criteria an ICP put here; a new object each time it is applied. */
  preset?: { criteria: IcpCriteria };
}

/** The search screen: filters, one registry page at a time, add to a pipeline. */
export function SearchView({ book, onOpen, preset }: Props) {
  const { t, tc, lang } = useI18n();
  const embedded = inShell();
  const pack = packFor(book.settings.country) ?? COUNTRY_PACKS[0];
  const [sectorCodes, setSectorCodes] = useState<string[]>(pack.sectorGroups[0].codes);
  const [bands, setBands] = useState<SizeBand[]>(['10-49', '50-249']);
  const [regions, setRegions] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [options, setOptions] = useState<SearchOptions>(EMPTY_OPTIONS);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pipelineId, setPipelineId] = useState(book.settings.pipelines[0]?.id);
  const [notice, setNotice] = useState<string | null>(null);
  /** The model's fit scores for the page shown, by registry id (doc 198 §14). */
  const [ranks, setRanks] = useState<Map<string, Ranked>>(new Map());
  const [ranking, setRanking] = useState<'idle' | 'asking' | string>('idle');
  const abort = useRef<AbortController | null>(null);
  /** Bumped by every search, so a late model answer about an old page is dropped. */
  const searchSeq = useRef(0);

  useEffect(() => () => abort.current?.abort(), []);

  // An ICP applied from its screen fills every filter it carries (doc 198 §17).
  useEffect(() => {
    if (!preset) return;
    const c = preset.criteria;
    setSectorCodes(c.sectorCodes);
    setBands(c.sizeBands);
    setRegions(c.regionCodes);
    setOptions((o) => {
      const next: SearchOptions = { ...o, companyCategories: c.companyCategories, legalFormIds: c.legalFormIds, labelIds: c.labelIds };
      delete next.turnoverMin;
      delete next.turnoverMax;
      return { ...next, ...(c.turnoverMin !== undefined ? { turnoverMin: c.turnoverMin } : {}), ...(c.turnoverMax !== undefined ? { turnoverMax: c.turnoverMax } : {}) };
    });
  }, [preset]);

  const toggle = <V,>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function run(page: number) {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ kind: 'loading' });
    setPicked(new Set());
    setNotice(null);
    searchSeq.current++;
    setRanks(new Map());
    setRanking('idle');
    try {
      const result = await pack.search(toCriteria(sectorCodes, bands, regions, text, options, page), ctrl.signal);
      if (!ctrl.signal.aborted) setPhase({ kind: 'done', page: result });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      console.error('[prospection-crm] search failed:', err);
      setPhase({ kind: 'error', message: registryErrorText(t, err) });
    }
  }

  const canSave = book.status.kind === 'ready';
  const saved = book.settings.sectorGroups.filter((g) => g.country === pack.code);

  async function saveGroup(label: string, codes: string[]) {
    await book.saveBookSettings({ ...book.settings, sectorGroups: [...book.settings.sectorGroups, { id: newId(), label, country: pack.code, codes }] });
  }
  async function deleteGroup(id: string) {
    await book.saveBookSettings({ ...book.settings, sectorGroups: book.settings.sectorGroups.filter((g) => g.id !== id) });
  }

  const inFilter = (code: string | undefined, postal: string | undefined) =>
    (!regions.length || (!!code && regions.includes(code))) && (!options.postalCodes.length || (!!postal && options.postalCodes.includes(postal)));
  const outOfArea = (h: CompanyHit) =>
    (regions.length > 0 || options.postalCodes.length > 0)
    && !inFilter(h.region?.code, h.postalCode)
    && !(h.site && inFilter(h.site.region.code, h.site.postalCode));
  const inBook = (h: CompanyHit) => book.prospects.has(prospectId(h.country, h.registryId));
  const blocked = (h: CompanyHit) => h.optedOut || inBook(h);

  async function addPicked() {
    if (phase.kind !== 'done' || !pipelineId) return;
    const pipeline = findPipeline(book.settings, pipelineId);
    const hits = phase.page.hits.filter((h) => picked.has(h.registryId));
    try {
      const out = await book.addHits(hits, pipeline, pack.registryKey);
      // A score the model gave on this page travels into the book with the model's
      // own reason only: never a reason written by the app in its place.
      const offer = book.settings.offer;
      for (const h of hits) {
        const r = ranks.get(h.registryId);
        if (!r?.reason || !offer) continue;
        const reason = r.reason;
        try {
          await book.update(prospectId(h.country, h.registryId), (x) => (x.qualification ? x
            : { ...x, qualification: { score: r.score, reason, at: new Date().toISOString(), offer } }));
        } catch (err) {
          console.warn('[prospection-crm] score not carried into the book:', err);
        }
      }
      setPicked(new Set());
      setNotice([
        tc('search.added', out.added),
        out.alreadyIn ? tc('search.alreadyIn', out.alreadyIn) : '',
        out.refused ? tc('search.refused', out.refused) : '',
        out.failed ? tc('search.failed', out.failed) : '',
      ].filter(Boolean).join(' · '));
    } catch (err) {
      console.error('[prospection-crm] add failed:', err);
      setNotice(t('search.addError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  /**
   * One inference for the page: every company that may be contacted (opposed
   * ones are never sent to the model), scored against the person's offer.
   */
  async function rank() {
    const offer = book.settings.offer;
    if (phase.kind !== 'done' || !offer) return;
    const items = phase.page.hits.filter((h) => !h.optedOut).map((h) => ({ id: h.registryId, facts: companyFacts(h, pack) }));
    if (!items.length) return;
    setRanking('asking');
    // A new search while the model thinks makes this answer about another page: dropped.
    const asked = searchSeq.current;
    try {
      const { scores, dropped } = parseRank(await infer(rankPrompt(offer, items, languageName(lang)), 1800), items.map((i) => i.id));
      if (asked !== searchSeq.current) return;
      setRanks(scores);
      setRanking('idle');
      setNotice(dropped || scores.size < items.length ? tc('qualify.rankPartial', items.length - scores.size, { scored: scores.size }) : null);
    } catch (err) {
      if (asked !== searchSeq.current) return;
      console.error('[prospection-crm] ranking failed:', err);
      const code = err instanceof Error ? err.message : String(err);
      setRanking(modelFailureText(t, code) ?? t('suggest.error', { detail: code }));
    }
  }

  const page = phase.kind === 'done' ? phase.page : null;
  const visible = page ? page.hits.filter((h) => !(options.hideOptedOut && h.optedOut) && !(options.hideInBook && inBook(h))) : [];
  // Sorted by the model's score when there is one; unscored keep the registry's order, after.
  const shown = ranks.size
    ? [...visible].sort((a, b) => (ranks.get(b.registryId)?.score ?? 0) - (ranks.get(a.registryId)?.score ?? 0))
    : visible;
  const rankable = page ? page.hits.filter((h) => !h.optedOut) : [];
  const rankTokens = page && book.settings.offer && rankable.length
    ? estimateTokens(rankPrompt(book.settings.offer, rankable.map((h) => ({ id: h.registryId, facts: companyFacts(h, pack) })), languageName(lang)))
    : 0;
  const hidden = page ? page.hits.length - visible.length : 0;
  const addable = shown.filter((h) => !blocked(h));
  // Any filter the registry accepts on its own; with none, the button says why it is grey.
  const anyFilter = sectorCodes.length > 0 || !!text.trim() || regions.length > 0 || options.postalCodes.length > 0 || options.labelIds.length > 0
    || options.legalFormIds.length > 0 || options.companyCategories.length > 0 || options.turnoverMin !== undefined || options.turnoverMax !== undefined;

  return (
    <div className="search">
      <section className="card panel filters">
        <div className="field-row">
          <span className="lab">01 · {t('search.country')}</span>
          <div className="tiles">
            {COUNTRY_PACKS.map((p) => (
              <button key={p.code} className={`chip-tile ${p.code === pack.code ? 'chosen' : ''}`} type="button">
                {t(p.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <span className="lab">02 · {t('search.sectors')}</span>
          <SectorPicker pack={pack} selected={sectorCodes} onChange={setSectorCodes} saved={saved}
            {...(canSave ? { onSave: saveGroup, onDelete: deleteGroup } : {})} />
        </div>

        <div className="field-row">
          <span className="lab">03 · {t('search.size')}</span>
          <div className="tiles">
            {SIZE_BANDS.map((b) => (
              <button key={b} type="button" className={`chip-tile ${bands.includes(b) ? 'chosen' : ''}`} onClick={() => setBands((x) => toggle(x, b))}>
                {t(`size.${b}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <span className="lab">04 · {t('search.regions')}</span>
          <div className="code-entry">
            {regions.map((code) => (
              <button key={code} type="button" className="chip" onClick={() => setRegions((r) => r.filter((x) => x !== code))}>
                {code} {pack.regions.find((r) => r.code === code)?.label} ✕
              </button>
            ))}
            {pack.areas.length > 0 && (
              <select value="" aria-label={t('search.addArea')}
                onChange={(e) => { const a = pack.areas.find((x) => x.code === e.target.value); if (a) setRegions((r) => [...new Set([...r, ...a.regionCodes])]); }}>
                <option value="">{t('search.addArea')}</option>
                {pack.areas.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
              </select>
            )}
            <select value="" aria-label={t('search.addRegion')}
              onChange={(e) => { const v = e.target.value; if (v) setRegions((r) => (r.includes(v) ? r : [...r, v])); }}>
              <option value="">{regions.length ? t('search.addRegion') : t('search.allRegions')}</option>
              {pack.regions.map((r) => (
                <option key={r.code} value={r.code}>{r.code} · {r.label}</option>
              ))}
            </select>
            {regions.length > 1 && <button type="button" onClick={() => setRegions([])}>{t('sectors.clear')}</button>}
          </div>
        </div>

        <div className="field-row">
          <span className="lab">05 · {t('search.words')}</span>
          <div className="code-entry">
            <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void run(1); }} placeholder={t('search.wordsPlaceholder')} aria-label={t('search.words')} />
          </div>
        </div>

        <OptionsPanel pack={pack} value={options} onChange={setOptions} />

        <div className="code-entry go">
          <button className="primary" type="button" onClick={() => void run(1)} disabled={phase.kind === 'loading' || !anyFilter}>
            {t('search.go')}
          </button>
          {!anyFilter && <span className="state warn">{t('search.needFilter')}</span>}
          <p className="legal">{t(pack.legalKey)}</p>
        </div>
      </section>

      {phase.kind === 'loading' && <p className="state" role="status">{t('search.loading')}</p>}
      {phase.kind === 'error' && <p className="state error" role="alert">{phase.message}</p>}
      {phase.kind === 'idle' && <p className="state">{t('search.idle')}</p>}

      {page && (
        <section className="card panel results">
          <header className="results-head">
            <span className="lab">
              {page.totalIsFloor
                ? t('search.totalFloor', { count: page.totalResults, shown: page.hits.length })
                : tc('search.total', page.totalResults, { shown: page.hits.length })}
              {page.totalIsFloor ? ` · ${t('search.capped', { max: page.reachableResults })}` : ''}
              {hidden ? ` · ${tc('search.hidden', hidden)}` : ''}
            </span>
            {book.settings.offer && embedded && rankable.length > 0 && (
              <button type="button" disabled={ranking === 'asking'} onClick={() => void rank()} title={t('suggest.cost', { tokens: rankTokens })}>{t('qualify.rank')}</button>
            )}
            <div className="pager">
              <button type="button" onClick={() => void run(page.page - 1)} disabled={page.page <= 1} aria-label={t('search.prev')} title={t('search.prev')}>‹</button>
              <span className="lab">{page.page} / {Math.max(1, page.totalPages)}</span>
              <button type="button" onClick={() => void run(page.page + 1)} disabled={page.page >= page.totalPages} aria-label={t('search.next')} title={t('search.next')}>›</button>
            </div>
          </header>
          {ranking === 'asking' && <p className="state" role="status">{t('suggest.asking')}</p>}
          {ranking !== 'idle' && ranking !== 'asking' && <p className="state error" role="alert">{ranking}</p>}
          {!book.settings.offer && canSave && <p className="lab">{t('qualify.rankNeedsOffer')}</p>}

          {shown.length === 0 ? (
            <p className="state">{page.hits.length ? t('search.allHidden') : t('search.none')}</p>
          ) : (
            <ul className="hit-list">
              {shown.map((h) => {
                const record = book.prospects.get(prospectId(h.country, h.registryId));
                const isPicked = picked.has(h.registryId);
                const label = h.sector ? pack.sectorLabel(h.sector.code) : undefined;
                return (
                  <li key={h.registryId} className={`hit ${isPicked ? 'chosen' : ''} ${h.optedOut ? 'muted' : ''}`}>
                    <label className="pick">
                      <input
                        type="checkbox"
                        checked={isPicked}
                        disabled={blocked(h) || !canSave}
                        onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(h.registryId)) n.delete(h.registryId); else n.add(h.registryId); return n; })}
                        aria-label={t('search.pick', { name: h.name })}
                      />
                    </label>
                    <div className="hit-main">
                      <strong>{h.name}</strong>
                      <span className="meta">
                        {[h.sector ? `${h.sector.code}${label ? ` ${label}` : ''}` : null,
                          h.size ? t(`size.${h.size.band}`) : null,
                          h.site ? `${h.site.city ?? h.site.region.label} (${t('search.site')})` : h.city,
                          h.site && h.city ? `${t('search.headOffice')} ${h.city}` : null,
                        ].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <div className="badges">
                      {h.optedOut && <span className="badge rec" title={t('search.optedOutHint')}>{t('search.optedOut')}</span>}
                      {ranks.get(h.registryId) && <span className="badge ok" title={ranks.get(h.registryId)!.reason}>{"★".repeat(ranks.get(h.registryId)!.score)}</span>}
                      {outOfArea(h) && <span className="badge gold" title={t('search.outOfAreaHint')}>{t('search.outOfArea')}</span>}
                      {record && (
                        <button type="button" className="badge ok" onClick={() => onOpen(record.id)}>
                          {nameOf(t, effectiveStage(findPipeline(book.settings, record.pipelineId), record.stageId))}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <footer className="results-foot">
            {!canSave && <span className="state error">{book.status.kind === 'noHost' ? t('search.noHost') : t('search.noBook')}</span>}
            {canSave && (
              <>
                <button type="button" onClick={() => setPicked(new Set(addable.map((h) => h.registryId)))} disabled={!addable.length}>
                  {t('search.pickAll')}
                </button>
                <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)} aria-label={t('search.pipeline')}>
                  {book.settings.pipelines.map((p) => <option key={p.id} value={p.id}>{nameOf(t, p)}</option>)}
                </select>
                <button className="primary" type="button" disabled={!picked.size} onClick={() => void addPicked()}>
                  {tc('search.addN', picked.size)}
                </button>
              </>
            )}
          </footer>
        </section>
      )}
      {notice && <p className="state" role="status">{notice}</p>}
    </div>
  );
}
