/**
 * The campaign's chat (doc 198 §18): three questions, then one analysis.
 *
 *   1. what is sold;
 *   2. who the ideal client is;
 *   3. where to look: the whole country, regions, or a radius around a place.
 *
 * The questions are written here, not asked by a model: one model call turns
 * the answers into registry criteria (icp.ts), with its size shown before the
 * click. A model call per turn would resend the whole sector nomenclature
 * each time. An answer already given is a bubble the person clicks to change.
 */
import { useEffect, useRef, useState } from 'react';
import { MapPin, Search, Send, X } from 'lucide-react';
import type { CountryPack, Place } from '../../countries/types';
import { RADIUS_CHOICES_KM, regionsZone, SCAN_SIZES, zoneReady, type Zone } from '../../model/campaign';
import type { CostTally } from '../../model/callCost';
import { cutNotice, type IcpCriteria, type IcpCut } from '../../model/icp';
import type { SavedSectorGroup } from '../../model/types';
import { useI18n } from '../../i18n';
import { registryErrorText, zoneLabel } from '../labels';
import { ModelPicker } from '../ModelPicker';
import { SectorPicker } from '../SectorPicker';
import { CostNote } from './CostNote';

export interface Brief {
  offer: string;
  target: string;
  zone?: Zone;
}

export type Analysis =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'failed'; error: string }
  | { state: 'done'; criteria: IcpCriteria; why?: string; dropped: number; byHand?: boolean; cut?: IcpCut };

interface ZoneProps {
  pack: CountryPack;
  initial?: Zone;
  onDone(zone: Zone): void;
}

