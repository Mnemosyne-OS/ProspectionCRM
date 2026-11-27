/**
 * "Describe your target": one inference proposes sector codes, the person
 * ticks the ones to add (doc 198 §13). Never applied on its own. The catalogue
 * is narrowed locally first so the call stays small, and its size is shown
 * before the click.
 */
import { useMemo, useState } from 'react';
import type { CountryPack } from '../countries/types';
import { candidatesFor, estimateTokens, parseSuggestion, suggestionPrompt, type Suggestion } from '../model/sectorSearch';
import { infer as hostInfer, inShell } from '../data/host';
import { useI18n } from '../i18n';
import { modelFailureText } from './labels';

type Phase = { kind: 'idle' } | { kind: 'asking' } | { kind: 'error'; message: string } | { kind: 'done'; codes: Suggestion[]; dropped: number };

interface Props {
  pack: CountryPack;
  selected: string[];
  onAdd(codes: string[]): void;
  /** Injected by tests; the host's model otherwise. */
  infer?: (prompt: string) => Promise<string>;
  embedded?: boolean;
}

/** "Describe your target": one model call proposes sector codes the person ticks. */
export function SectorSuggest({ pack, selected, onAdd, infer = hostInfer, embedded = inShell() }: Props) {
  const { t, tc } = useI18n();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  const { prompt, truncated } = useMemo(() => {
    if (!description.trim()) return { prompt: '', truncated: false };
    const c = candidatesFor(pack.sectors, description);
    return { prompt: suggestionPrompt(description, c.lines, pack.sectorScheme), truncated: c.truncated };
  }, [pack, description]);

  async function ask() {
    setPhase({ kind: 'asking' });
    try {
      const answer = await infer(prompt);
      const parsed = parseSuggestion(answer, pack.sectors);
      setTicked(new Set(parsed.codes.map((c) => c.code).filter((c) => !selected.includes(c))));
      setPhase({ kind: 'done', ...parsed });
    } catch (err) {
      console.error('[prospection-crm] sector suggestion failed:', err);
      const code = err instanceof Error ? err.message : String(err);
      setPhase({ kind: 'error', message: modelFailureText(t, code) ?? t('suggest.error', { detail: code }) });
    }
  }

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)}>{t('suggest.open')}</button>;
  }

  return (
    <section className="suggest" aria-label={t('suggest.open')}>
      <span className="lab">{t('suggest.open')}</span>
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2}
        placeholder={t('suggest.placeholder')} aria-label={t('suggest.placeholder')} />
      <div className="code-entry">
        <button type="button" className="primary" disabled={!embedded || !description.trim() || phase.kind === 'asking'} onClick={() => void ask()}>
          {t('suggest.ask')}
        </button>
        {prompt && <span className="lab">{t('suggest.cost', { tokens: estimateTokens(prompt) })}</span>}
        {!embedded && <span className="state">{t('suggest.noHost')}</span>}
      </div>
      {truncated && <p className="lab">{t('suggest.truncated')}</p>}
      {phase.kind === 'asking' && <p className="state" role="status">{t('suggest.asking')}</p>}
      {phase.kind === 'error' && <p className="state error" role="alert">{phase.message}</p>}
      {phase.kind === 'done' && (
        <>
          {phase.codes.length === 0 && <p className="state">{t('suggest.none')}</p>}
          <ul className="sector-list">
            {phase.codes.map((s) => (
              <li key={s.code}>
                <label className={ticked.has(s.code) ? 'chosen' : ''}>
                  <input type="checkbox" checked={ticked.has(s.code) || selected.includes(s.code)} disabled={selected.includes(s.code)}
                    onChange={() => setTicked((x) => { const n = new Set(x); if (n.has(s.code)) n.delete(s.code); else n.add(s.code); return n; })} />
                  <span className="mono">{s.code}</span> {pack.sectorLabel(s.code)}
                  {s.why && <span className="meta"> · {s.why}</span>}
                </label>
              </li>
            ))}
          </ul>
          {phase.dropped > 0 && <p className="lab">{tc('suggest.dropped', phase.dropped)}</p>}
          {ticked.size > 0 && (
            <button type="button" onClick={() => { onAdd([...ticked]); setTicked(new Set()); }}>{tc('suggest.add', ticked.size)}</button>
          )}
        </>
      )}
    </section>
  );
}
