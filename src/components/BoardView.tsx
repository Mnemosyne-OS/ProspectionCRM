/**
 * One pipeline as columns of stages (doc 198 §10). A card moves from its sheet
 * or with the arrows on the card; the board itself never writes anything else.
 * Do-not-contact companies leave the columns and are counted apart.
 */
import { useMemo, useState } from 'react';
import { effectiveStage, findPipeline } from '../model/pipeline';
import { moveToStage } from '../model/prospect';
import type { Lifecycle, Prospect } from '../model/types';
import type { Book } from '../data/useBook';
import { useI18n } from '../i18n';
import { formatDate, nameOf } from './labels';

interface Props {
  book: Book;
  onOpen(id: string): void;
}

export function BoardView({ book, onOpen }: Props) {
  const { t, tc, lang } = useI18n();
  const [pipelineId, setPipelineId] = useState(book.settings.pipelines[0]?.id);
  const [showLife, setShowLife] = useState<Lifecycle>('prospect');
  const [error, setError] = useState<string | null>(null);
  const pipeline = findPipeline(book.settings, pipelineId);

  const inPipeline = useMemo(
    () => [...book.prospects.values()].filter((p) => findPipeline(book.settings, p.pipelineId).id === pipeline.id),
    [book.prospects, book.settings, pipeline.id],
  );
  const counts = useMemo(() => {
    const c: Record<Lifecycle, number> = { prospect: 0, client: 0, doNotContact: 0 };
    for (const p of inPipeline) c[p.lifecycle]++;
    return c;
  }, [inPipeline]);
  const shown = inPipeline.filter((p) => p.lifecycle === showLife);

  async function step(p: Prospect, delta: number) {
    const i = pipeline.stages.findIndex((s) => s.id === effectiveStage(pipeline, p.stageId).id);
    const target = pipeline.stages[i + delta];
    if (!target) return;
    try {
      setError(null);
      await book.save(moveToStage(p, pipeline, target.id));
    } catch (err) {
      console.error('[prospection-crm] move failed:', err);
      setError(t('board.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <div className="board">
      <header className="board-head">
        <div className="segmented" role="tablist" aria-label={t('board.pipelines')}>
          {book.settings.pipelines.map((p) => (
            <button key={p.id} role="tab" aria-selected={p.id === pipeline.id} className={p.id === pipeline.id ? 'chosen' : ''} onClick={() => setPipelineId(p.id)}>
              {nameOf(t, p)}
            </button>
          ))}
        </div>
        <div className="segmented" role="tablist" aria-label={t('board.lifecycle')}>
          {(['prospect', 'client', 'doNotContact'] as const).map((l) => (
            <button key={l} role="tab" aria-selected={l === showLife} className={l === showLife ? 'chosen' : ''} onClick={() => setShowLife(l)}>
              {t(`lifecycle.${l}`)} <span className="count">{counts[l]}</span>
            </button>
          ))}
        </div>
      </header>
      {error && <p className="state error" role="alert">{error}</p>}
      {inPipeline.length === 0 ? (
        <p className="state">{t('board.empty')}</p>
      ) : (
        <div className="columns">
          {pipeline.stages.map((stage, i) => {
            const cards = shown.filter((p) => effectiveStage(pipeline, p.stageId).id === stage.id);
            return (
              <section key={stage.id} className="card column" aria-label={nameOf(t, stage)}>
                <header>
                  <span className="lab">{String(i + 1).padStart(2, '0')} · {nameOf(t, stage)}</span>
                  <span className="lab count">{cards.length}</span>
                </header>
                <ul>
                  {cards.map((p) => (
                    <li key={p.id} className="card">
                      <button type="button" className="card-open" onClick={() => onOpen(p.id)}>
                        <strong>{p.company.name}</strong>
                        <span className="meta">{[p.company.city, p.company.size ? t(`size.${p.company.size.band}`) : null].filter(Boolean).join(' · ')}</span>
                        {p.followUp && <span className="meta follow">{t('board.followUp', { date: formatDate(lang, p.followUp.date) })}</span>}
                        {(p.qualification || p.licences.length > 0) && (
                          <span className="meta">{p.qualification ? <span className="score">{"★".repeat(p.qualification.score)}</span> : null}{p.qualification && p.licences.length ? " · " : ""}{p.licences.length ? tc("licence.count", p.licences.length) : ""}</span>
                        )}
                      </button>
                      <div className="card-move">
                        <button type="button" disabled={i === 0} onClick={() => void step(p, -1)} aria-label={t('board.back')} title={t('board.back')}>‹</button>
                        <button type="button" disabled={i === pipeline.stages.length - 1} onClick={() => void step(p, 1)} aria-label={t('board.forward')} title={t('board.forward')}>›</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      <p className="lab">{tc('board.total', inPipeline.length)}</p>
    </div>
  );
}
