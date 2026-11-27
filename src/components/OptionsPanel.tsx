/**
 * The registry's extra filters, folded under "More options" (doc 198 §13):
 * company category, legal form, certifications, postal codes, turnover, net
 * income, biggest first. Only what the country's pack supports is shown.
 * Plus two display filters that never reach the registry.
 */
import { useState } from 'react';
import { COMPANY_CATEGORIES, type CountryPack } from '../countries/types';
import { activeCount, parsePostalCodes, parseThousands, type SearchOptions } from '../model/searchOptions';
import { useI18n } from '../i18n';

const toggle = <V,>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function OptionsPanel({ pack, value, onChange }: { pack: CountryPack; value: SearchOptions; onChange(o: SearchOptions): void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [postalText, setPostalText] = useState(value.postalCodes.join(' '));
  const [badPostal, setBadPostal] = useState<string[]>([]);
  const n = activeCount(value);
  const set = (patch: Partial<SearchOptions>) => onChange({ ...value, ...patch });

  const money = (key: 'turnoverMin' | 'turnoverMax' | 'netIncomeMin', label: string) => (
    <label className="money">
      <span className="lab">{label}</span>
      <input inputMode="decimal" defaultValue={value[key] !== undefined ? String(value[key]! / 1000) : ''}
        onChange={(e) => set({ [key]: parseThousands(e.target.value) })} aria-label={label} />
      <span className="lab">{t('options.thousands', { currency: pack.currency })}</span>
    </label>
  );

  return (
    <div className="options">
      <button type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
        {open ? t('options.close') : t('options.open')}{n ? ` · ${n}` : ''}
      </button>
      {open && (
        <div className="options-grid">
          {pack.supports.companyCategories && (
            <div className="field-row">
              <span className="lab">{t('options.category')}</span>
              <div className="tiles">
                {COMPANY_CATEGORIES.map((c) => (
                  <button key={c} type="button" className={`chip-tile ${value.companyCategories.includes(c) ? 'chosen' : ''}`}
                    onClick={() => set({ companyCategories: toggle(value.companyCategories, c) })} title={t(`category.${c}.hint`)}>
                    {t(`category.${c}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {pack.legalForms.length > 0 && (
            <div className="field-row">
              <span className="lab">{t('options.legalForm')}</span>
              <div className="tiles">
                {pack.legalForms.map((f) => (
                  <button key={f.id} type="button" className={`chip-tile ${value.legalFormIds.includes(f.id) ? 'chosen' : ''}`}
                    onClick={() => set({ legalFormIds: toggle(value.legalFormIds, f.id) })}>
                    {t(f.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {pack.labels.length > 0 && (
            <div className="field-row">
              <span className="lab">{t('options.labels')}</span>
              <div className="tiles">
                {pack.labels.map((l) => (
                  <button key={l.id} type="button" className={`chip-tile ${value.labelIds.includes(l.id) ? 'chosen' : ''}`}
                    onClick={() => set({ labelIds: toggle(value.labelIds, l.id) })}>
                    {t(l.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {pack.supports.postalCodes && (
            <div className="field-row">
              <span className="lab">{t('options.postalCodes')}</span>
              <input value={postalText} placeholder="69003 69007" aria-label={t('options.postalCodes')}
                onChange={(e) => { setPostalText(e.target.value); const p = parsePostalCodes(e.target.value); setBadPostal(p.bad); set({ postalCodes: p.codes }); }} />
              {badPostal.length > 0 && <span className="state error">{t('options.badPostal', { codes: badPostal.join(' ') })}</span>}
            </div>
          )}
          {(pack.supports.turnover || pack.supports.netIncome) && (
            <div className="field-row">
              <span className="lab">{t('options.money')}</span>
              <div className="code-entry">
                {pack.supports.turnover && money('turnoverMin', t('options.turnoverMin'))}
                {pack.supports.turnover && money('turnoverMax', t('options.turnoverMax'))}
                {pack.supports.netIncome && money('netIncomeMin', t('options.netIncomeMin'))}
              </div>
            </div>
          )}
          <div className="field-row">
            <span className="lab">{t('options.display')}</span>
            <div className="tiles">
              {pack.supports.sortBySize && (
                <button type="button" className={`chip-tile ${value.sortBySize ? 'chosen' : ''}`} onClick={() => set({ sortBySize: !value.sortBySize })}>
                  {t('options.sortBySize')}
                </button>
              )}
              <button type="button" className={`chip-tile ${value.hideOptedOut ? 'chosen' : ''}`} onClick={() => set({ hideOptedOut: !value.hideOptedOut })}>
                {t('options.hideOptedOut')}
              </button>
              <button type="button" className={`chip-tile ${value.hideInBook ? 'chosen' : ''}`} onClick={() => set({ hideInBook: !value.hideInBook })}>
                {t('options.hideInBook')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
