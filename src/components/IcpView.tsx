/**
 * The Ideal Customer Profile screen (doc 198 §17): describe the client you
 * want, let ONE model call turn it into search criteria, correct them, save
 * the ICP, then either fill the search with it or hand it to the autopilot.
 */
import { useEffect, useState } from 'react';
import { COUNTRY_PACKS, packFor } from '../countries';
import { EMPTY_CRITERIA, icpPrompt, parseIcp, type Icp, type IcpCriteria } from '../model/icp';
import { languageName } from '../model/qualify';
import { estimateTokens } from '../model/sectorSearch';
import { newId } from '../model/prospect';
import type { Book } from '../data/useBook';
import { infer as hostInfer, inShell } from '../data/host';
import { useI18n } from '../i18n';
import { formatDate, modelFailureText } from './labels';
import { IcpEditor } from './IcpEditor';
import { AutopilotPanel } from './AutopilotPanel';

interface Draft {
  id?: string;
  name: string;
  description: string;
  criteria: IcpCriteria;
  why?: string;
}

const blank = (): Draft => ({ name: '', description: '', criteria: structuredClone(EMPTY_CRITERIA) });

interface Props {
  book: Book;
  onApply(criteria: IcpCriteria): void;
  onShowBoard(): void;
  /** Injected by tests; the host's model otherwise. */
  infer?: (prompt: string, maxTokens: number) => Promise<string>;
  embedded?: boolean;
}

/** The Ideal client tab: describe, build with the model, correct, save, apply, autopilot. */
export function IcpView({ book, onApply, onShowBoard, infer = hostInfer, embedded = inShell() }: Props) {
  const { t, tc, lang } = useI18n();
  const pack = packFor(book.settings.country) ?? COUNTRY_PACKS[0];
  const saved = book.settings.icps.filter((i) => i.country === pack.code);
  const [draft, setDraft] = useState<Draft>(() => (saved[0] ? { ...structuredClone(saved[0]) } : blank()));
  // Mounted before the book loads (kept alive across tabs): the first saved ICP is
  // shown when the book arrives, unless the person already started a new one.
  const firstSaved = saved[0]?.id;
  useEffect(() => {
    if (!firstSaved) return;
    setDraft((d) => (d.id || d.description.trim() || d.name.trim() ? d : { ...structuredClone(saved.find((s) => s.id === firstSaved)!) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the first saved ICP changes
  }, [firstSaved]);
  const [building, setBuilding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canSave = book.status.kind === 'ready';

  const prompt = draft.description.trim() ? icpPrompt(draft.description, book.settings.offer, pack, languageName(lang)) : '';

  async function build() {
    setBuilding(true);
    setError(null);
    setNotice(null);
    try {
      const r = parseIcp(await infer(prompt, 1200), pack);
      // A rebuild replaces the reasons: the last build's why never stays beside new criteria.
      setDraft(({ why: _old, ...d }) => ({ ...d, criteria: r.criteria, ...(r.why ? { why: r.why } : {}) }));
      setNotice(r.cut ? t('icp.cut') : r.dropped ? tc('icp.dropped', r.dropped) : t('icp.built'));
    } catch (err) {
      console.error('[prospection-crm] ICP build failed:', err);
      const code = err instanceof Error ? err.message : String(err);
      setError(modelFailureText(t, code) ?? t('suggest.error', { detail: code }));
    } finally {
      setBuilding(false);
    }
  }

  async function save() {
    const name = draft.name.trim() || draft.description.trim().slice(0, 40);
    if (!name) return;
    const icp: Icp = {
      id: draft.id ?? newId(), name, description: draft.description.trim(), country: pack.code,
      criteria: draft.criteria, ...(draft.why ? { why: draft.why } : {}), updatedAt: new Date().toISOString(),
    };
    try {
      setError(null);
      const others = book.settings.icps.filter((i) => i.id !== icp.id);
      await book.saveBookSettings({ ...book.settings, icps: [...others, icp] });
      setDraft({ ...structuredClone(icp) });
      setNotice(t('icp.saved'));
    } catch (err) {
      console.error('[prospection-crm] ICP not saved:', err);
      const code = err instanceof Error ? err.message : String(err);
      setError(code === 'SETTINGS_UNREADABLE' ? t('settings.unreadable') : t('settings.saveError', { detail: code }));
    }
  }

  async function remove(id: string) {
    try {
      setError(null);
      await book.saveBookSettings({ ...book.settings, icps: book.settings.icps.filter((i) => i.id !== id) });
      setDraft(blank());
    } catch (err) {
      console.error('[prospection-crm] ICP not removed:', err);
      setError(t('settings.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <div className="icp">
      <section className="card panel">
        <span className="lab">01 · {t('icp.mine')}</span>
        <div className="tiles">
          {saved.map((i) => (
            <button key={i.id} type="button" className={`chip-tile ${draft.id === i.id ? 'chosen' : ''}`} onClick={() => setDraft({ ...structuredClone(i) })}
              title={`${i.description}\n${formatDate(lang, i.updatedAt)}`}>{i.name}</button>
          ))}
          <button type="button" className={`chip-tile ${!draft.id ? 'chosen' : ''}`} onClick={() => setDraft(blank())}>{t('icp.new')}</button>
        </div>
      </section>

      <section className="card panel">
        <span className="lab">02 · {t('icp.describe')}</span>
        <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder={t('icp.name')} aria-label={t('icp.name')} />
        <textarea rows={4} value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          placeholder={t('icp.placeholder')} aria-label={t('icp.placeholder')} />
        <div className="code-entry">
          <button type="button" className="primary" disabled={!embedded || !prompt || building} onClick={() => void build()}>{t('icp.build')}</button>
          {prompt && <span className="lab">{t('suggest.cost', { tokens: estimateTokens(prompt) })}</span>}
          {prompt && <span className="lab">{t('icp.localContext')}</span>}
          {!embedded && <span className="state">{t('suggest.noHost')}</span>}
        </div>
        {building && <p className="state" role="status">{t('suggest.asking')}</p>}
        {draft.why && <p className="state ok">{draft.why}</p>}
        {notice && <p className="state" role="status">{notice}</p>}
        {error && <p className="state error" role="alert">{error}</p>}
      </section>

      <section className="card panel full">
        <span className="lab">03 · {t('icp.criteria')}</span>
        <IcpEditor pack={pack} value={draft.criteria} onChange={(criteria) => setDraft(({ why: _old, ...d }) => ({ ...d, criteria }))} />
        <div className="code-entry">
          <button type="button" disabled={!canSave || !(draft.name.trim() || draft.description.trim())} onClick={() => void save()}>{t('icp.save')}</button>
          <button type="button" onClick={() => onApply(draft.criteria)}>{t('icp.apply')}</button>
          {draft.id && <button type="button" onClick={() => void remove(draft.id!)}>{t('icp.delete')}</button>}
        </div>
      </section>

      <AutopilotPanel book={book} pack={pack} criteria={draft.criteria} onShowBoard={onShowBoard} infer={infer} embedded={embedded} />
    </div>
  );
}
