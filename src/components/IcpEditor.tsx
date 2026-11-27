/**
 * The criteria of an ICP, edited by hand after the model proposed them
 * (doc 198 §17): sectors, staff, area, category, legal form, labels, turnover.
 * Same tiles and pickers as the search, so what is saved is what will run.
 */
import { COMPANY_CATEGORIES, SIZE_BANDS, type CountryPack } from '../countries/types';
import type { IcpCriteria } from '../model/icp';
import { parseThousands } from '../model/searchOptions';
import { useI18n } from '../i18n';
import { SectorPicker } from './SectorPicker';

const toggle = <V,>(list: V[], v: V) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The criteria of one ICP, edited with the same tiles as the search. */
export function IcpEditor({ pack, value, onChange }: { pack: CountryPack; value: IcpCriteria; onChange(c: IcpCriteria): void }) {
  const { t } = useI18n();
  const set = (patch: Partial<IcpCriteria>) => onChange({ ...value, ...patch });

  const money = (key: 'turnoverMin' | 'turnoverMax', label: string) => (
    <label className="money">
      <span className="lab">{label}</span>
      <input key={`${key}-${value[key] ?? ''}`} inputMode="decimal" defaultValue={value[key] !== undefined ? String(value[key]! / 1000) : ''} aria-label={label}
        onBlur={(e) => {
          const v = parseThousands(e.target.value);
          const next = { ...value };
          if (v === undefined) delete next[key];
          else next[key] = v;
          onChange(next);
        }} />
      <span className="lab">{t('options.thousands', { currency: pack.currency })}</span>
    </label>
  );

  return (
    <div className="icp-editor">
      <div className="field-row">
        <span className="lab">{t('search.sectors')}</span>
        <SectorPicker pack={pack} selected={value.sectorCodes} onChange={(sectorCodes) => set({ sectorCodes })} saved={[]} />
      </div>
      <div className="field-row">
        <span className="lab">{t('search.size')}</span>
        <div className="tiles">
          {SIZE_BANDS.map((b) => (
            <button key={b} type="button" className={`chip-tile ${value.sizeBands.includes(b) ? 'chosen' : ''}`} onClick={() => set({ sizeBands: toggle(value.sizeBands, b) })}>
              {t(`size.${b}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="field-row">
        <span className="lab">{t('search.regions')}</span>
        <div className="code-entry">
          {value.regionCodes.map((code) => (
            <button key={code} type="button" className="chip" onClick={() => set({ regionCodes: value.regionCodes.filter((x) => x !== code) })}>
              {code} {pack.regions.find((r) => r.code === code)?.label} ✕
            </button>
          ))}
          <select value="" aria-label={t('search.addArea')}
            onChange={(e) => { const a = pack.areas.find((x) => x.code === e.target.value); if (a) set({ regionCodes: [...new Set([...value.regionCodes, ...a.regionCodes])] }); }}>
            <option value="">{t('search.addArea')}</option>
            {pack.areas.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
          </select>
          <select value="" aria-label={t('search.addRegion')}
            onChange={(e) => { const v = e.target.value; if (v && !value.regionCodes.includes(v)) set({ regionCodes: [...value.regionCodes, v] }); }}>
            <option value="">{value.regionCodes.length ? t('search.addRegion') : t('search.allRegions')}</option>
            {pack.regions.map((r) => <option key={r.code} value={r.code}>{r.code} · {r.label}</option>)}
          </select>
        </div>
      </div>
      {pack.supports.companyCategories && (
        <div className="field-row">
          <span className="lab">{t('options.category')}</span>
          <div className="tiles">
            {COMPANY_CATEGORIES.map((c) => (
              <button key={c} type="button" className={`chip-tile ${value.companyCategories.includes(c) ? 'chosen' : ''}`} title={t(`category.${c}.hint`)}
                onClick={() => set({ companyCategories: toggle(value.companyCategories, c) })}>{t(`category.${c}`)}</button>
            ))}
          </div>
        </div>
      )}
      <div className="field-row">
        <span className="lab">{t('options.legalForm')}</span>
        <div className="tiles">
          {pack.legalForms.map((f) => (
            <button key={f.id} type="button" className={`chip-tile ${value.legalFormIds.includes(f.id) ? 'chosen' : ''}`}
              onClick={() => set({ legalFormIds: toggle(value.legalFormIds, f.id) })}>{t(f.labelKey)}</button>
          ))}
        </div>
      </div>
      <div className="field-row">
        <span className="lab">{t('options.labels')}</span>
        <div className="tiles">
          {pack.labels.map((l) => (
            <button key={l.id} type="button" className={`chip-tile ${value.labelIds.includes(l.id) ? 'chosen' : ''}`}
              onClick={() => set({ labelIds: toggle(value.labelIds, l.id) })}>{t(l.labelKey)}</button>
          ))}
        </div>
      </div>
      {pack.supports.turnover && (
        <div className="field-row">
          <span className="lab">{t('options.money')}</span>
          <div className="code-entry">
            {money('turnoverMin', t('options.turnoverMin'))}
            {money('turnoverMax', t('options.turnoverMax'))}
          </div>
        </div>
      )}
    </div>
  );
}