/** The third answer: tiles for the kind of zone, then its regions or its place and radius. */
function ZonePicker({ pack, initial, onDone }: ZoneProps) {
  const { t } = useI18n();
  const [kind, setKind] = useState<Zone['kind'] | null>(initial?.kind ?? null);
  const [areas, setAreas] = useState<string[]>(initial?.kind === 'regions' ? initial.areaCodes : []);
  const [query, setQuery] = useState(initial?.kind === 'near' ? initial.place.label : '');
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [place, setPlace] = useState<Place | null>(initial?.kind === 'near' ? initial.place : null);
  const [radius, setRadius] = useState<number>(initial?.kind === 'near' ? initial.radiusKm : 20);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const maxRadius = pack.near?.maxRadiusKm ?? 0;

  useEffect(() => () => ctrl.current?.abort(), []);

  async function lookUp() {
    if (!pack.near || query.trim().length < 2) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setLooking(true);
    setError(null);
    try {
      const found = await pack.near.geocode(query, c.signal);
      if (c.signal.aborted) return;
      setPlaces(found);
      if (found.length === 1) setPlace(found[0]);
    } catch (err) {
      if (c.signal.aborted) return;
      console.error('[prospection-crm] place lookup failed:', err);
      setError(registryErrorText(t, err));
    } finally {
      if (ctrl.current === c) setLooking(false);
    }
  }

  const kinds: Zone['kind'][] = ['country', 'regions', ...(pack.near ? (['near'] as const) : [])];
  const zone: Zone | undefined = kind === 'country' ? { kind: 'country' }
    : kind === 'regions' ? regionsZone(areas, pack)
    : kind === 'near' && place ? { kind: 'near', place, radiusKm: radius }
    : undefined;

  return (
    <div className="zone-picker">
      <div className="tiles">
        {kinds.map((k) => (
          <button key={k} type="button" className={`chip-tile${kind === k ? ' chosen' : ''}`} onClick={() => { setKind(k); if (k === 'country') onDone({ kind: 'country' }); }}>
            {k === 'country' ? t('zone.country', { country: t(pack.labelKey) }) : t(`zone.${k}`)}
          </button>
        ))}
      </div>

      {kind === 'regions' && (
        <div className="tiles small">
          {pack.areas.map((a) => (
            <button key={a.code} type="button" className={`chip${areas.includes(a.code) ? ' chosen' : ''}`} aria-pressed={areas.includes(a.code)}
              onClick={() => setAreas((list) => (list.includes(a.code) ? list.filter((x) => x !== a.code) : [...list, a.code]))}>
              {a.label}
            </button>
          ))}
        </div>
      )}

      {kind === 'near' && (
        <>
          <form className="code-entry" onSubmit={(e) => { e.preventDefault(); void lookUp(); }}>
            <input value={query} onChange={(e) => { setQuery(e.target.value); setPlace(null); }} placeholder={t('zone.placeHint')} aria-label={t('zone.place')} />
            <button type="submit" className="icon-btn" disabled={looking || query.trim().length < 2} title={t('zone.find')} aria-label={t('zone.find')}><Search aria-hidden="true" /></button>
          </form>
          {looking && <p className="state" role="status">{t('zone.looking')}</p>}
          {error && <p className="state error" role="alert">{error}</p>}
          {places && !places.length && !looking && <p className="state warn">{t('zone.noPlace')}</p>}
          {places && places.length > 0 && (
            <div className="tiles small">
              {places.map((p) => (
                <button key={`${p.label}-${p.point.lat}-${p.point.lon}`} type="button" className={`chip${place === p ? ' chosen' : ''}`} aria-pressed={place === p} onClick={() => setPlace(p)}>
                  <MapPin aria-hidden="true" /> {p.label}{p.context ? ` · ${p.context}` : ''}
                </button>
              ))}
            </div>
          )}
          <div className="field-row">
            <span className="lab">{t('zone.radius')}</span>
            <div className="code-entry">
              <div className="segmented">
                {RADIUS_CHOICES_KM.filter((km) => km <= maxRadius).map((km) => (
                  <button key={km} type="button" className={radius === km ? 'chosen' : ''} onClick={() => setRadius(km)}>{t('zone.km', { km })}</button>
                ))}
              </div>
              <input type="number" min={1} max={maxRadius} value={radius} aria-label={t('zone.radius')}
                onChange={(e) => setRadius(Math.min(maxRadius, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
            </div>
          </div>
        </>
      )}

      {kind && kind !== 'country' && (
        <button type="button" className="primary" disabled={!zoneReady(zone, pack)} onClick={() => zone && onDone(zone)}>{t('chat.confirm')}</button>
      )}
    </div>
  );
}

interface Props {
  pack: CountryPack;
  brief: Brief;
  onBrief(next: Brief): void;
  analysis: Analysis;
  /** Estimated size of the analysis call, shown before the click. */
  analysisTokens: number;
  /** What the last analysis really cost, as far as the host said (§18.8). */
  spent: CostTally;
  /** False outside the shell: no model to ask. */
  canInfer: boolean;
  onAnalyse(): void;
  onCriteria(criteria: IcpCriteria, byHand?: boolean): void;
  savedGroups: SavedSectorGroup[];
  scanSize: number;
  onScanSize(n: number): void;
  onScan(): void;
  scanning: boolean;
  /** The criteria and the zone together can run a search. */
  canScan: boolean;
}

/** The three questions, the analysis and the launch of the scan. */
export function ChatWidget({ pack, brief, onBrief, analysis, analysisTokens, spent, canInfer, onAnalyse, onCriteria, savedGroups, scanSize, onScanSize, onScan, scanning, canScan }: Props) {
  const { t, tc } = useI18n();
  const [editing, setEditing] = useState<'offer' | 'target' | 'zone' | null>(null);
  const [byHand, setByHand] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const asking: 'offer' | 'target' | 'zone' | null = editing
    ?? (!brief.offer ? 'offer' : !brief.target ? 'target' : !zoneReady(brief.zone, pack) ? 'zone' : null);
  const locked = analysis.state === 'running' || scanning;

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asking, analysis.state, byHand]);

  const bubble = (key: 'offer' | 'target', value: string) => (
    <button type="button" className="bubble me" disabled={locked} title={t('chat.change')} onClick={() => setEditing(key)}>{value}</button>
  );
  const done = analysis.state === 'done' ? analysis : null;
  const criteria = done?.criteria;
  const drop = (patch: Partial<IcpCriteria>) => criteria && onCriteria({ ...criteria, ...patch }, done?.byHand);

  return (
    <div className="chat">
      <div className="thread" aria-live="polite">
        <p className="bubble bot">{t('chat.q.offer')}</p>
        {brief.offer && asking !== 'offer' && bubble('offer', brief.offer)}

        {brief.offer && asking !== 'offer' && <p className="bubble bot">{t('chat.q.target')}</p>}
        {brief.target && asking !== 'offer' && asking !== 'target' && bubble('target', brief.target)}

        {brief.offer && brief.target && asking !== 'offer' && asking !== 'target' && (
          <>
            <p className="bubble bot">{t('chat.q.zone')}</p>
            {asking === 'zone'
              ? <ZonePicker pack={pack} initial={brief.zone} onDone={(zone) => { onBrief({ ...brief, zone }); setEditing(null); }} />
              : brief.zone && <button type="button" className="bubble me" disabled={locked} title={t('chat.change')} onClick={() => setEditing('zone')}>{zoneLabel(t, brief.zone, pack)}</button>}
          </>
        )}

        {/* Beside the button that spends: which model answers, for the whole app (§18.10). */}
        {!asking && !byHand && (analysis.state === 'idle' || analysis.state === 'failed') && <ModelPicker embedded={canInfer} />}
        {!asking && analysis.state === 'idle' && !byHand && (
          <div className="bubble bot action">
            {canInfer
              ? <button type="button" className="primary" onClick={onAnalyse}>{t('chat.analyse')}</button>
              : <span className="state">{t('suggest.noHost')}</span>}
            {canInfer && <span className="lab">{t('chat.estimate', { tokens: analysisTokens })}</span>}
            <button type="button" className="link" onClick={() => setByHand(true)}>{t('chat.byHand')}</button>
          </div>
        )}
        {analysis.state === 'running' && <p className="bubble bot thinking" role="status">{t('chat.analysing')}<span className="dots" aria-hidden="true"><i /><i /><i /></span></p>}
        {analysis.state === 'failed' && (
          <div className="bubble bot action">
            <span className="state error" role="alert">{t('chat.failed', { detail: analysis.error })}</span>
            <button type="button" onClick={onAnalyse}>{t('chat.retry')}</button>
            <button type="button" className="link" onClick={() => setByHand(true)}>{t('chat.byHand')}</button>
          </div>
        )}
        <CostNote tally={spent} />

        {!asking && byHand && (
          <div className="bubble bot wide">
            <SectorPicker pack={pack} selected={criteria?.sectorCodes ?? []} saved={savedGroups}
              onChange={(codes) => onCriteria({ ...(criteria ?? { sectorCodes: [], sizeBands: [], regionCodes: [], companyCategories: [], legalFormIds: [], labelIds: [] }), sectorCodes: codes }, true)} />
            <button type="button" className="link" onClick={() => setByHand(false)}>{t('chat.byHandClose')}</button>
          </div>
        )}

        {!asking && done && criteria && (
          <div className="bubble bot wide">
            {done.why && <p className="why">{done.why}</p>}
            <div className="tiles small">
              {criteria.sectorCodes.map((code) => (
                <span key={code} className="chip chosen">
                  <span className="mono">{code}</span> {pack.sectorLabel(code) ?? ''}
                  <button type="button" className="chip-x" disabled={locked} aria-label={t('chat.remove', { what: code })} onClick={() => drop({ sectorCodes: criteria.sectorCodes.filter((c) => c !== code) })}><X aria-hidden="true" /></button>
                </span>
              ))}
              {criteria.sizeBands.map((b) => (
                <span key={b} className="chip chosen">
                  {t(`size.${b}`)}
                  <button type="button" className="chip-x" disabled={locked} aria-label={t('chat.remove', { what: t(`size.${b}`) })} onClick={() => drop({ sizeBands: criteria.sizeBands.filter((x) => x !== b) })}><X aria-hidden="true" /></button>
                </span>
              ))}
              {criteria.companyCategories.map((c) => (
                <span key={c} className="chip chosen">
                  {t(`category.${c}`)}
                  <button type="button" className="chip-x" disabled={locked} aria-label={t('chat.remove', { what: t(`category.${c}`) })} onClick={() => drop({ companyCategories: criteria.companyCategories.filter((x) => x !== c) })}><X aria-hidden="true" /></button>
                </span>
              ))}
            </div>
            {done.dropped > 0 && <p className="state warn">{tc('icp.dropped', done.dropped)}</p>}
            {/* A cut answer makes the scan wider than what was described: said, with what was not read. */}
            {cutNotice(done.cut) === 'sectors' && <p className="state warn" role="status">{t('chat.cutSectors')}</p>}
            {cutNotice(done.cut) === 'sizes' && <p className="state warn" role="status">{t('chat.cutSizes')}</p>}
            {!canScan && <p className="state warn">{t('chat.needSector')}</p>}
            <div className="field-row">
              <span className="lab">{t('chat.howMany')}</span>
              <div className="segmented">
                {SCAN_SIZES.map((n) => <button key={n} type="button" className={scanSize === n ? 'chosen' : ''} disabled={locked} onClick={() => onScanSize(n)}>{n}</button>)}
              </div>
            </div>
            <button type="button" className="primary" disabled={scanning || !canScan} onClick={onScan}>
              {t('chat.scan')}
            </button>
          </div>
        )}
        <div ref={end} />
      </div>

      {(asking === 'offer' || asking === 'target') && (
        // Keyed by the question: each one gets a field of its own, born with the answer being changed
        // or empty. One shared field kept the last answer for a few milliseconds (seen in a browser).
        <Entry key={asking} initial={asking === 'offer' ? brief.offer : brief.target} label={t(`chat.q.${asking}`)} hint={t(`chat.hint.${asking}`)}
          onAnswer={(clean) => { onBrief({ ...brief, [asking]: clean }); setEditing(null); }} />
      )}
    </div>
  );
}

/** The field of one written question: Enter sends, Shift+Enter breaks the line. */
function Entry({ initial, label, hint, onAnswer }: { initial: string; label: string; hint: string; onAnswer(text: string): void }) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  const send = () => { if (text.trim()) onAnswer(text.trim()); };
  return (
    <form className="chat-entry" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea value={text} rows={2} autoFocus aria-label={label} placeholder={hint}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
      <button type="submit" className="icon-btn primary" disabled={!text.trim()} title={t('chat.send')} aria-label={t('chat.send')}><Send aria-hidden="true" /></button>
    </form>
  );
}
