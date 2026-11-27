/**
 * What the model calls of one step really cost, in one line under its button
 * (doc 198 §18.8). Nothing before the first call ends. A debit and an estimate
 * are two parts of the line, and the calls with no amount are counted in it.
 */
import { formatUsd, type CostTally } from '../../model/callCost';
import { useI18n } from '../../i18n';

/** The cost line of one step of the campaign. */
export function CostNote({ tally }: { tally: CostTally }) {
  const { t, tc, lang } = useI18n();
  if (tally.calls === 0) return null;
  const parts = [tc('cost.calls', tally.calls)];
  if (tally.debited > 0) parts.push(t('cost.debited', { amount: formatUsd(tally.debitedUsd, lang) }));
  if (tally.estimated > 0) parts.push(t('cost.estimated', { amount: formatUsd(tally.estimatedUsd, lang) }));
  if (tally.local > 0) parts.push(tc('cost.local', tally.local));
  if (tally.unknown > 0) parts.push(tc('cost.unknown', tally.unknown));
  return <p className="lab cost-note">{parts.join(' · ')}</p>;
}
