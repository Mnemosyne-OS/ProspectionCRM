/**
 * One company: registry facts with their source, what the person typed, where
 * it stands, its history and its next follow-up (doc 198 §5, §10).
 * Every change is saved before it shows; a failed save is said, never hidden.
 */
import { useRef, useState } from 'react';
import { packFor } from '../countries';
import { effectiveStage, findPipeline } from '../model/pipeline';
import { addActivity, moveToStage, setContact, setFollowUp, setLifecycle, type ContactField } from '../model/prospect';
import { ACTIVITY_KINDS, LIFECYCLES, type ActivityKind, type Prospect } from '../model/types';
import type { Book } from '../data/useBook';
import { addFollowUpToAgenda } from '../data/host';
import { useI18n } from '../i18n';
import { formatAmount, formatDate, nameOf } from './labels';
import { SiteSection } from './SiteSection';
import { QualifySection } from './QualifySection';
import { LicenceSection } from './LicenceSection';
import { ExternalLink } from './ExternalLink';

interface Props {
  book: Book;
  prospect: Prospect;
  onClose(): void;
}

const CONTACT_FIELDS: ContactField[] = ['contactName', 'email', 'phone', 'website'];

export function ProspectSheet({ book, prospect: p, onClose }: Props) {
  const { t, lang } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [kind, setKind] = useState<ActivityKind>('note');
  const [followDate, setFollowDate] = useState(p.followUp?.date ?? '');
  const [planning, setPlanning] = useState(false);
  /** Read by the guard: the state above is stale for a second click in the same tick. */
  const planningNow = useRef(false);
  const pack = packFor(p.company.country);
  const pipeline = findPipeline(book.settings, p.pipelineId);
  const stage = effectiveStage(pipeline, p.stageId);
  const c = p.company;
  const sectorLabel = c.sector && pack ? pack.sectorLabel(c.sector.code) : undefined;

  async function commit(next: Prospect) {
    if (next === p) return;
    try {
      setError(null);
      await book.save(next);
    } catch (err) {
      console.error('[prospection-crm] save failed:', err);
      setError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function planFollowUp() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(followDate) || planningNow.current) return;
    // One at a time: a second click while the agenda answers would make a second event.
    planningNow.current = true;
    setPlanning(true);
    setInfo(null);
    let inAgenda = false;
    try {
      inAgenda = (await addFollowUpToAgenda(followDate, t('sheet.agendaTitle', { name: c.name }))) > 0;
    } catch (err) {
      console.warn('[prospection-crm] agenda refused:', err);
    }
    try {
      setError(null);
      // The agenda may take a permission dialog: the record is changed as it is now, not as it was.
      await book.update(p.id, (x) => setFollowUp(x, { date: followDate, ...(inAgenda ? { inAgenda: true } : {}) }));
      setInfo(inAgenda ? t('sheet.inAgenda') : t('sheet.bookOnly'));
    } catch (err) {
      console.error('[prospection-crm] follow-up not saved:', err);
      setError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    } finally {
      planningNow.current = false;
      setPlanning(false);
    }
  }

  const facts: [string, string | undefined][] = [
    [pack ? t(pack.registryIdKey) : t('sheet.registryId'), c.registryId],
    [t('sheet.sector'), c.sector ? `${c.sector.code}${sectorLabel ? ` ${sectorLabel}` : ''}` : undefined],
    [t('sheet.size'), c.size ? t(`size.${c.size.band}`) : undefined],
    [t('sheet.headOffice'), c.address],
    [t('sheet.site'), c.site ? c.site.address ?? c.site.region.label : undefined],
    [t('sheet.created'), c.createdOn ? formatDate(lang, c.createdOn) : undefined],
    [t('sheet.turnover'), c.turnover && pack ? `${formatAmount(lang, c.turnover.amount, pack.currency)} (${c.turnover.year})` : undefined],
  ];

  return (
    <aside className="sheet card" aria-label={c.name}>
      <header className="sheet-head">
        <h2>{c.name}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('sheet.close')} title={t('sheet.close')}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" /></svg>
        </button>
      </header>
      {error && <p className="state error" role="alert">{error}</p>}

      <div className="segmented" role="radiogroup" aria-label={t('board.lifecycle')}>
        {LIFECYCLES.map((l) => (
          <button key={l} role="radio" aria-checked={p.lifecycle === l} className={p.lifecycle === l ? 'chosen' : ''} onClick={() => void commit(setLifecycle(p, l))}>
            {t(`lifecycle.${l}`)}
          </button>
        ))}
      </div>

      <div className="field-row">
        <span className="lab">{t('sheet.stage')}</span>
        <div className="code-entry">
          <select value={p.pipelineId} onChange={(e) => { const np = findPipeline(book.settings, e.target.value); void commit(moveToStage(p, np, np.stages[0].id)); }} aria-label={t('search.pipeline')}>
            {book.settings.pipelines.map((x) => <option key={x.id} value={x.id}>{nameOf(t, x)}</option>)}
          </select>
          <select value={stage.id} onChange={(e) => void commit(moveToStage(p, pipeline, e.target.value))} aria-label={t('sheet.stage')}>
            {pipeline.stages.map((s) => <option key={s.id} value={s.id}>{nameOf(t, s)}</option>)}
          </select>
        </div>
      </div>

      <section>
        <span className="lab">{t('sheet.facts')}</span>
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>
          ))}
        </dl>
        {c.officers.length > 0 && (
          <ul className="officers">
            {c.officers.map((o, i) => <li key={i}><span className="lab">{o.role}</span> {o.name ?? '—'}</li>)}
          </ul>
        )}
        <p className="source">
          {t('sheet.source', { registry: t(p.provenance.registry), date: formatDate(lang, p.provenance.at) })}
          {p.provenance.url && <> · <ExternalLink href={p.provenance.url}>{t('sheet.checkSource')} ↗</ExternalLink></>}
        </p>
      </section>

      <section>
        <span className="lab">{t('sheet.contact')}</span>
        <div className="contact-grid">
          {CONTACT_FIELDS.map((f) => (
            <label key={`${p.id}-${f}-${p[f] ?? ""}`}>
              <span className="lab">{t(`contact.${f}`)}</span>
              <input defaultValue={p[f] ?? ''} onBlur={(e) => { if ((p[f] ?? '') !== e.target.value.trim()) void commit(setContact(p, f, e.target.value)); }} />
            </label>
          ))}
        </div>
      </section>

      <SiteSection book={book} prospect={p} />

      <QualifySection book={book} prospect={p} />

      <LicenceSection book={book} prospect={p} />

      <section>
        <span className="lab">{t('sheet.followUp')}</span>
        <div className="code-entry">
          <input type="date" value={followDate} onChange={(e) => setFollowDate(e.target.value)} disabled={p.lifecycle === 'doNotContact'} aria-label={t('sheet.followUp')} />
          <button type="button" disabled={!followDate || planning || p.lifecycle === 'doNotContact'} onClick={() => void planFollowUp()}>{t('sheet.plan')}</button>
          {p.followUp && <button type="button" onClick={() => { setFollowDate(''); void commit(setFollowUp(p, undefined)); }}>{t('sheet.done')}</button>}
        </div>
        {p.lifecycle === 'doNotContact' && <p className="state">{t('sheet.noFollowUp')}</p>}
        {info && <p className="state" role="status">{info}</p>}
      </section>

      <section>
        <span className="lab">{t('sheet.history')}</span>
        <div className="code-entry">
          <select value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)} aria-label={t('sheet.kind')}>
            {ACTIVITY_KINDS.map((k) => <option key={k} value={k}>{t(`activity.${k}`)}</option>)}
          </select>
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('sheet.notePlaceholder')} aria-label={t('sheet.notePlaceholder')}
            onKeyDown={(e) => { if (e.key === 'Enter' && draft.trim()) { void commit(addActivity(p, kind, draft)); setDraft(''); } }} />
          <button type="button" disabled={!draft.trim()} onClick={() => { void commit(addActivity(p, kind, draft)); setDraft(''); }}>{t('sheet.addNote')}</button>
        </div>
        <ul className="history">
          {p.activities.map((a) => (
            <li key={a.id}><span className="lab">{formatDate(lang, a.at)} · {t(`activity.${a.kind}`)}</span> {a.text}</li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
