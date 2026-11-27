/**
 * A probable site (doc 198 §18.11): its pages name the company but do not
 * carry its registry id, so it may be a namesake's. It is SHOWN with what was
 * read on it, and nothing of it is used before the person says « this is
 * their site ». « Not them » throws the read away.
 */
import { openExternal } from '../data/host';
import { probableSite } from '../model/prospect';
import type { Prospect } from '../model/types';
import { useI18n } from '../i18n';

interface Props {
  prospect: Prospect;
  onConfirm(): void;
  onReject(): void;
}

/** The probable site of a company, its address and number as read, and the person's two answers. */
export function ProbableSite({ prospect, onConfirm, onReject }: Props) {
  const { t } = useI18n();
  const read = probableSite(prospect);
  if (!read) return null;
  const host = new URL(read.url).hostname;
  const mail = read.emails.find((e) => e.kind === 'generic' && !e.otherDomain)?.value;
  const phone = read.phones.find((x) => !x.legalPage)?.value;
  return (
    <div className="probable-site" role="group" aria-label={t('probable.title')}>
      <span className="lab">{t('probable.title')}</span>
      <button type="button" className="link" onClick={() => void openExternal(read.url).catch((err: unknown) => console.error('[prospection-crm] site not opened:', err))}>{host}</button>
      <span className="state warn">{read.named === 'nameAndCity' ? t('probable.nameAndCity') : t('probable.name')}</span>
      {(mail || phone) && <span className="mono">{[mail, phone].filter(Boolean).join(' · ')}</span>}
      <div className="code-entry">
        <button type="button" className="primary" onClick={onConfirm}>{t('probable.confirm')}</button>
        <button type="button" onClick={onReject}>{t('probable.reject')}</button>
      </div>
    </div>
  );
}
